/** Typed portal implementation; fixture behavior remains local. */
import type { Session } from '../../types/index.ts';
/** Availity signed-in navigation and authorization landing layout from supplied screenshots. */
import { esc } from '../../core/index.ts';
/** Use the observed two navigation bars with fixture account text and local destinations. */
export function availityHeader(session: Session) {
  return `<div class="av-shell"><div class="av-top"><a class="av-logo" href="/public/apps/home/"><img src="/mock/assets/availity.png" alt="Availity"> <span>ESSENTIALS</span></a><a href="/public/apps/home/">⌂ Home</a><a href="/mock/help">♧ Notifications <b>1</b></a><a href="/mock/help">♡ My Favorites ⌄</a><span class="av-spacer"></span><a href="/mock/help">California ⌄</a><a href="/mock/help">❔ Help and Training ⌄</a><a href="/mock/help">${esc((session.name || '').split(' ')[0])}'s Account ⌄</a><a href="/logout">♙ Logout</a></div><nav class="av-nav"><a href="/public/apps/authorizations/">Patient Registration ⌄</a><a href="/public/apps/claims/">Claims &amp; Payments ⌄</a><a href="/mock/help">My Providers ⌄</a><a href="/mock/help">Payer Spaces ⌄</a><a href="/mock/help">More ⌄</a><a href="/mock/help">Reporting ⌄</a><span class="av-spacer"></span><input aria-label="Keyword Search" placeholder="Keyword Search"></nav></div>`;
}
/** Observed application tiles, retaining local-only targets for unavailable surfaces. */
const TILES = [
  ['AR', 'Authorization/Referral Inquiry', 'inquiry'],
  ['A', 'Authorization Request', 'request'],
  ['R', 'Referral Request', 'request'],
  ['AR', 'Authorization/Referral Dashboard', 'inquiry'],
  ['P', 'Drug Prior Authorization', null],
];
/** Match the authorization catalog's widths, hierarchy and two content sections. */
export function authorizationLanding() {
  const tiles = TILES.map(
    ([mark, label, path]) =>
      `<article class="av-app-tile"><span class="av-app-icon">${mark}</span><div><a href="${path ? '/public/apps/authorizations/' + path : '/mock/help'}">${label}</a>${(label || '').includes('Dashboard') ? '' : '<small><span class="av-question">?</span> View Payers</small>'}</div><span class="av-favorite">♡</span></article>`,
  ).join('');
  return `<main class="av-catalog"><p class="av-breadcrumb"><a href="/public/apps/home/">Home</a> › Authorizations &amp; Referrals</p><h1><span class="av-app-icon">A&amp;R</span>Authorizations &amp; Referrals</h1><section class="av-catalog-panel"><h2>Multi-Payer Authorizations and Referrals</h2><div class="av-app-grid">${tiles}</div></section><section class="av-catalog-panel"><h2>Additional Authorizations and Referrals</h2><div class="av-vendor-grid">${['Prior Authorization - Medical Drugs (BCBSMN)', 'Carelon Medical Benefits Management', 'Aetna Radiology Oncology Prior Authorization', 'Carelon Medical Benefits Management'].map((label) => `<a href="/public/apps/authorizations/request">♡ ${label}</a>`).join('')}</div></section></main>`;
}
