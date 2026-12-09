/** SDK-based sign-in keeps MFA outside the authorization recording. */
import type { Oya, SubmitOptions } from '@oya-ai/browser';
import { createInterface } from 'node:readline/promises';
import { ORIGINS } from '../core/index.ts';
import type { Portal } from '../types/index.ts';
import { selectedBrowser } from './profiles.ts';
/** Let the operator complete real Gmail/SMS challenges without disclosing provider credentials. */
async function human(message: string): Promise<void> {
  if (!process.stdin.isTTY) throw new Error('MFA needs a terminal; run docker compose exec interactively');
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await terminal.question(`${message}\nComplete the challenge in your browser, then press Enter. `);
  } finally {
    terminal.close();
  }
}
/** Prompt the browser to sign in, with an explicit factor mode for real-delivery tests. */
export async function login(oya: Oya, portal: Portal): Promise<void> {
  const browser = await selectedBrowser(oya, portal);
  const run = await browser.submit({ prompt: loginPrompt() }, loginOptions(portal));
  console.log('Login run:', run.id);
  console.log(await run.done);
}
/** Factor instructions distinguish local test capture from real Gmail and Twilio delivery. */
function factorPrompt(factor: string): string {
  if (factor === 'profile')
    return 'Complete MFA using the factor configured on this profile. If it requires human input, request assistance and pause.';
  if (!['email', 'sms', 'authenticator'].includes(factor))
    throw new Error('OYA_MFA_METHOD must be profile, email, sms, or authenticator');
  return `Choose ${factor}. Complete the challenge using the profile factor where available; otherwise request human assistance. Never invent a verification code.`;
}

/** Credentials are resolved by Oya from the active profile, not embedded in prompt data. */
function loginPrompt(): string {
  const factor = process.env.OYA_MFA_METHOD || 'profile';
  return `Open {{start}}. Sign in using the credentials stored for this site on the active profile. Do not ask for or invent a username or password. Use the visible sign-in flow; if it has a username-only step, continue to the password step. Do not restart password sign-in while an MFA challenge is visible. ${factorPrompt(factor)} Stop on the signed-in landing page. Do not create a request. Stop after two failed login attempts.`;
}
/** SDK attention callback keeps real Gmail and phone access with the operator. */
function loginOptions(portal: Portal): SubmitOptions {
  return {
    data: { start: ORIGINS[portal] },
    onHumanAttention: async (attention) => {
      await human(attention.message);
      await attention.respond('done');
    },
  };
}
