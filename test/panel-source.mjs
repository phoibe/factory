import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
// PANEL_DIR replays a check on another copy of the panel (a past commit's files), see test/panel-session.test.mjs.
const dir = process.env.PANEL_DIR ? pathToFileURL(resolve(process.env.PANEL_DIR) + '/') : new URL('../panel/', import.meta.url);
export const files = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort().map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
export const all = Object.values(files).join('\n');
export const fn = (name) => all.match(new RegExp(`(?:async )?function ${name}\\([^)]*\\)[^]*?\\n\\}\\n`))?.[0] || '';
export const resets = [...all.matchAll(/^onReset\(\(\) => \{\n[^]*?\n\}\);$/gm)].map((m) => m[0]);
