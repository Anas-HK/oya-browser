/** Reviewer link requests expose only delivery status and keep the inbox and callback fixed on the server. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReviewerForm } from '@/app/reviewer/sign-in/reviewer-form';

vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({ user: null }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('reviewer sign-in', () => {
  it('sends no address or redirect and disables repeat delivery during the cooldown', async () => {
    const post = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ retryAfter: 60 }) });
    vi.stubGlobal('fetch', post);
    render(<ReviewerForm siteKey="" retry={false} complete={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Email sign-in link' }));
    expect(await screen.findByText(/Check the review inbox/)).toBeTruthy();
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({ captcha_token: '' });
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
  });

  it('lets a reviewer retry an expired link and reports a failed request', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    render(<ReviewerForm siteKey="" retry complete={false} />);
    expect(screen.getByText(/Request a new email link/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByText(/couldn’t confirm the request/)).toBeTruthy();
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false);
  });
});
