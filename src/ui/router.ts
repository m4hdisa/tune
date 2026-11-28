import { useSyncExternalStore } from 'react';

const read = () => decodeURI(location.hash.replace(/^#/, '')) || '/';

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useRoute() {
  return useSyncExternalStore(subscribe, read, read);
}

export function navigate(path: string) {
  if (read() !== path) location.hash = path;
  window.scrollTo({ top: 0 });
}

/** Matches "/playlist/:id" style patterns; returns params or null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split('/');
  const a = path.split('?')[0].split('/');
  if (p.length !== a.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(a[i]);
    else if (p[i] !== a[i]) return null;
  }
  return params;
}
