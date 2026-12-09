/** SDK test runner: provision profiles, discover a flow, save it, then replay it. */
import { CLI_ARGUMENT_OFFSET } from '../core/constants.ts';
import { doctor, learn, replay } from './commands.ts';
import { client, portalOf } from './config.ts';
import { login } from './login.ts';
import { setup } from './profiles.ts';
/** Explicit commands never fall back to a different browser or a predefined workflow. */
async function main(): Promise<void> {
  const [command = 'doctor', argument] = process.argv.slice(CLI_ARGUMENT_OFFSET),
    oya = client();
  const commands = commandMap(oya, argument);
  if (!Object.hasOwn(commands, command))
    throw new Error('Commands: setup, doctor, login PORTAL, run PORTAL, replay PORTAL');
  await commands[command as keyof typeof commands]();
}
await main();

/** Bind explicit operations to their SDK client and selected portal. */
function commandMap(oya: ReturnType<typeof client>, argument: string | undefined) {
  return {
    setup: () => setup(oya),
    doctor: () => doctor(oya),
    login: () => login(oya, portalOf(argument)),
    run: () => learn(oya, portalOf(argument)),
    replay: () => replay(oya, portalOf(argument)),
  };
}
