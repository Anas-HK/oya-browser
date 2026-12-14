/**
 * Unit tests for the person's downloads: a page's download is saved straight to
 * the Downloads folder under a free name and listed per profile, its progress and
 * end are recorded, and only a saved file that is still there can be opened.
 */
import { it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Downloads, type StoredDownload } from '../../../../src/main/downloads/index.ts';

let folder = '';
let temp = '';
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'oya-downloads-'));
  temp = mkdtempSync(join(tmpdir(), 'oya-staging-'));
  mock.timers.enable({ apis: ['setTimeout'] });
});
afterEach(() => {
  mock.timers.reset();
  rmSync(folder, { recursive: true, force: true });
  rmSync(temp, { recursive: true, force: true });
});

/** A page's download: its address, suggested name and bytes, saved where it is told. */
class FakeItem extends EventEmitter {
  /** Where the browser was told to save it. */
  path = '';
  /** Bytes so far. */
  received = 0;
  /** The address it comes from. */
  readonly url: string;
  /** The name the site suggested. */
  readonly name: string;
  /** Its size. */
  readonly total: number;
  /** `url`, `name` and `total` describe the file. */
  constructor(url = 'https://files.test/report.pdf', name = 'report.pdf', total = 2048) {
    super();
    [this.url, this.name, this.total] = [url, name, total];
  }
  /** The address it comes from. */
  getURL = () => this.url;
  /** The name the site suggested. */
  getFilename = () => this.name;
  /** Bytes so far. */
  getReceivedBytes = () => this.received;
  /** Its size. */
  getTotalBytes = () => this.total;
  /** Records the save path. */
  setSavePath = (path: string) => void (this.path = path);
  /** Where it is saving: '' until a path is set. */
  getSavePath = () => this.path;
  /** Whether it was cancelled. */
  cancelled = false;
  /** Cancels it, as Electron does: the transfer ends as cancelled. */
  cancel = () => {
    this.cancelled = true;
    this.emit('done', {}, 'cancelled');
  };
  /** The transfer finishes: its bytes are written where it was saving. */
  complete(bytes = 'key') {
    writeFileSync(this.path, bytes);
    this.emit('done', {}, 'completed');
  }
}

/** Downloads over a kept list, a session, and the shown profile `partition`. */
function setup(kept: StoredDownload[] | null = null) {
  let saved = kept;
  const opened: string[] = [];
  const persona = { partition: 'persist:oya-a', partitionName: () => persona.partition };
  const shell = {
    openPath: async (p: string) => void opened.push(p),
    showItemInFolder: (p: string) => opened.push(`folder:${p}`),
  };
  const electron = { app: { getPath: (name: string) => (name === 'temp' ? temp : folder) }, shell };
  const file = { read: () => saved, write: (v: StoredDownload[]) => void (saved = JSON.parse(JSON.stringify(v))) };
  const downloads = new Downloads({ electron, persona } as any, file);
  const session = new EventEmitter();
  downloads.mayAutoSave = () => true;
  downloads.install(session as any, 'persist:oya-a');
  const start = (item = new FakeItem()) => (session.emit('will-download', {}, item), item);
  return { downloads, start, opened, persona, saved: () => saved };
}

it('saves a download straight to the Downloads folder and lists it, newest first', () => {
  const { downloads, start } = setup();
  const item = start();
  assert.equal(item.path, join(folder, 'report.pdf'));
  start(new FakeItem('https://files.test/photo.png', 'photo.png'));
  assert.deepEqual(
    downloads.list().map((d) => [d.title, d.state]),
    [
      ['photo.png', 'progressing'],
      ['report.pdf', 'progressing'],
    ],
  );
});

it('never overwrites: a second file of the same name gets " (2)"', () => {
  const { downloads, start } = setup();
  start();
  assert.equal(start().path, join(folder, 'report (2).pdf'));
  assert.equal(downloads.list()[0].title, 'report (2).pdf');
});

it('keeps a suggested name to a plain file name in the Downloads folder', () => {
  const { downloads, start } = setup();
  assert.equal(start(new FakeItem(undefined, '../../etc/passwd')).path, join(folder, '.._.._etc_passwd'));
  assert.equal(downloads.list()[0].title, '.._.._etc_passwd');
});

it('records progress at most once per interval, and the end at once', () => {
  const { downloads, start, saved } = setup();
  const item = start();
  item.received = 1024;
  item.emit('updated', {}, 'progressing');
  assert.equal(saved()![0].received, 0, 'not yet written');
  mock.timers.tick(1000);
  assert.equal(saved()![0].received, 1024);
  item.received = 2048;
  item.emit('done', {}, 'completed');
  assert.deepEqual([downloads.list()[0].state, downloads.list()[0].received], ['completed', 2048]);
});

it('a cancelled or failed download says so', () => {
  const { downloads, start } = setup();
  start().emit('done', {}, 'cancelled');
  start(new FakeItem(undefined, 'b.zip')).emit('done', {}, 'interrupted');
  assert.deepEqual(
    downloads.list().map((d) => d.state),
    ['interrupted', 'cancelled'],
  );
});

it('lists only the shown profile, and never says where a file was saved', () => {
  const { downloads, start, persona } = setup();
  start();
  assert.equal('path' in downloads.list()[0], false);
  persona.partition = 'persist:oya-b';
  assert.deepEqual(downloads.list(), []);
});

it('opens or shows only a saved file that is still there', () => {
  const { downloads, start, opened } = setup();
  const item = start();
  const id = downloads.list()[0].id;
  assert.equal(downloads.open(id), false, 'still downloading');
  item.emit('done', {}, 'completed');
  assert.equal(downloads.open(id), true);
  assert.equal(downloads.reveal(id), true);
  assert.deepEqual(opened, [item.path, `folder:${item.path}`]);
  rmSync(item.path);
  assert.equal(downloads.open(id), false, 'moved or deleted');
});

it('removing and clearing take finished downloads off the list but leave their files', () => {
  const { downloads, start } = setup();
  const done = start();
  done.emit('done', {}, 'completed');
  start(new FakeItem(undefined, 'running.zip'));
  downloads.forget(downloads.list()[1].id);
  downloads.clear();
  assert.deepEqual(
    downloads.list().map((d) => d.title),
    ['running.zip'],
  );
  assert.equal(existsSync(done.path), true);
});

it('a download running when the app quit comes back as failed', () => {
  const kept = [
    {
      id: 'x',
      url: 'https://f.test/a',
      title: 'a',
      time: 1,
      state: 'progressing',
      received: 1,
      total: 2,
      path: '/x',
      partition: 'persist:oya-a',
    },
  ];
  assert.equal(setup(kept as StoredDownload[]).downloads.list()[0].state, 'interrupted');
});

it('keeps only the scheme of a data: address, which carries the whole file', () => {
  const { downloads, start } = setup();
  start(new FakeItem(`data:text/plain;base64,${'A'.repeat(1000)}`, 'a.txt'));
  assert.equal(downloads.list()[0].url, 'data:');
});

it('a transient interruption keeps a download in progress: only its end says how it went', () => {
  const { downloads, start } = setup();
  const item = start();
  item.emit('updated', {}, 'interrupted');
  mock.timers.tick(1000);
  assert.equal(downloads.list()[0].state, 'progressing', 'a resumable pause is not a failure');
  item.emit('done', {}, 'completed');
  assert.equal(downloads.list()[0].state, 'completed');
});

it('a download names the page it came from before a download-only tab closes', () => {
  const { downloads } = setup();
  const session = new EventEmitter();
  const order: string[] = [];
  const page = { id: 'page' };
  downloads.listedFrom = (id, contents) => order.push(`listed:${(contents as any)?.id}:${!!id}`);
  downloads.started = () => order.push('started');
  downloads.install(session as any, 'persist:oya-a');
  session.emit('will-download', {}, new FakeItem(), page);
  assert.deepEqual(order, ['listed:page:true', 'started']);
});

/** Downloads where every page is one an agent drives, and the person answers `answer` when asked. */
function agentSetup() {
  const parts = setup();
  const asked: string[] = [];
  let answer!: (allowed: boolean) => void;
  parts.downloads.mayAutoSave = () => false;
  parts.downloads.mayAgentSave = (_c, item) => (
    asked.push(item.getFilename()),
    new Promise<boolean>((resolve) => (answer = resolve))
  );
  const decide = async (allowed: boolean) => (answer(allowed), await new Promise((r) => setImmediate(r)));
  return { ...parts, asked, decide };
}

it('a download an agent starts is staged out of Downloads and asked about, never sent to Save As', () => {
  const { downloads, start, asked } = agentSetup();
  const item = start();
  assert.equal(item.path.startsWith(temp), true, 'a path is set, so Electron shows no Save As');
  assert.deepEqual(asked, ['report.pdf']);
  assert.deepEqual(downloads.list(), [], 'nothing listed until the person allows it');
});

it('allowed while it downloads, it is listed and moves to Downloads when it finishes', async () => {
  const { downloads, start, decide } = agentSetup();
  const item = start();
  await decide(true);
  assert.equal(downloads.list()[0].state, 'progressing');
  item.complete();
  assert.equal(readFileSync(join(folder, 'report.pdf'), 'utf8'), 'key');
  assert.equal(existsSync(item.path), false, 'the staged file is gone');
  assert.equal(downloads.list()[0].state, 'completed');
});

it('a file that finished before the person allowed it still reaches Downloads', async () => {
  const { downloads, start, decide } = agentSetup();
  start().complete();
  await decide(true);
  assert.equal(readFileSync(join(folder, 'report.pdf'), 'utf8'), 'key');
  assert.equal(downloads.list()[0].state, 'completed');
});

it('blocked while it downloads, it is cancelled and leaves no file and no entry', async () => {
  const { downloads, start, decide } = agentSetup();
  const item = start();
  writeFileSync(item.path, 'partial');
  await decide(false);
  assert.equal(item.cancelled, true);
  assert.equal(existsSync(item.path), false);
  assert.deepEqual(readdirSync(folder), []);
  assert.deepEqual(downloads.list(), []);
});

it('blocked after it finished, its staged file is removed', async () => {
  const { downloads, start, decide } = agentSetup();
  const item = start();
  item.complete();
  await decide(false);
  assert.equal(existsSync(item.path), false);
  assert.deepEqual(readdirSync(folder), []);
  assert.deepEqual(downloads.list(), []);
});

it('an allowed download that fails leaves nothing half-written in Downloads', async () => {
  const { downloads, start, decide } = agentSetup();
  const item = start();
  await decide(true);
  item.emit('done', {}, 'interrupted');
  assert.deepEqual(readdirSync(folder), []);
  assert.equal(downloads.list()[0].state, 'interrupted');
});

it('an allowed file that cannot be moved into Downloads stays staged rather than being lost', async () => {
  const { downloads, start, decide } = agentSetup();
  const item = start();
  await decide(true);
  rmSync(folder, { recursive: true, force: true });
  item.complete();
  assert.equal(readFileSync(item.path, 'utf8'), 'key', 'a one-time file is kept');
  assert.equal(downloads.list()[0].state, 'interrupted');
});

it('with no free name in Downloads, an allowed download is refused and leaves nothing staged', async () => {
  const { downloads, start, decide } = agentSetup();
  rmSync(folder, { recursive: true, force: true });
  const item = start();
  writeFileSync(item.path, 'partial');
  await decide(true);
  assert.equal(item.cancelled, true);
  assert.equal(existsSync(item.path), false);
  assert.deepEqual(downloads.list(), []);
});

it('the agent keeps its tab: allowing a download never closes it', async () => {
  const { downloads, start, decide } = agentSetup();
  let closed = false;
  downloads.started = () => void (closed = true);
  start();
  await decide(true);
  assert.equal(closed, false);
});
