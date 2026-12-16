/** A short-lived sign-in hint from native input and navigation alone. Never monitor form fields. */
import type { AppServices } from '../app/services.ts';
import type { Tab } from '../tabs/types.ts';
import { SIGNIN_GESTURE_MS, SIGNIN_ROUTE } from './constants.ts';
import { human, selected } from './access.ts';
import { site } from './entries.ts';

/** A subsequent same-site departure can suggest manual saving, without asserting success. */
interface Gesture {
  /** The same focused desktop must own both sides. */
  scope: AppServices;
  /** Switches invalidate even a return to this profile. */
  epoch: symbol;
  /** Ignore delayed redirects. */
  time: number;
  /** Exact HTTPS origin, never a login path or query. */
  origin: string;
}

/** Browser-owned native events give a hint only. No account or password travels with the hint. */
export function watchSignIn(root: AppServices, tab: Tab, offer: (scope: AppServices) => void): void {
  let gesture: Gesture | undefined;
  const remember = () => void (gesture = signInGesture(root, tab));
  const arrived = () => {
    const prior = gesture;
    gesture = undefined;
    if (prior && departed(prior, tab)) offer(prior.scope);
  };
  observeLogin(tab, remember, arrived);
}

/** Subscribe only to native gestures and committed top-level navigations. */
function observeLogin(tab: Tab, remember: () => void, arrived: () => void): void {
  const page = tab.view.webContents;
  page.on('before-input-event', (_e, key) => key.type === 'keyDown' && key.key === 'Enter' && remember());
  page.on('before-mouse-event', (_e, mouse) => mouse.type === 'mouseDown' && mouse.button === 'left' && remember());
  page.on('did-stop-loading', arrived);
  page.on('did-navigate-in-page', (_e, _url, main) => main && arrived());
}

/** Decline background tabs, popups and unavailable views without interrupting page input. */
function signInGesture(root: AppServices, tab: Tab): Gesture | undefined {
  const url = URL.parse(tab.view.webContents.getURL());
  if (!url || !SIGNIN_ROUTE.test(url.pathname) || !site(url.href)) return;
  const scope = root.windows?.owner(tab.id);
  if (!scope || !human(scope) || !eligibleTab(scope, tab)) return;
  return { scope, epoch: scope.persona.policyEpoch, time: Date.now(), origin: url.origin };
}

/** Do not interrupt another dialog or offer anything on the new origin after a redirect. */
function departed(prior: Gesture, tab: Tab): boolean {
  const { scope, epoch, time, origin } = prior;
  if (Date.now() - time > SIGNIN_GESTURE_MS || epoch !== scope.persona.policyEpoch) return false;
  const url = URL.parse(tab.view.webContents.getURL());
  if (!url || site(url.href) !== origin || SIGNIN_ROUTE.test(url.pathname)) return false;
  return human(scope) && eligibleTab(scope, tab);
}

/** An optional prompt must never throw through the browser's event loop. */
function eligibleTab(scope: AppServices, tab: Tab): boolean {
  try {
    return !scope.overlays.names.size && selected(scope).tab === tab;
  } catch {
    return false;
  }
}
