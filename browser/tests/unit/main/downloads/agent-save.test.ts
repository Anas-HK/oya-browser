/**
 * Unit tests for asking whether an agent may save a download: a warning over the tab's window,
 * Allow remembered per profile and site, Block never remembered, one dialog per site at a time,
 * and a file name that cannot disguise its extension.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { AgentSaves, agentSavePrompt } from '../../../../src/main/downloads/agent-save.ts';
import { SitePermissionStore } from '../../../../src/main/app/site-permissions.ts';

/** The prompt over a page at `pageUrl`, a grant store, and a dialog that answers from `answers` (1 = Allow). */
function setup(answers: number[], pageUrl = 'https://appstoreconnect.apple.com/access/integrations/api') {
  let filename = 'AuthKey_ABC.p8';
  let grants: any = null;
  const sitePermissions = new SitePermissionStore({ read: () => grants, write: (v: any) => void (grants = v) } as any);
  /** Each dialog shown: the window it was over, and what it said. */
  type Shown = {
    /** The window it was parented to. */
    parent: unknown;
    /** The message box options. */
    options: any;
  };
  const shown: Shown[] = [];
  const window = { isDestroyed: () => false };
  const showMessageBox = async (...args: any[]) => {
    shown.push({ parent: args.length === 2 ? args[0] : undefined, options: args.at(-1) });
    return { response: answers.shift() ?? 0 };
  };
  const windows = { ownerOfContents: () => ({ shell: { window } }) };
  const saves = new AgentSaves({ electron: { dialog: { showMessageBox } }, sitePermissions, windows } as any);
  const contents = { getURL: () => pageUrl } as any;
  const item = { getURL: () => 'https://cdn.apple.test/key', getFilename: () => filename } as any;
  const ask = (partition = 'persist:oya-a') => saves.allowed(contents, item, partition);
  const named = (name: string) => void (filename = name);
  return { ask, shown, window, sitePermissions, named };
}

it('asks with a warning naming the page’s site and the file, over the tab’s window', async () => {
  const { ask, shown, window } = setup([1]);
  assert.equal(await ask(), true);
  assert.equal(shown[0].parent, window);
  assert.equal(shown[0].options.type, 'warning');
  assert.equal(shown[0].options.message, 'Allow agents to save files from https://appstoreconnect.apple.com?');
  assert.match(shown[0].options.detail, /“AuthKey_ABC\.p8”/);
});

it('Block is the default, and Enter or Escape choose it', () => {
  const prompt = agentSavePrompt('https://a.test', 'f');
  assert.deepEqual([prompt.buttons, prompt.defaultId, prompt.cancelId], [['Block', 'Allow'], 0, 0]);
});

it('Allow is remembered: the next download from the site saves without asking', async () => {
  const { ask, shown } = setup([1]);
  await ask();
  assert.equal(await ask(), true);
  assert.equal(shown.length, 1);
});

it('Block is never remembered: the next download asks again', async () => {
  const { ask, shown } = setup([0, 0]);
  assert.equal(await ask(), false);
  assert.equal(await ask(), false);
  assert.equal(shown.length, 2);
});

it('an Allow in one profile does not answer for another', async () => {
  const { ask, shown } = setup([1, 0]);
  await ask('persist:oya-a');
  assert.equal(await ask('persist:oya-b'), false);
  assert.equal(shown.length, 2);
});

it('forgetting the profile’s site permissions brings the question back', async () => {
  const { ask, shown, sitePermissions } = setup([1, 1]);
  await ask();
  sitePermissions.forget('persist:oya-a');
  await ask();
  assert.equal(shown.length, 2);
});

it('downloads arriving while the question is open share its one answer', async () => {
  const { ask, shown } = setup([1]);
  assert.deepEqual(await Promise.all([ask(), ask(), ask()]), [true, true, true]);
  assert.equal(shown.length, 1);
});

it('a blank page is named by its download’s site', async () => {
  const { ask, shown } = setup([1], 'about:blank');
  await ask();
  assert.equal(shown[0].options.message, 'Allow agents to save files from https://cdn.apple.test?');
});

it('strips characters that reorder text, so a name cannot disguise its extension', () => {
  const { detail } = agentSavePrompt('https://a.test', 'AuthKey‮8p.exe');
  assert.match(detail!, /“AuthKey8p\.exe”/);
});

it('a file that can run is asked about every time, and its Allow is never remembered', async () => {
  const { ask, shown, named } = setup([1, 1, 0]);
  named('Installer.dmg');
  assert.equal(await ask(), true);
  assert.match(shown[0].options.detail, /asked every time/);
  assert.equal(await ask(), true);
  named('report.pdf');
  assert.equal(await ask(), false, 'nothing was remembered for the site');
  assert.equal(shown.length, 3);
});

it('a site already allowed still asks about a file that can run', async () => {
  const { ask, shown, named } = setup([1, 0]);
  await ask();
  named('run.command');
  assert.equal(await ask(), false);
  assert.equal(shown.length, 2);
});

it('different files arriving together are each asked about', async () => {
  const { ask, shown, named } = setup([1, 0]);
  const first = ask();
  named('second.p8');
  assert.deepEqual(await Promise.all([first, ask()]), [true, false]);
  assert.equal(shown.length, 2);
});

it('a name ending in dots or spaces is judged by the extension it is saved with', async () => {
  const { ask, shown, named } = setup([1, 1]);
  named('Installer.exe. ');
  await ask();
  assert.match(shown[0].options.detail, /“Installer\.exe”.*asked every time/);
  await ask();
  assert.equal(shown.length, 2, 'the Allow was not remembered');
});

it('an invisible character cannot hide a runnable extension', () => {
  const { detail } = agentSavePrompt('https://a.test', 'setup.ex​e');
  assert.match(detail!, /“setup\.exe”.*asked every time/);
});

it('copies of a runnable file arriving together are each asked about', async () => {
  const { ask, shown, named } = setup([1, 0]);
  named('run.command');
  assert.deepEqual(await Promise.all([ask(), ask()]), [true, false]);
  assert.equal(shown.length, 2);
});

it('archives, disk images, pages and location files are asked about every time', () => {
  for (const name of ['a.zip', 'a.tar.gz', 'a.iso', 'a.html', 'a.webloc', 'a.url', 'a.mobileconfig', 'a.docm']) {
    assert.match(agentSavePrompt('https://a.test', name).detail!, /asked every time/, name);
  }
  assert.doesNotMatch(agentSavePrompt('https://a.test', 'report.pdf').detail!, /asked every time/);
});

it('tabs and Unicode spaces mixed with trailing dots cannot hide a runnable extension', () => {
  for (const name of ['setup.exe.\t', 'setup.exe. ', 'setup.exe 　.']) {
    assert.match(
      agentSavePrompt('https://a.test', name).detail!,
      /“setup\.exe”.*asked every time/,
      JSON.stringify(name),
    );
  }
});
