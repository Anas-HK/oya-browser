/**
 * The launcher page and test helpers every host answers.
 *
 * Three mock payer portals on one loopback port, told apart by host name
 * (Chrome resolves every *.localhost name to 127.0.0.1 by itself):
 *
 *   http://availity.mock.localhost:4400        Availity-shaped: login SPA, TOTP or email code, auth wizard, vendor hand-off
 *   http://providerportal.mock.localhost:4400  Carelon ProviderPortal-shaped: username first, TOTP or email code, clinical questions
 *   http://radmd.mock.localhost:4400           RadMD-shaped: Login.aspx, emailed code, imaging request, tracking
 *
 * Test helpers, on any host (127.0.0.1:4400 too):
 *   GET  /mock/outbox?to=<email>     the newest emailed code, as text (an Oya email/sms relay URL)
 *   GET  /mock/totp?portal=<name>    the current TOTP code for that portal's account, for manual testing
 *   POST /mock/reset                 forget sessions, lockouts, codes and submitted requests
 */
import { Status, TOTP_STEP_MS } from '../core/constants.ts';
import type { Portal, Request, Response } from '../types/index.ts';
import { caseDetail } from '../views/index.ts';
import { markup, renderTemplate } from '../views/template.ts';
import {
  HOSTS,
  UI_JS,
  capturedMessages,
  esc,
  html,
  json,
  latestMail,
  origin,
  page,
  resetAll,
  submitted,
  totpAt,
} from '../core/index.ts';
import { ACCOUNTS, MEMBERS, PASSWORD } from '../fixtures/index.ts';

/** The helpers every host answers. */
export const SHARED: Record<string, (req: Request, res: Response, url: URL) => unknown> = {
  'GET /mock/health': (req, res) => res.writeHead(Status.OK, { 'content-type': 'text/plain' }).end('ok\n'),
  'GET /mock/ui.js': (req, res) => res.writeHead(Status.OK, { 'content-type': 'text/javascript' }).end(UI_JS),
  'GET /mock/outbox': (req, res, url) => {
    const mail = latestMail(url.searchParams.get('to'));
    if (!mail) return res.writeHead(Status.NOT_FOUND, { 'content-type': 'text/plain' }).end('no messages');
    res
      .writeHead(Status.OK, { 'content-type': 'text/plain', 'x-oya-received-at': String(mail.at) })
      .end(`${mail.subject}\n${mail.body}`);
  },
  'GET /mock/totp': (req, res, url) => {
    const account = ACCOUNTS[(url.searchParams.get('portal') || '') as Portal].find((a) => a.totp);
    json(
      res,
      account
        ? { user: account.user, code: totpAt(account.totp, Math.floor(Date.now() / TOTP_STEP_MS)) }
        : { error: 'portal has no TOTP account' },
    );
  },
  'GET /mock/messages': (req, res) => json(res, capturedMessages()),
  'GET /mock/inbox': (req, res) =>
    html(
      res,
      page(
        'MOCKED message inbox',
        '',
        renderTemplate('inbox', {
          messages: markup(
            capturedMessages()
              .slice()
              .reverse()
              .map(
                (m) =>
                  `<article class="card"><h2>${esc(m.channel.toUpperCase())}: ${esc(m.to)}</h2><p>${esc(m.subject)}</p><p>${esc(m.body)}</p><small>${esc(new Date(m.at).toISOString())} · ${esc(m.delivery || 'captured locally')}</small></article>`,
              )
              .join(''),
          ),
        }),
      ),
    ),
  'GET /mock/state': (req, res) => json(res, { mocked: true, submitted }),
  'GET /mock/requests': (req, res) => html(res, page('Submitted requests', '', submittedRequests())),
  'GET /mock/help': (req, res) =>
    html(
      res,
      page(
        'Mock help',
        '',
        '<main class="wrap"><h1>Local test accounts</h1><p>Account registration and recovery are outside this fixture. Use the accounts in README.md. Reset lockouts with POST /mock/reset.</p><p><a href="/">Return to portal</a></p></main>',
      ),
    ),
  'POST /mock/reset': (req, res) => (resetAll(), json(res, { ok: true })),
};

/** The index a bare 127.0.0.1 visit gets: where each portal lives and its accounts. */
export function index(req: Request, res: Response) {
  const rows = (Object.keys(HOSTS) as Portal[]).map(launcherRow).join('');
  const members = MEMBERS.map(
    (m) =>
      `<tr><td>${esc(m.first)} ${esc(m.last)}</td><td>${esc(m.dob)}</td><td>${esc(m.id)}</td><td>${esc(m.plan)}</td></tr>`,
  ).join('');
  html(
    res,
    page(
      'MOCKED - Portal mocks',
      '',
      `<main class="wrap"><h1>Local portal mocks</h1><p>All pages are marked MOCKED. Requests stay local. MFA uses the delivery providers you configure.</p><p>Password for every account: <strong>${esc(PASSWORD)}</strong></p><table><tr><th>Portal</th><th>Username</th><th>MFA codes</th></tr>${rows}</table><p><a href="/mock/inbox" target="_blank">Open email &amp; SMS inbox</a></p><h2>Test members</h2><table><tr><th>Name</th><th>DOB</th><th>Member ID</th><th>Health plan</th></tr>${members}</table><p>Ordering provider NPI: <code>9999999901</code> · Facility NPI: <code>9999999902</code></p><p>RadMD example: Alia Kiswani, MRI/MRA, CPT 73721, ICD-10 M25.561.</p><p>Signed-in screens include approximations. RadMD patient and physician forms use captured fields; its later screens use the existing mock workflow.</p><p><a href="/mock/state" target="_blank">View submitted mock requests</a></p><form action="/mock/reset" method="post"><button type="submit">Reset local sessions and requests</button></form><p>Prompt and request data: client/prompt.txt and client/cases.ts.</p></main>`,
    ),
  );
}

/** Link every test account to its local email or authenticator relay. */
function launcherRow(portal: Portal) {
  const names = ACCOUNTS[portal].map((account) => esc(account.user)).join('<br>');
  const codes = ACCOUNTS[portal]
    .map(
      (account) =>
        `<a target="_blank" href="/mock/outbox?to=${encodeURIComponent(account.email)}">${esc(account.user)} email</a>${account.totp ? ` · <a target="_blank" href="/mock/totp?portal=${portal}">Authenticator</a>` : ''}`,
    )
    .join('<br>');
  return `<tr><td><a href="${origin(portal)}/">${origin(portal)}</a></td><td>${names}</td><td>${codes}</td></tr>`;
}

/** Every request the portals received since the last reset, newest first, readable without signing in. */
function submittedRequests(): string {
  const cases = submitted
    .toReversed()
    .map((a) => `<section class="card"><p class="muted">${esc(a.portal)}</p>${caseDetail(a)}</section>`);
  const body = cases.join('') || '<p class="muted">No requests submitted since the last reset.</p>';
  return `<main class="wrap"><h1>Submitted requests</h1><p><a href="/mock/state">As JSON</a></p>${body}</main>`;
}
