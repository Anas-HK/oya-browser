/**
 * The short healthcare and comparison addresses redirect permanently to the pages that already
 * rank, so a guessed URL lands and no duplicate page competes for the same search.
 */
import { describe, expect, it } from 'vitest';
import config from '../../next.config';

it('omits framework identification on console responses', () => {
  expect(config.poweredByHeader).toBe(false);
});

/** The redirects the config declares. */
const redirects = () => config.redirects!();

describe('next.config redirects', () => {
  it('sends each healthcare alias to its existing page, permanently', async () => {
    const list = await redirects();
    const to = (source: string) => list.find((r) => r.source === source);
    expect(to('/hipaa')).toMatchObject({ destination: '/baa', permanent: true });
    expect(to('/healthcare')).toMatchObject({ destination: '/browser-for-healthcare', permanent: true });
    expect(to('/use-cases/prior-authorization')).toMatchObject({ destination: '/prior-authorization-automation' });
  });

  it('sends old trust center addresses directly to the enterprise trust center', async () => {
    const list = await redirects();
    for (const source of ['/security', '/trust'])
      expect(list).toContainEqual({ source, destination: 'https://enterprise.oyabrowser.com/trust', permanent: true });
  });

  it('maps every /compare/<vendor> onto /vs/<vendor>', async () => {
    expect(await redirects()).toContainEqual({
      source: '/compare/:vendor',
      destination: '/vs/:vendor',
      permanent: true,
    });
  });
});
