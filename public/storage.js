// Keep existing local installations' keys unchanged.
let prefix = '';
export function setAccount(namespace) {
  prefix = namespace ? 'plebescope.' + namespace + '.' : '';
}
export const storage = {
  getItem(key) { return localStorage.getItem(prefix + key); },
  setItem(key, value) { localStorage.setItem(prefix + key, value); },
};
