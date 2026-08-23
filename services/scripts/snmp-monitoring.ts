import { runStandalone } from './runtime.js';

runStandalone((runtime) => runtime.snmp).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
