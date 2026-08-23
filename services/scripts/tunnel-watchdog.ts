import { runStandalone } from './runtime.js';

runStandalone((runtime) => runtime.watchdog).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
