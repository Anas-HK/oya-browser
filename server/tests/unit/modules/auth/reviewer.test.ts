/** The public reviewer route only sends to an existing, isolated mailbox and never returns credentials. */
import { afterEach, beforeEach, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Router } from 'express';
import {
  checkReviewerAccess,
  reviewerRoutes,
  reviewerDependencies as deps,
} from '../../../../src/modules/auth/reviewer.ts';
import { REVIEWER_CALLBACK, REVIEWER_EMAIL } from '../../../../src/modules/auth/constants.ts';
import { fakeRequest, routeThrough } from '../../support/auth.ts';
import { mfaClient, openMfa } from '../../../../src/modules/auth/mfa.ts';

const router = Router();
reviewerRoutes(router);
const fixedUser = { id: 'fixture-reviewer', email: REVIEWER_EMAIL, email_confirmed_at: '2026-01-01' };
const send = mock.fn(async () => ({ error: null }));
const request = (body = {}) =>
  routeThrough(router, fakeRequest({ method: 'POST', path: '/auth/reviewer/sign-in', body }));

beforeEach(() => {
  process.env.OYA_REVIEWER_USER_ID = fixedUser.id;
  process.env.OYA_REVIEWER_PROJECT_ID = 'demo';
  mock.method(deps, 'auth', () => ({
    admin: { getUserById: async () => ({ data: { user: fixedUser } }) },
    signInWithOtp: send,
  }));
  mock.method(deps, 'projects', async () => [{ id: 'demo', role: 'operator' }]);
  mock.method(deps, 'consume', () => ({ allowed: true }));
  mock.method(deps, 'captcha', async () => true);
});

afterEach(() => {
  delete process.env.OYA_REVIEWER_USER_ID;
  delete process.env.OYA_REVIEWER_PROJECT_ID;
  mock.restoreAll();
  send.mock.resetCalls();
});

it('ignores caller destinations and returns only the cooldown', async () => {
  const res = await request({ email: 'other@example.org', redirect_to: 'https://example.org' });
  assert.deepEqual(send.mock.calls[0].arguments, [
    { email: REVIEWER_EMAIL, options: { shouldCreateUser: false, emailRedirectTo: REVIEWER_CALLBACK } },
  ]);
  assert.equal(res.statusCode, 202);
  assert.deepEqual(Object.keys(res.body), ['retryAfter']);
});

it('refuses a missing configuration before delivery', async () => {
  delete process.env.OYA_REVIEWER_PROJECT_ID;
  await assert.rejects(request(), { status: 503 });
  assert.equal(send.mock.callCount(), 0);
});

it('refuses an account with another project', async () => {
  mock.method(deps, 'projects', async () => [
    { id: 'demo', role: 'operator' },
    { id: 'other', role: 'viewer' },
  ]);
  await assert.rejects(request(), { status: 503 });
  assert.equal(send.mock.callCount(), 0);
});

it('rechecks isolation when the reviewer redeems a previously issued link', async () => {
  assert.equal((await request()).statusCode, 202);
  mock.method(deps, 'projects', async () => [{ id: 'other-project', role: 'administrator' }]);
  await assert.rejects(checkReviewerAccess(fixedUser), { status: 503 });
});

it('refuses to open an MFA client for a reviewer whose membership has changed', async () => {
  const enroll = mock.fn();
  mock.method(mfaClient, 'open', () => ({ setSession: async () => ({ data: { user: fixedUser } }), mfa: { enroll } }));
  mock.method(deps, 'projects', async () => [{ id: 'other-project', role: 'operator' }]);
  await assert.rejects(openMfa('fixture-access', 'fixture-refresh'), { status: 503 });
  assert.equal(enroll.mock.callCount(), 0);
});

it('cannot confirm an unverified address that would acquire administrator privileges', async () => {
  const account = { ...fixedUser, email_confirmed_at: null };
  const previous = process.env.OYA_ADMIN_EMAILS;
  process.env.OYA_ADMIN_EMAILS = REVIEWER_EMAIL;
  mock.method(deps, 'auth', () => ({
    admin: { getUserById: async () => ({ data: { user: account } }) },
    signInWithOtp: send,
  }));
  try {
    await assert.rejects(request(), { status: 503 });
    assert.equal(send.mock.callCount(), 0);
  } finally {
    if (previous === undefined) delete process.env.OYA_ADMIN_EMAILS;
    else process.env.OYA_ADMIN_EMAILS = previous;
  }
});

it('checks the captcha before consuming the shared mailbox limit', async () => {
  mock.method(deps, 'captcha', async () => false);
  const limit = mock.method(deps, 'consume');
  await assert.rejects(request(), { status: 400 });
  assert.equal(limit.mock.callCount(), 0);
});

it('returns a retry delay without sending again during the cooldown', async () => {
  mock.method(deps, 'consume', () => ({ allowed: false, retryAfter: 37 }));
  const res = await request();
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers['Retry-After'], '37');
  assert.equal(send.mock.callCount(), 0);
});

it('reports a provider failure without publishing its error details', async () => {
  mock.method(deps, 'auth', () => ({
    admin: { getUserById: async () => ({ data: { user: fixedUser } }) },
    signInWithOtp: async () => ({ error: { status: 500 } }),
  }));
  await assert.rejects(request(), { status: 503, message: 'Reviewer email sign-in is unavailable.' });
});
