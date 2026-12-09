/** Prompt discovery, server-side playbook generation and replay use only the Oya SDK. */
import type { Oya } from '@oya-ai/browser';
import { JSON_INDENT } from '../core/constants.ts';
import { ORIGINS } from '../core/index.ts';
import type { Portal } from '../types/index.ts';
import { promptText, saveArtifact, savedPlaybook, scenario } from './artifacts.ts';
import { selectedBrowser } from './profiles.ts';
/** Learn the flow from a prompt, then save the trace-derived playbook on the control plane. */
export async function learn(oya: Oya, portal: Portal): Promise<void> {
  const browser = await selectedBrowser(oya, portal),
    data = { ...(await scenario(portal)), portal, start: ORIGINS[portal] };
  const answer = await browser.ask(await promptText(), { data });
  await saveArtifact(`${portal}-answer`, { answer });
  if (!/^DONE\b/m.test(answer)) throw new Error('Prompt did not confirm completion; no playbook saved');
  const playbook = await browser.toPlaybook(`portal-${portal}-${Date.now()}`);
  await saveArtifact(`${portal}-playbook`, playbook);
  console.log(JSON.stringify({ answer, name: playbook.name, steps: playbook.steps }));
}
/** Replay only the generated workflow saved by this installation. */
export async function replay(oya: Oya, portal: Portal): Promise<void> {
  const browser = await selectedBrowser(oya, portal),
    name = await savedPlaybook(portal);
  const result = await browser.play(name, { ...(await scenario(portal)), start: ORIGINS[portal] }, { autoHeal: false });
  await saveArtifact(`${portal}-replay`, result);
  console.log(JSON.stringify(result));
}
/** Show server state without navigating a browser. */
export async function doctor(oya: Oya): Promise<void> {
  const profiles = await oya.profiles.list(),
    browsers = await oya.browser.list(),
    playbooks = await oya.playbooks.list();
  console.log(JSON.stringify({ profiles, browsers, playbooks }, null, JSON_INDENT));
}
