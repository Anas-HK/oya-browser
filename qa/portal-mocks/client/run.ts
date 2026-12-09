// Run the prompt once on a portal, then save what the agent did as a playbook you can replay.
//   node run.ts availity
import { readFile } from 'node:fs/promises';
import { confirmed, playbookName, portalArg, requestData } from './cases.ts';
import { signedIn } from './session.ts';

const portal = portalArg();
const prompt = await readFile(new URL('prompt.txt', import.meta.url), 'utf8');
await using session = await signedIn(portal);
const { browser, home } = session;

// `data` fills the prompt's {{placeholders}}. The same prompt works on real portals with real data.
const answer = await browser.ask(prompt, {
  data: { portal: portal.name, start: home, ...(await requestData(portal)) },
});

console.log(answer);

if (!confirmed(answer)) {
  throw new Error('The agent did not confirm a submission, so no playbook was saved');
}

// Saves the last ask() (the request, not the sign-in) as a playbook.
const playbook = await browser.toPlaybook(playbookName(portal.name));

console.log(`Saved playbook ${playbook.name}: ${playbook.steps} steps, variables ${playbook.variables.join(', ')}`);
