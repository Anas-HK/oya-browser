// Replay the playbook saved by run.ts: the same request steps without the LLM, with any data you pass.
//   node replay.ts availity
import { playbookName, portalArg, requestData } from './cases.ts';
import { signedIn } from './session.ts';

const portal = portalArg();
await using session = await signedIn(portal);
const { browser, home } = session;
const name = playbookName(portal.name);

// With autoHeal (the default), a step that no longer fits the page goes to the agent, which finishes
// the request and saves its fix as a draft. Pass { autoHeal: false } to fail on such a step instead.
const result = await browser.play(name, { start: home, ...(await requestData(portal)) });

if (!result.fellBack) {
  console.log(`Replayed all ${result.total} steps without the LLM.`);
} else {
  console.log(`Step ${result.steps + 1} of ${result.total} no longer fit, so the agent finished: ${result.text ?? ''}`);
}

if (result.draft) {
  console.log(`Its fix is saved as "${result.draft}". Keep it with oya.playbooks.promote('${name}').`);
}
console.log('Check the submitted request at http://localhost:4400/mock/state');
