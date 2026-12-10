/** Exercise the published SDK through its HTTP transport without a live browser or network. */
import { afterEach, expect, it, vi } from 'vitest';
import { readPageTitle, sdkSnippet } from '@/components/dashboard/playground/sdk-example';

afterEach(() => vi.unstubAllGlobals());

it('opens each edited destination and returns only the new tab’s title', async () => {
  let destination = '';
  const fetcher = vi.fn(async (_url, init) => {
    const body = JSON.parse(init.body || '{}');
    if (!body.action) return Response.json({ id: 'desktop', provider: 'oya-desktop' });
    if (body.action === 'open_tab') {
      destination = body.params.url;
      return Response.json({ ok: true, data: { tab_id: 'new' } });
    }
    expect(body.action).toBe('list_tabs');
    const tabs = [
      { id: 'old', url: 'https://other.test', title: 'Unrelated', active: true },
      { id: 'new', url: destination, title: new URL(destination).hostname },
    ];
    return Response.json({ ok: true, data: { tabs } });
  });
  vi.stubGlobal('fetch', fetcher);
  for (const host of ['one.example', 'two.example']) {
    const url = 'https://' + host + '/';
    expect(await readPageTitle('project-key', 'desktop', url, new AbortController().signal)).toBe(host);
    expect(sdkSnippet('desktop', url)).toContain(JSON.stringify(url));
  }
  expect(fetcher).toHaveBeenCalledTimes(6);
});

it('refuses unsafe schemes and embedded user information before opening any tab', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  for (const url of ['file:///etc/hosts', 'https://private:password@example.test'])
    await expect(readPageTitle('project-key', 'desktop', url, new AbortController().signal)).rejects.toThrow(/HTTP/);
  expect(fetcher).not.toHaveBeenCalled();
});
