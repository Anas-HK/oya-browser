// Get a browser signed in to a portal, as that portal's profile: an Oya cloud browser (a sandbox on your
// Oya server's workers) reaching the portal through a tunnel, or your Oya desktop app when the server
// cannot start cloud browsers.
// Sign-in is its own ask(), so the playbook saved afterwards holds only the request itself:
// it replays without a login or a one-time code baked into its steps.
import './env.ts';
import { Oya, OyaError, type Browser, type PersonaInfo } from '@oya-ai/browser';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { INBOX_URL, RESET_URL, confirmed, type Portal } from './cases.ts';
import { portalProfile } from './profile.ts';
import { saveLogin } from './login.ts';
import { closeTunnel, openTunnel } from './tunnel.ts';

/** Asks the agent to sign in with the profile's stored login and authenticator. It never sees either. */
const SIGN_IN = `Sign in to this site using the credentials stored on the active profile.
If it asks how to receive a verification code, choose the authenticator app when offered, then complete the code.
If the site only emails a code, request it and complete it: the code is read from the profile's mailbox. If that fails, ask the person for the code and type what they reply.
Stop on the signed-in home page. Answer DONE once signed in, otherwise FAILED with the reason.`;

/** Exit code after Ctrl-C, as a shell reports it (128 + SIGINT). */
const INTERRUPTED = 130;

/** A signed-in browser, the portal's home page as that browser reaches it, and how to let it go. */
interface Session {
  browser: Browser;
  home: string;
  [Symbol.asyncDispose]: () => Promise<void>;
}

/**
 * A browser freshly signed in to the portal: an Oya cloud browser when your server can start one, else
 * your Oya desktop app. `await using` it: a cloud browser stops (so its billing ends) and its tunnel
 * closes however the run ends.
 */
export async function signedIn(portal: Portal): Promise<Session> {
  holdRunLock();
  await fetch(RESET_URL, { method: 'POST' }); // every run starts signed out, with no earlier request on file
  const oya = new Oya(); // reads OYA_API_KEY and OYA_BASE_URL from .env
  const profile = await portalLogin(oya, portal);

  // OYA_DESKTOP=1 skips the cloud: customer demos show the agent and its Take control button in the desktop app.
  const cloud = process.env.OYA_DESKTOP ? null : await onCloud(oya, profile, portal);
  const session = cloud ?? (await onDesktop(oya, profile, portal));
  try {
    // submit() rather than ask(): a background run can stop and ask for help, which RadMD's emailed code needs.
    const run = await session.browser.submit({ prompt: SIGN_IN }, { onHumanAttention: askInTerminal });
    const answer = (await run.done).text ?? '';
    if (!confirmed(answer)) throw new Error(`Sign-in did not finish: ${answer}`);
    return session;
  } catch (error) {
    await session[Symbol.asyncDispose]();
    throw error;
  }
}

/** The portal's English profile on this server, created with its login the first time (what `npm run setup` does). */
async function portalLogin(oya: Oya, portal: Portal) {
  const { profile, created } = await portalProfile(oya, portal.name);
  if (!created) return profile;
  const saved = await saveLogin(oya, profile.id, portal, new URL(portal.start).hostname);
  console.log(`Created the profile ${profile.name} on this server: ${saved}`);
  return profile;
}

/**
 * An Oya cloud browser (a sandbox on your server's workers) on the portal, reached through a tunnel since
 * the portals run on this machine. Null when the server is not set up to start cloud browsers.
 */
async function onCloud(oya: Oya, profile: PersonaInfo, portal: Portal): Promise<Session | null> {
  console.log('Starting a cloud browser...');
  const browser = await startCloud(oya, profile);
  if (!browser) return null;
  const end = async () => {
    closeTunnel();
    await browser.stop();
  };
  // Ctrl-C or a closed terminal skips `await using`, so stop the worker and close the tunnel here too.
  const interrupted = () => void end().finally(() => process.exit(INTERRUPTED));
  process.once('SIGINT', interrupted).once('SIGTERM', interrupted).once('SIGHUP', interrupted);
  try {
    console.log(`Watch it live: ${browser.liveViewUrl()}`);
    const url = await openTunnel(new URL(portal.start).hostname);
    console.log(`${portal.name} is public for this run at ${url}`);
    await saveLogin(oya, profile.id, portal, new URL(url).hostname); // the login, for this run's address
    await browser.goto(`${url}/`);
    return { browser, home: portal.home.replace(new URL(portal.start).origin, url), [Symbol.asyncDispose]: end };
  } catch (error) {
    await end();
    throw error;
  }
}

/** A cloud browser as this profile, or null (having said why) when the server has none to give. */
async function startCloud(oya: Oya, profile: PersonaInfo) {
  try {
    return await oya.browser.start({ provider: 'oya-cloud', persona: profile.id, name: profile.name });
  } catch (error) {
    const missing = error instanceof OyaError && (error.body as { missing?: string[] } | null)?.missing;
    if (!missing) throw error;
    console.log(`\n! Your Oya server (${process.env.OYA_BASE_URL ?? ''}) is not set up to start cloud browsers,`);
    console.log(`  so this run uses your Oya desktop app instead. Missing on the server: ${missing.join(', ')}.`);
    if (missing.includes('OYA_PUBLIC_WS_URL')) {
      console.log(`  Whoever deploys it sets OYA_PUBLIC_WS_URL to the address browsers connect back to;`);
      console.log(`  on Amazon ECS, the control plane's private name, e.g. ws://control.<stack>.internal:3100/ws.`);
    }
    return null;
  }
}

/**
 * Your Oya desktop app, signed in as this profile, on the portal at its local address: pairs the app on
 * first run, and switches a running app that has another profile open (confirm the "Connect" prompt in
 * the app when it appears). It stays open after the run.
 */
async function onDesktop(oya: Oya, profile: PersonaInfo, portal: Portal): Promise<Session> {
  let browser = await oya.desktop.connect({ persona: profile.id });
  if (browser.persona !== profile.id) browser = await switchedByHand(oya, profile);
  console.log('Watch it in the Oya desktop app.');
  // stop() on your app ends this run's lane: the app stays connected and yours, and closes the one tab
  // the run worked in. Ctrl-C or a closed terminal skips `await using`, so the signals end it too.
  const end = async () => {
    await browser.stop();
  };
  const interrupted = () => void end().finally(() => process.exit(INTERRUPTED));
  process.once('SIGINT', interrupted).once('SIGTERM', interrupted).once('SIGHUP', interrupted);
  await browser.goto(portal.start);
  return { browser, home: portal.home, [Symbol.asyncDispose]: end };
}

/** How long to wait for you to switch the desktop app's profile. */
const SWITCH_TIMEOUT_MS = 180_000;

/**
 * SDK 1.0.127 and older cannot switch a desktop app that is already running, so this asks you to,
 * and waits until the app reconnects as the profile. 1.0.128 and newer switch it themselves.
 */
async function switchedByHand(oya: Oya, profile: PersonaInfo) {
  console.log(`\n! Your Oya desktop app has another profile open, and this SDK version cannot switch it.`);
  console.log(`  In the app, open the Ask pane and pick "${profile.name}" in the Profile dropdown. Waiting...`);
  const deadline = Date.now() + SWITCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const desktop = (await oya.browser.list()).find((b) => b.provider === 'oya-desktop' && b.persona === profile.id);
    if (desktop) {
      console.log(`  Switched to "${profile.name}".`);
      return oya.browser.get(desktop.id);
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error(`The desktop app did not switch to "${profile.name}" within 3 minutes`);
}

/**
 * What a run asks for when it cannot finish on its own: an emailed code on a profile with no mailbox
 * to read it from (add your Gmail to the profile in the Oya dashboard), or anything else it needs a person for.
 */
async function askInTerminal(request: { message: string; respond: (answer: string) => Promise<unknown> }) {
  console.log(`\nThe run needs you: ${request.message}`);
  console.log(`Emailed codes also reach the portals' own inbox: ${INBOX_URL}`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await terminal.question('Type the code (or press Enter once you finished it in the browser): ');
  terminal.close();
  await request.respond(answer.trim() || 'done');
}

/** Marks a run in progress, holding the process id of the run. */
const RUN_LOCK = new URL('.run.lock', import.meta.url);

/**
 * One run at a time: every run resets the portals, which signs out a run that is still going, and
 * there is one tunnel and one desktop app. A second run stops here and says which one is going.
 */
function holdRunLock() {
  const holder = Number(readFileSync(RUN_LOCK, { encoding: 'utf8', flag: 'a+' }) || 0);
  if (holder && holder !== process.pid && isRunning(holder))
    throw new Error(
      `Another run is in progress (process ${holder}). Wait for it to finish, or stop it, then try again.`,
    );
  writeFileSync(RUN_LOCK, String(process.pid));
  process.on('exit', () => rmSync(RUN_LOCK, { force: true }));
}

/** Whether a process with this id is still running. */
function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
