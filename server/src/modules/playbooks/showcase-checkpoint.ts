/** Public examples stop when leaving their demo site or reaching an authentication requirement. */
import { evaluateIn } from '../../app/http.ts';

/** Read page state without filling credentials, requesting a code or acting on a verification page. */
const pageState = `(() => {
  const fields = 'input[type="password"], input[autocomplete="one-time-code"], iframe[title*="challenge" i], iframe[title*="captcha" i]';
  const blocked = [...document.querySelectorAll(fields)].some(el => el.getClientRects().length);
  return { origin: location.origin, path: location.pathname, blocked };
})()`;

/** Refuse before continuing a public workflow if a redirect, sign-in or challenge prevents anonymous use. */
export const showcaseCheckpoint = (id: string, origin: string, training: boolean) => async () => {
  const page = await evaluateIn(id, pageState);
  if (page?.origin !== origin || (training && !page.path?.startsWith('/showcase/')))
    throw new Error('Showcase stopped because the browser left the example site.');
  if (page.blocked) throw new Error('Showcase stopped at a sign-in or verification page.');
};
