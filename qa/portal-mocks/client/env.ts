// Loads client/.env over the shell's environment, so a key exported for another tool can't shadow this
// project's. Every script imports this first, so it also turns a failure into one readable line.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

try {
  Object.assign(process.env, parseEnv(readFileSync(new URL('.env', import.meta.url), 'utf8')));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

// A failed step reads as what went wrong, not a stack trace. DEBUG=1 shows the trace.
process.on('uncaughtException', (error) => {
  if (process.env.DEBUG) console.error(error);
  else console.error(`\n✖ ${error.message}`);
  process.exit(1);
});
