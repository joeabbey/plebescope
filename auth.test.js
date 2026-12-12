import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { Wallet } from 'ethers';
import bs58 from 'bs58';
import sharp from 'sharp';
import { createAuth } from './auth.js';

const origin = 'https://sky.example';
const env = { PLEBESCOPE_AUTH: 'members', PLEBESCOPE_ORIGIN: origin, PLEBESCOPE_SESSION_DB: ':memory:' };
const cookie = response => response.headers.getSetCookie()[0].split(';')[0];
const post = (data, token = '') => ({
  method: 'POST', headers: { Origin: origin, Cookie: token, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});

test('hosted auth refuses invalid modes, insecure origins and partial OAuth setup', async () => {
  for (const config of [{ PLEBESCOPE_AUTH: 'typo' }, { PLEBESCOPE_ORIGIN: 'http://example.com' },
    { GITHUB_CLIENT_ID: 'only' }, { PLEBESCOPE_SESSION_DB: '' }]) {
    await assert.rejects(createAuth({ ...env, ...config }));
  }
});

for (const provider of ['google', 'github']) {
  test(provider + ' code exchange binds state and PKCE to one browser and never exposes tokens', async t => {
    const client = provider.toUpperCase();
    let calls = 0, verifier;
    const auth = await createAuth({ ...env, [client + '_CLIENT_ID']: 'client', [client + '_CLIENT_SECRET']: 'fixture' },
      async (url, options) => {
        calls++;
        if (options.body) {
          verifier = options.body.get('code_verifier');
          assert.equal(options.body.get('redirect_uri'), origin + '/auth/' + provider + '/callback');
          return Response.json({ access_token: 'example-token' });
        }
        assert.equal(options.headers.Authorization, 'Bearer example-token');
        return Response.json({ id: 1234, sub: '56789' });
      });
    const app = createServer((req, res) => auth.handle(req, res, new URL(req.url, origin), (out, data, code = 200) => {
      out.writeHead(code);
      out.end(JSON.stringify(data));
    }));
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    t.after(() => { app.close(); auth.close(); });
    const get = (path, token = '') => fetch('http://127.0.0.1:' + app.address().port + '/auth/' + path, {
      redirect: 'manual', headers: { Cookie: token },
    });
    const first = await get(provider + '/start?back=%3Fimage%3Dfornax');
    const params = new URL(first.headers.get('location')).searchParams;
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert.equal(params.has('client_secret'), false);
    const callback = provider + '/callback?code=example&state=' + params.get('state');
    assert.equal((await get(callback)).headers.get('location'), '/?signin=failed');
    assert.equal(calls, 0);
    const result = await get(callback, cookie(first));
    assert.equal(result.headers.get('location'), '/?image=fornax');
    assert.equal(createHash('sha256').update(verifier).digest('base64url'), params.get('code_challenge'));
    assert.match(result.headers.get('set-cookie'), /^__Host-.*HttpOnly.*SameSite=Lax.*Secure/);
    const session = await (await get('session', cookie(result))).json();
    assert.equal(session.method, provider);
    assert.ok(!JSON.stringify(session).includes('example-token'));
    assert.equal((await get(callback, cookie(first))).headers.get('location'), '/?signin=failed');
    assert.equal(calls, 2);
  });
}

test('guests browse, signed wallet messages are single-use, and uploads are owner-only', async t => {
  const proc = spawn(process.execPath, ['server.js'], { env: { ...process.env, ...env,
    PLEBESCOPE_PORT: '0', PLEBESCOPE_CACHE_DIR: '', GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '',
    GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' } });
  t.after(async () => {
    if (proc.exitCode === null) { proc.kill(); await once(proc, 'exit'); }
  });
  const [line] = await once(proc.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const base = line.toString().match(/http:\/\/127.0.0.1:\d+/)[0];
  const call = (path, options) => fetch(base + path, options);
  assert.equal((await call('/api/roman')).status, 200);
  for (const path of ['/api/scan/roman', '/api/image', '/api/reduce-spikes/roman']) {
    assert.equal((await call(path, post({}))).status, 401);
  }
  const wallet = Wallet.createRandom();
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  async function login(provider) {
    const ethereum = provider === 'ethereum';
    const address = ethereum ? wallet.address : bs58.encode(publicKey);
    const prefix = '/auth/' + provider + '/';
    const start = await call(prefix + 'challenge', post({ address, chain: 1 }));
    const { message } = await start.json();
    assert.ok(message.startsWith('sky.example wants you to sign in'));
    assert.ok(message.includes(address) && message.includes('URI: ' + origin));
    const signature = ethereum ? await wallet.signMessage(message) : sign(null, Buffer.from(message), pair.privateKey).toString('base64');
    assert.equal((await call(prefix + 'verify', post({ signature }))).status, 401);
    const success = await call(prefix + 'verify', post({ signature }, cookie(start)));
    assert.equal(success.status, 200);
    assert.equal((await call(prefix + 'verify', post({ signature }, cookie(start)))).status, 401);
    return cookie(success);
  }
  const one = await login('ethereum'), two = await login('solana');
  const data = await sharp({ create: { width: 128, height: 128, channels: 3, background: 'red' } }).jpeg().toBuffer();
  const upload = token => call('/api/image', { method: 'POST', headers: { Cookie: token, Origin: origin, 'Content-Type': 'image/jpeg' }, body: data });
  const { id } = await (await upload(one)).json();
  assert.ok(id);
  const tile = '/tiles/' + id + '/7/0_0.jpeg';
  assert.equal((await call(tile, { headers: { Cookie: one } })).status, 200);
  assert.equal((await call(tile, { headers: { Cookie: two } })).status, 404);
  assert.equal((await call(tile)).status, 404);
  assert.equal((await call('/api/scan/' + id, post({}, two))).status, 404);
  assert.equal((await call('/api/reduce-spikes/' + id, post({}, two))).status, 404);
  const other = await (await upload(two)).json();
  assert.equal((await call('/api/scan/' + other.id + '?mode=supernovae&reference=' + id, post({}, two))).status, 400);
  assert.equal((await call('/api/scan/' + id + '?region=0,0,128,128&mode=galaxies', post({}, one))).status, 200);
  const foreign = post({}, one);
  foreign.headers.Origin = 'https://other.example';
  assert.equal((await call('/auth/logout', foreign)).status, 403);
  assert.equal((await call('/api/scan/' + id, foreign)).status, 403);
  assert.equal((await call('/auth/logout', post({}, one))).status, 200);
  assert.equal((await call(tile, { headers: { Cookie: one } })).status, 404);
});

test('wallet verifier rejects altered signatures and expired challenges', async t => {
  const auth = await createAuth(env);
  t.after(() => auth.close());
  const wallet = Wallet.createRandom();
  const cookies = new Map();
  const response = { setHeader: (key, value) => cookies.set(key, value) };
  const call = async (action, data, token) => {
    const req = {
      headers: { origin, cookie: token, 'content-type': 'application/json' },
      method: 'POST', async *[Symbol.asyncIterator]() { yield JSON.stringify(data); },
    };
    let result;
    await auth.handle(req, response, new URL('/auth/ethereum/' + action, origin),
      (_, value, status = 200) => { result = { value, status }; });
    return result;
  };
  for (const expire of [false, true]) {
    const { value } = await call('challenge', { address: wallet.address, chain: 1 });
    const token = cookies.get('Set-Cookie').split(';')[0];
    const signature = await wallet.signMessage(value.message + (expire ? '' : ' tampered'));
    if (expire) {
      const later = Date.now() + 301000;
      t.mock.method(Date, 'now', () => later);
    }
    assert.equal((await call('verify', { signature }, token)).status, 401);
  }
});
