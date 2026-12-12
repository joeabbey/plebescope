import { createHash, randomBytes, verify } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import bs58 from 'bs58';
import { getAddress, verifyMessage } from 'ethers';

const random = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest('base64url');
const lifetime = 7 * 86400;
const providers = {
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    exchange: 'https://github.com/login/oauth/access_token',
    user: 'https://api.github.com/user', scope: '',
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    exchange: 'https://oauth2.googleapis.com/token',
    user: 'https://openidconnect.googleapis.com/v1/userinfo', scope: 'openid profile',
  },
};

function walletChallenge(provider, { address, chain }, origin, expires) {
  const evm = provider === 'ethereum';
  if (typeof address !== 'string' || address.length > 64) throw Error();
  if (evm) {
    address = getAddress(address);
    if (!Number.isSafeInteger(chain) || chain < 1) throw Error();
  } else {
    if (bs58.decode(address).length !== 32) throw Error();
    chain = 'solana:mainnet';
  }
  const message = [
    new URL(origin).host + ' wants you to sign in with your ' + (evm ? 'Ethereum' : 'Solana') + ' account:',
    address, '', 'Sign in to Plebescope.', '',
    'URI: ' + origin, 'Version: 1', 'Chain ID: ' + chain, 'Nonce: ' + random(),
    'Issued At: ' + new Date().toISOString(), 'Expiration Time: ' + new Date(expires).toISOString(),
  ].join('\n');
  return { address, message };
}

function validSignature({ provider, message, address }, signature) {
  if (typeof signature !== 'string' || signature.length > 160) return false;
  if (provider === 'ethereum') return verifyMessage(message, signature) === address;
  const key = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), bs58.decode(address)]);
  return verify(null, Buffer.from(message), { key, type: 'spki', format: 'der' }, Buffer.from(signature, 'base64'));
}

async function jsonBody(req) {
  if (req.headers['content-type'] !== 'application/json') throw Error();
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) throw Error();
  }
  return JSON.parse(body);
}

export async function createAuth(env = process.env, send = fetch) {
  const mode = env.PLEBESCOPE_AUTH ?? 'local';
  if (mode === 'local' && (env.PLEBESCOPE_ORIGIN || env.PLEBESCOPE_SESSION_DB)) {
    throw new Error('Set PLEBESCOPE_AUTH=members when configuring hosted access.');
  }
  if (mode === 'local') return { member: () => 'local', enabled: false, close() {} };
  if (mode !== 'members') throw new Error('Unknown PLEBESCOPE_AUTH mode.');
  const origin = env.PLEBESCOPE_ORIGIN;
  const url = new URL(origin);
  const secure = url.protocol === 'https:';
  if (url.origin !== origin || (!secure && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))) {
    throw new Error('Set PLEBESCOPE_ORIGIN to an exact HTTPS origin without a trailing slash.');
  }
  const oauth = new Map();
  for (const [name, spec] of Object.entries(providers)) {
    const client_id = env[name.toUpperCase() + '_CLIENT_ID'];
    const client_secret = env[name.toUpperCase() + '_CLIENT_SECRET'];
    if (!client_id && !client_secret) continue;
    if (!client_id || !client_secret) throw new Error('Incomplete ' + name + ' configuration.');
    oauth.set(name, { ...spec, client_id, client_secret, redirect_uri: origin + '/auth/' + name + '/callback' });
  }
  const path = env.PLEBESCOPE_SESSION_DB;
  if (!path) throw new Error('Set PLEBESCOPE_SESSION_DB to a private SQLite path.');
  const { DatabaseSync } = await import('node:sqlite');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, principal TEXT NOT NULL, expires INTEGER NOT NULL)');
  const lookup = db.prepare('SELECT principal FROM sessions WHERE id=? AND expires>?');
  const remove = db.prepare('DELETE FROM sessions WHERE id=?');
  const purge = db.prepare('DELETE FROM sessions WHERE expires<=?');
  const insert = db.prepare('INSERT INTO sessions VALUES (?,?,?)');
  const pending = new Map();
  const prefix = (secure ? '__Host-' : '') + 'plebescope-';
  const cookie = (name, value, age) => prefix + name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age + (secure ? '; Secure' : '');
  function read(req, name) {
    const key = prefix + name + '=';
    return (req.headers.cookie ?? '').split(/;\s*/).find(item => item.startsWith(key))?.slice(key.length);
  }
  function member(req) {
    const token = read(req, 'session');
    return token && lookup.get(digest(token), Date.now())?.principal;
  }
  function begin(res, provider, data, expires) {
    for (const [id, flow] of pending) if (flow.expires <= Date.now()) pending.delete(id);
    if (pending.size >= 2048) throw Error();
    const token = random();
    pending.set(digest(token), { provider, ...data, expires });
    res.setHeader('Set-Cookie', cookie('flow', token, 300));
  }
  function consume(req, provider) {
    const key = digest(read(req, 'flow') ?? '');
    const flow = pending.get(key);
    pending.delete(key);
    if (flow?.provider !== provider || flow.expires <= Date.now()) throw Error();
    return flow;
  }
  function login(req, res, principal) {
    const token = random();
    purge.run(Date.now());
    remove.run(digest(read(req, 'session') ?? ''));
    insert.run(digest(token), principal, Date.now() + lifetime * 1000);
    res.setHeader('Set-Cookie', [cookie('session', token, lifetime), cookie('flow', '', 0)]);
  }
  async function remote(endpoint, options) {
    const r = await send(endpoint, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw Error();
    return r.json();
  }
  async function handle(req, res, target, respond) {
    const { pathname, searchParams } = target;
    const post = req.method === 'POST';
    const get = req.method === 'GET';
    const redirect = location => { res.writeHead(303, { Location: location }); res.end(); };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (post && req.headers.origin !== origin) return respond(res, { error: 'Invalid origin.' }, 403);
    if (get && pathname === '/auth/session') {
      const principal = member(req);
      return respond(res, { enabled: true, providers: [...oauth.keys(), 'ethereum', 'solana'],
        method: principal?.split(':')[0], namespace: principal ? digest(principal) : 'guest' });
    }
    if (post && pathname === '/auth/logout') {
      remove.run(digest(read(req, 'session') ?? ''));
      res.setHeader('Set-Cookie', cookie('session', '', 0));
      return respond(res, { ok: true });
    }
    const [, provider, action] = pathname.match(/^\/auth\/(github|google|ethereum|solana)\/(start|callback|challenge|verify)$/) ?? [];
    const config = oauth.get(provider);
    const expires = Date.now() + 300000;
    try {
      if (get && config && action === 'start') {
        const { client_id, redirect_uri, scope } = config;
        const state = random(), verifier = random();
        const back = searchParams.get('back') ?? '';
        begin(res, provider, { state, verifier, back: /^\?[^\r\n#]{0,512}$/.test(back) ? back : '' }, expires);
        return redirect(config.authorize + '?' + new URLSearchParams({ client_id, redirect_uri, scope, state,
          response_type: 'code', code_challenge_method: 'S256', code_challenge: digest(verifier) }));
      }
      if (get && config && action === 'callback') {
        const flow = consume(req, provider);
        const code = searchParams.get('code');
        if (!code || searchParams.get('state') !== flow.state) throw Error();
        const { client_id, client_secret, redirect_uri } = config;
        const tokens = await remote(config.exchange, { method: 'POST', headers: { Accept: 'application/json' },
          body: new URLSearchParams({ client_id, client_secret, code, redirect_uri,
            grant_type: 'authorization_code', code_verifier: flow.verifier }) });
        if (!tokens.access_token) throw Error();
        const user = await remote(config.user, { headers: { Authorization: 'Bearer ' + tokens.access_token, Accept: 'application/json' } });
        const id = provider === 'google' ? user.sub : user.id;
        if (!id || !/^\d+$/.test(String(id))) throw Error();
        login(req, res, provider + ':' + id);
        return redirect('/' + flow.back);
      }
      if (post && ['ethereum', 'solana'].includes(provider)) {
        const body = await jsonBody(req);
        if (action === 'challenge') {
          const data = walletChallenge(provider, body, origin, expires);
          begin(res, provider, data, expires);
          return respond(res, { message: data.message });
        }
        if (action === 'verify') {
          const flow = consume(req, provider);
          if (!validSignature(flow, body.signature)) throw Error();
          login(req, res, provider + ':' + flow.address);
          return respond(res, { ok: true });
        }
      }
      respond(res, { error: 'Sign-in method unavailable.' }, 404);
    } catch {
      if (get && action === 'callback') return redirect('/?signin=failed');
      respond(res, { error: 'Sign-in failed or expired. Please try again.' }, 401);
    }
  }
  return { enabled: true, origin, member, handle, close: () => db.close() };
}
