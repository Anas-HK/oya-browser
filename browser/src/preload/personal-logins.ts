/** The sandboxed top frame accepts one explicit fill. No website API, credential reader or form submission. */
import type { IpcRenderer } from 'electron';
import { LOGIN_FILL } from '../shared/personal-logins.ts';

/** The form must still have the same elements after the round trip to main. */
interface LoginTarget {
  /** A replacement form cannot reuse the same controls and inherit consent. */
  form: HTMLFormElement;
  /** Even an in-place history update counts as a new destination. */
  route: string;
  /** Also detect history changes that keep the visible URL unchanged. */
  history: NavigationHistoryEntry | null | undefined;
  /** Only one visible, current password input in the document. */
  password: HTMLInputElement;
  /** A single visible account field in that same form, when one exists. */
  username?: HTMLInputElement;
}

/** Require the centre of the field to be on screen and unobstructed. */
const HALF = 0.5;

/** Reject inert, hidden, covered and offscreen controls, including those under a hidden parent. */
function usable(field: HTMLInputElement): boolean {
  if (!field.isConnected || field.readOnly || field.matches(':disabled, [inert] *')) return false;
  if (!field.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const { left, top, width, height } = field.getBoundingClientRect();
  return width > 0 && height > 0 && document.elementFromPoint(left + width * HALF, top + height * HALF) === field;
}

/** Submitters can be outside their owner form, including image inputs omitted by form.elements. */
function hasOverrides(form: HTMLFormElement): boolean {
  const controls = document.querySelectorAll<HTMLInputElement | HTMLButtonElement>('[formaction],[formmethod]');
  return Array.from(controls).some((control) => control.form === form);
}

/** Never fill signup/reset forms, cross-origin actions or GET forms that could put passwords in URLs. */
function safeForm(field: HTMLInputElement, origin: string): HTMLFormElement | undefined {
  const form = field.form;
  if (!form || form.method !== 'post' || URL.parse(form.action)?.origin !== origin) return;
  if (field.autocomplete.includes('new-password') || field.autocomplete.includes('one-time-code')) return;
  if (hasOverrides(form)) return;
  return form;
}

/** Resolve a unique ordinary sign-in form only after a person selected a login in browser chrome. */
function loginTarget(origin: string): LoginTarget | undefined {
  if (!window.isSecureContext || location.origin !== origin || location.protocol !== 'https:' || document.hidden)
    return;
  const inputs = Array.from(document.querySelectorAll('input'));
  const fields = inputs.filter((input) => input.type === 'password');
  if (fields.length !== 1 || !usable(fields[0])) return;
  const form = safeForm(fields[0], origin);
  if (!form) return;
  return accountField(inputs, fields[0], form);
}

/** Only a visible editable account box can receive a username. */
function accountInput(input: HTMLInputElement): boolean {
  return ['text', 'email', 'tel'].includes(input.type) && usable(input);
}

/** Never guess between multiple visible account inputs. */
function accountField(
  inputs: HTMLInputElement[],
  password: HTMLInputElement,
  form: HTMLFormElement,
): LoginTarget | undefined {
  const users = inputs.filter((input) => input.form === form && accountInput(input));
  if (users.length > 1 || users[0]?.autocomplete.includes('one-time-code')) return;
  return { password, username: users[0], form, route: location.href, history: window.navigation?.currentEntry };
}

/** Use the isolated world's native DOM setter. Discard an old value on pagehide, including BFCache. */
function enter(field: HTMLInputElement, value: string): void {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

/** A visible field replacement requires a fresh user selection. */
function sameTarget(target: LoginTarget, origin: string): boolean {
  const current = loginTarget(origin);
  if (!current || current.form !== target.form || current.route !== target.route) return false;
  if (current.history !== target.history) return false;
  return current.password === target.password && current.username === target.username;
}

/** A navigation, form mutation or loss of visibility during claim cancels the operation. */
async function fillSelected(ipc: IpcRenderer, token: string, origin: string): Promise<boolean> {
  const target = loginTarget(origin);
  if (!target) return false;
  const login = await ipc.invoke(LOGIN_FILL.claim, token);
  if (login?.origin !== origin || !sameTarget(target, origin)) return false;
  if (target.username) enter(target.username, login.username);
  if (!sameTarget(target, origin)) return false;
  return enterPassword(target.password, login.password);
}

/** Clear an authorized field on departure even if an input listener starts navigation. */
function enterPassword(field: HTMLInputElement, value: string): boolean {
  clearOnLeave(field);
  enter(field, value);
  return true;
}

/** Retire the filled secret even when the browser retains the old document. */
function clearOnLeave(field: HTMLInputElement): void {
  window.addEventListener(
    'pagehide',
    () => {
      field.value = '';
    },
    { once: true, capture: true },
  );
}

/** Only main can send this channel. Subframes and non-web documents have no listener. */
export function installPersonalLogins(ipc: IpcRenderer): void {
  if (!process.isMainFrame || location.protocol !== 'https:') return;
  // A prior document restored from back/forward cache may still have automation listeners.
  let departed = false;
  window.addEventListener('pagehide', () => void (departed = true), { once: true, capture: true });
  ipc.on(LOGIN_FILL.request, (_event, token: string, origin: string) => {
    if (departed) return ipc.send(LOGIN_FILL.finished, token, false);
    const done = (ok: boolean) => ipc.send(LOGIN_FILL.finished, token, ok);
    void fillSelected(ipc, token, origin).then(done, () => done(false));
  });
}
