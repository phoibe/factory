// Issue #950: a deploy can succeed while the server never answers (December 2026: every deploy was green while
// neither Modal app ran any more). Calls the deployed server for real, at the address the panel builds (issue #642)
// and with its patience.
// Run by .github/workflows/pages.yml: node health.mjs <chat-server.json>, the key in FACTORY_CHAT_KEY.
// The address is secret (issue #737) and a network error names it: only the fixed sentences below are ever printed.
import { readFileSync } from 'node:fs';
import { chatServerAddress } from '../../panel/lib.mjs';
import { LIVE_WAKE_MS } from '../../panel/chat.mjs';

const TRIES = 2; // the old server may still be giving way to the new one
const fail = (said) => { console.log(`::error::${said}`); process.exit(1); };

// null when the server answers, else what it did instead.
async function problem(address) {
  try {
    const res = await fetch(`${address}/health`, { cache: 'no-store', signal: AbortSignal.timeout(LIVE_WAKE_MS) });
    const body = await res.json().catch(() => null);
    return res.ok && body?.ok === true ? null : `réponse HTTP ${res.status}`;
  } catch {
    return 'aucune réponse';
  }
}

let template = null;
try { ({ template } = JSON.parse(readFileSync(process.argv[2], 'utf8'))); } catch { /* unreadable: no address below */ }
const address = chatServerAddress(template, process.env.FACTORY_CHAT_KEY);
if (!address) fail("Le tableau de bord ne reconnaît pas l'adresse du serveur de discussion.");
let last = null;
for (let i = 0; i < TRIES; i++) {
  if (i) await new Promise((r) => setTimeout(r, 5000));
  last = await problem(address);
  if (!last) process.exit(0);
}
fail(`Le serveur de discussion est en ligne mais ne répond pas (${last}) : les messages passent par le chemin de secours. À regarder sur modal.com : limite d'usage du compte, puis journal de l'application factory-chat.`);
