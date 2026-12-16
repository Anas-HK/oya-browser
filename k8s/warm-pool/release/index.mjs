/** GitHub release entry point. One safe summary line, even when the runner has invalid credentials. */
import { appendFileSync } from 'node:fs';
import { kubernetes } from './api.mjs';
import { release } from './rollout.mjs';

async function main() {
  const result = await release(await kubernetes(), process.env);
  if (!result.ok) process.exitCode = 1;
  console.log(result.message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.message + '\n');
}
main().catch(() => {
  console.error('Failed during cluster setup. Check the deployment credentials.');
  process.exitCode = 1;
});
