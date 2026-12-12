import { setAccount } from './storage.js';

const labels = { github: 'GitHub', google: 'Google', ethereum: 'MetaMask', solana: 'Phantom' };
const detected = new Map();
window.addEventListener('eip6963:announceProvider', e => detected.set(e.detail.info.rdns, e.detail.provider));

async function post(path, data = {}) {
  const response = await fetch('/auth/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  if (!response.ok) throw Error('Sign-in request failed. Try again.');
  return response.json();
}

async function walletLogin(provider) {
  let address, chain, sign;
  if (provider === 'ethereum') {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    const wallet = detected.get('io.metamask') ?? (window.ethereum?.isMetaMask && window.ethereum);
    if (!wallet) throw Error('Open this page in MetaMask or install its browser extension.');
    [address] = await wallet.request({ method: 'eth_requestAccounts' });
    chain = Number(await wallet.request({ method: 'eth_chainId' }));
    sign = message => {
      const hex = Array.from(new TextEncoder().encode(message), b => b.toString(16).padStart(2, '0')).join('');
      return wallet.request({ method: 'personal_sign', params: ['0x' + hex, address] });
    };
  } else {
    const wallet = window.phantom?.solana;
    if (!wallet?.isPhantom) throw Error('Open this page in Phantom or install its browser extension.');
    address = (await wallet.connect()).publicKey.toString();
    sign = async message => {
      const result = await wallet.signMessage(new TextEncoder().encode(message), 'utf8');
      return btoa(String.fromCharCode(...result.signature));
    };
  }
  const { message } = await post(provider + '/challenge', { address, chain });
  await post(provider + '/verify', { signature: await sign(message) });
}

export async function setupAccount(ui) {
  let session;
  try {
    const response = await fetch('/auth/session');
    if (!response.ok) throw Error();
    session = await response.json();
  } catch {
    session = { enabled: true, namespace: 'guest', providers: [] };
  }
  if (!session.enabled) return;
  setAccount(session.namespace);
  const dialog = ui.signin;
  const status = ui['login-status'];
  const button = ui.account;
  button.hidden = false;
  button.onclick = () => dialog.showModal();
  ui['login-close'].onclick = () => dialog.close();
  if (session.method) {
    button.textContent = 'Account';
    ui['login-title'].textContent = 'Signed in with ' + labels[session.method];
    ui['login-info'].textContent = 'Saved views stay in this browser. Uploads expire on restart or after 24 hours.';
    ui.logout.hidden = false;
    ui.logout.onclick = async () => {
      try { await post('logout'); location.reload(); }
      catch { status.textContent = 'Sign-out failed. Try again.'; }
    };
  } else {
    for (const id of ['choose', 'choose-reference', 'scan', 'spike-pick']) {
      ui[id].addEventListener('click', event => {
        event.stopImmediatePropagation();
        dialog.showModal();
      }, true);
    }
    if (!session.providers.length) status.textContent = 'Sign-in unavailable. Reload to retry.';
    for (const provider of session.providers) {
      const option = document.createElement('button');
      option.textContent = 'Continue with ' + labels[provider];
      option.onclick = async () => {
        if (['github', 'google'].includes(provider)) {
          location.assign('/auth/' + provider + '/start?back=' + encodeURIComponent(location.search));
          return;
        }
        try {
          option.disabled = true;
          status.textContent = 'Approve the sign-in message in your wallet.';
          await walletLogin(provider);
          location.reload();
        } catch (e) {
          status.textContent = e.code ? 'Wallet sign-in cancelled or unavailable.' : e.message;
        } finally { option.disabled = false; }
      };
      ui['login-options'].append(option);
    }
    if (new URLSearchParams(location.search).has('signin')) {
      status.textContent = 'Sign-in failed or expired. Please try again.';
      dialog.showModal();
    }
  }
  // Other tabs must discard the old account's open viewer after a session change.
  const check = async () => {
    if (document.hidden) return;
    try {
      const next = await (await fetch('/auth/session')).json();
      if (next.namespace !== session.namespace) location.reload();
    } catch {}
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', e => { if (e.persisted) check(); });
}
