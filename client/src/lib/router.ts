import { useEffect, useSyncExternalStore, type AnchorHTMLAttributes, createElement } from 'react';

/**
 * Small History-API router: /, /modes, /about, /setup, /customer, /shop, /owner?tab=…
 * Old #/… links from earlier builds are redirected to the matching path.
 */
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  if (window.location.hash.startsWith('#/')) {
    window.history.replaceState(null, '', window.location.hash.slice(1));
  }
  window.addEventListener('popstate', notify);
}

export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  if (to === window.location.pathname + window.location.search) return;
  if (opts.replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  notify();
  if (!opts.replace) window.scrollTo(0, 0);
}

const snapshot = () => window.location.pathname + window.location.search;
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

export function useRoute(): { path: string; query: URLSearchParams } {
  const href = useSyncExternalStore(subscribe, snapshot);
  const url = new URL(href, window.location.origin);
  return { path: url.pathname.replace(/\/+$/, '') || '/', query: url.searchParams };
}

/** In-app link: plain <a href> (works with keyboard, middle-click, screen readers) with client-side navigation. */
export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  return createElement('a', {
    ...rest,
    href: to,
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
      onClick?.(e);
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target) return;
      e.preventDefault();
      navigate(to);
    },
  });
}

/** Keeps the document title meaningful for each screen. */
export function useTitle(title: string) {
  useEffect(() => { document.title = title ? `${title} · Samvok` : 'Samvok'; }, [title]);
}
