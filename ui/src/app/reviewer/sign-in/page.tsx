/** A stable entry point where the marketplace reviewer requests a fresh link for the isolated demo account. */
import { AuthShell } from '@/components/auth/auth-shell';
import { turnstileSiteKey } from '@/lib/captcha';
import { ReviewerForm } from './reviewer-form';

/** This private reviewer workflow does not belong in search engine results. */
export const metadata = { title: 'Reviewer sign-in', robots: { index: false, follow: false } };

/** Optional display hints from the callback. Neither hint authenticates a visitor. */
interface PageProps {
  /** The requested view after the provider has accepted or refused a link. */
  searchParams: Promise<Partial<Record<'retry' | 'complete', string>>>;
}

/** The provider may return the user to request another link, or to resume consent in the original tab. */
export default async function ReviewerPage({ searchParams }: PageProps) {
  const { retry, complete } = await searchParams;
  return (
    <AuthShell glow="accent" footer={null}>
      <h1 className="mb-3 font-display text-3xl font-bold text-text">Reviewer sign-in</h1>
      <ReviewerForm siteKey={turnstileSiteKey()} retry={retry === '1'} complete={complete === '1'} />
    </AuthShell>
  );
}
