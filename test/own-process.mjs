// Stops, at the end of a test file, a machine keeper (machine-turn.mjs hold) known by its number only. The number of a
// keeper already gone may meanwhile be another process's: the suites start tens of thousands of them, and one ended an
// unrelated test by surprise (hunt #990). So the process is stopped only when it still is a keeper.
import { readFileSync } from 'node:fs';

export function stopKeeper(pid) {
  try { if (process.platform === 'linux' && !readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('machine-turn.mjs')) return false; } catch { return false; }
  try { process.kill(pid, 'SIGKILL'); return true; } catch { return false; }
}
