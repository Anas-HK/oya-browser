/**
 * The Oya mark and the "Oya Browser" wordmark that links home.
 */
import Link from 'next/link';

/** Shared Oya identity, from hosted-project/frontend. */
/** The mark's props. */
interface LogoProps {
  /** Width and height in pixels. */
  size?: number;
}

/**
 * The two-ring mark: the back ring is always the logo's lime, on paper and on charcoal alike. Only on a
 * lime surface, where lime would vanish, does that surface set --logo-ring to ink.
 */
export function OyaLogo({ size = 24 }: LogoProps) {
  return (
    <svg viewBox="0 0 512 512" width={size} height={size} fill="none" aria-hidden="true" className="shrink-0">
      <circle cx="276" cy="276" r="160" stroke="var(--logo-ring, var(--lime))" strokeWidth="80" />
      <circle cx="236" cy="236" r="160" stroke="var(--foreground)" strokeWidth="80" />
    </svg>
  );
}

/** The wordmark's props. */
interface WordmarkProps {
  /** Where the wordmark links. */
  href?: string;
  /** Brand text displayed beside the ring mark. */
  label?: string;
}

/** Pairs the mark with the surface's brand text in one home link. */
export function OyaWordmark({ href = '/', label = 'Browser' }: WordmarkProps) {
  return (
    <Link href={href} className="inline-flex shrink-0 items-center gap-2.5" aria-label="Oya Browser home">
      <OyaLogo size={26} />
      <span className="font-display text-[15px] tracking-tight">{label}</span>
    </Link>
  );
}
