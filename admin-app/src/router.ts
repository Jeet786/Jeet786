import { useEffect, useState } from 'react';

/** Minimal history-based router for paths under /admin. */
const BASE = '/admin';
type Guard = () => boolean; // return false to cancel navigation
let guard: Guard | null = null;

export function setNavigationGuard(g: Guard | null) {
  guard = g;
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (guard && !guard()) return;
  const url = to.startsWith(BASE) ? to : `${BASE}${to.startsWith('/') ? '' : '/'}${to}`;
  if (opts.replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  window.dispatchEvent(new Event('admin:navigate'));
  window.scrollTo(0, 0);
}

export function usePath(): { path: string; query: URLSearchParams } {
  const read = () => ({
    path: location.pathname.replace(/^\/admin\/?/, '/').replace(/\/+$/, '') || '/',
    query: new URLSearchParams(location.search),
  });
  const [state, setState] = useState(read);
  useEffect(() => {
    const on = () => setState(read());
    window.addEventListener('popstate', on);
    window.addEventListener('admin:navigate', on);
    return () => {
      window.removeEventListener('popstate', on);
      window.removeEventListener('admin:navigate', on);
    };
  }, []);
  return state;
}

export function match(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean);
  const s = path.split('/').filter(Boolean);
  if (p.length !== s.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) out[p[i].slice(1)] = decodeURIComponent(s[i]);
    else if (p[i] !== s[i]) return null;
  }
  return out;
}

/** Link that uses client-side navigation. */
export function linkProps(to: string) {
  return {
    href: `${BASE}${to}`,
    onClick: (e: React.MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      navigate(to);
    },
  };
}
