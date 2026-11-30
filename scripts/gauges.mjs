// The top plan gauges' reading (issue #651), run by .github/workflows/gauges.yml when a dashboard asks for it: at most
// one request to Claude per 10 minutes, whatever the number of screens open; the result goes to gauges.json on the
// factory-runners branch, where the panel reads it. The key is never logged, nor Claude's answer.
import { fileURLToPath } from 'node:url';
import { github } from './lib/github.mjs';
import { branchStore } from './runners.mjs';
import { API_URL, requestInit, readingFrom, merged } from './lib/gauges.mjs';
import { GAUGES_FILE, READ_EVERY, parseGauges } from '../panel/gauges.mjs';

export async function takeReading({ token, store, fetchImpl = fetch, now = () => new Date() }) {
  const prev = parseGauges(await store.read(GAUGES_FILE));
  const started = now();
  const age = prev ? started.getTime() - Date.parse(prev.at) : Infinity;
  if (age >= 0 && age < READ_EVERY) return { skipped: true };
  let reading;
  if (!token) reading = { all: null, fable: null, error: 'refused' };
  else {
    try {
      const res = await fetchImpl(API_URL, requestInit(token));
      reading = readingFrom(res);
      reading.status = res.status;
    } catch {
      reading = { all: null, fable: null, error: 'missing' };
    }
  }
  const live = merged(prev, reading, started);
  await store.write(GAUGES_FILE, live);
  return { live, status: reading.status ?? null };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const gh = github({ token: process.env.GITHUB_TOKEN, repo: process.env.GITHUB_REPOSITORY });
  takeReading({ token: (process.env.CLAUDE_CODE_OAUTH_TOKEN || '').trim(), store: branchStore(gh) })
    .then((r) => {
      if (r.skipped) return console.log('skipped: fresh');
      const given = ['all', 'fable'].filter((k) => r.live[k]?.at === r.live.at);
      console.log(`status ${r.status ?? 'none'}; gauges: ${given.join(', ') || 'none'}${r.live.error ? `; error: ${r.live.error}` : ''}`);
    })
    .catch((e) => { console.error(String(e?.message || e)); process.exit(1); });
}
