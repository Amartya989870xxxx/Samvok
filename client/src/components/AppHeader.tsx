import type { ReactNode } from 'react';
import { Link, useRoute } from '../lib/router';
import { Logo } from './Logo';
import { ThemeToggle } from './ThemeToggle';
import { cx } from './ui';

/** Shared header: brand, simple navigation, theme switch and an optional page-specific area. */
export function AppHeader({ context, right, nav = true, className }: { context?: ReactNode; right?: ReactNode; nav?: boolean; className?: string }) {
  const { path } = useRoute();
  const links = [{ to: '/modes', label: 'Modes' }, { to: '/about', label: 'About' }];
  return (
    <header className={cx('border-b border-line bg-surface', className)}>
      <div className="rule-brand" aria-hidden />
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <Logo />
        {context && <div className="min-w-0 border-l border-line pl-4">{context}</div>}
        {nav && (
          <nav aria-label="Main" className="ml-auto flex items-center gap-1">
            {links.map((l) => (
              <Link key={l.to} to={l.to} aria-current={path === l.to ? 'page' : undefined}
                className={cx('inline-flex min-h-11 items-center rounded-lg px-3 font-semibold hover:bg-surface-2', path === l.to ? 'text-primary-ink underline decoration-2 underline-offset-8' : 'text-fg-soft')}>
                {l.label}
              </Link>
            ))}
          </nav>
        )}
        <div className={cx('flex items-center gap-2', !nav && 'ml-auto')}>
          {right}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

export function AppFooter() {
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 pb-24 pt-6 text-sm text-fg-soft sm:px-6 sm:pb-6">
        <span className="font-semibold text-fg">Samvok</span>
        <Link to="/about" className="underline-offset-4 hover:underline">About Samvok</Link>
        <Link to="/modes" className="underline-offset-4 hover:underline">Choose a mode</Link>
        <span className="sm:ml-auto">Built for Indian retail counters · Hackathon prototype</span>
      </div>
    </footer>
  );
}
