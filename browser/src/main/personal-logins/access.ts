/** Tie consent to one human-operated desktop, account, partition and native page. */
import type { AppServices } from '../app/services.ts';
import { desktopRuntime } from '../app/runtime.ts';
import { accountOf } from '../app/saved-accounts.ts';
import { passkeySource, type PasskeySource } from '../app/passkey-request.ts';
import { privateSession } from '../native-contexts/index.ts';
import { LoginError, site } from './entries.ts';
import type { LoginOwner } from './store.ts';

/** Neither an agent's browser nor a recording may operate on personal passwords. */
export function human(scope: AppServices): boolean {
  const { shell, tabs, config, control, recorder, governance } = scope;
  if (!desktopRuntime(config) || governance.configuration || tabs.privateSession || recorder.recording) return false;
  if (!config.values.apiKey || !scope.persona.active || !shell.browsingMode || !shell.alive()) return false;
  const state = control.snapshot();
  return shell.window.isFocused() && state.interactive && !state.busy && !state.localClients && state.mode !== 'agent';
}

/** Bind both keys so an identical persona name on another project cannot open this file. */
export function loginOwner(scope: AppServices): LoginOwner {
  if (!human(scope)) throw new LoginError('unavailable');
  return { account: accountOf(scope.config.values), partition: scope.persona.partitionName() };
}

/** Only an ordinary HTTPS page in the active persona can receive an account picker. */
function personalPage(scope: AppServices, page: import('electron').WebContents): boolean {
  if (!scope.personalLogins?.documents.fresh(page)) throw new LoginError('reload');
  const origin = site(page.getURL());
  if (!origin || page.isLoadingMainFrame() || page.mainFrame.origin !== origin) return false;
  return !privateSession(page.session) && page.session === scope.persona.session();
}

/** Resolve the real selected normal page. Never take a target origin or tab id from the renderer. */
export function selected(scope: AppServices): PasskeySource {
  const tab = scope.tabs.find(scope.tabs.activeTabId);
  const page = tab?.view.webContents;
  if (!page || page.isDestroyed() || tab.home || tab.window) throw new LoginError('target');
  if (tab.protection !== 'protected' || !personalPage(scope, page)) throw new LoginError('target');
  if (scope.agentTab.claimed().includes(tab.id)) throw new LoginError('target');
  const source = passkeySource(scope, page, page.mainFrame);
  if (!source || source.owner !== scope) throw new LoginError('target');
  return source;
}
