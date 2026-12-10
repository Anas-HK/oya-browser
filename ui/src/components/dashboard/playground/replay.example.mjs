/** Replay an unsaved navigation playbook using the current browser and the Oya SDK. */
export async function replayNavigation(session, input) {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Enter an HTTP or HTTPS URL without embedded credentials.');
  const playbook = { schemaVersion: 2, steps: [{ action: 'navigate', url: url.href }] };
  const run = await session.submit({ playbook }, { autoHeal: false });
  const result = await run.done;
  return 'Replayed ' + result.steps + ' of ' + result.total + ' steps.';
}
