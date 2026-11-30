import { Link } from '../lib/router';

/** Samvok mark: a speech bubble (blue) with a voice wave (orange). */
export function LogoMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <path d="M6 4h28a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H17l-8 7v-7H6a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z" fill="var(--c-logo-bubble)" />
      <path d="M11 17v2M16 13v10M21 10v16M26 14v8M31 16v4" stroke="var(--c-logo-wave)" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

/** `link={false}` in Customer mode, so shoppers have no way into the rest of the app. */
export function Logo({ compact = false, link = true }: { compact?: boolean; link?: boolean }) {
  const body = (
    <>
      <LogoMark />
      {!compact && (
        <span className="leading-none">
          <span className="block text-xl font-extrabold tracking-tight">Samvok</span>
          <span className="block text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">संवाद · உரையாடல்</span>
        </span>
      )}
    </>
  );
  return link
    ? <Link to="/" className="flex items-center gap-2.5 rounded-md" aria-label="Samvok home">{body}</Link>
    : <span className="flex items-center gap-2.5" aria-label="Samvok">{body}</span>;
}
