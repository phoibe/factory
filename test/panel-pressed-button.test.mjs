import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Issue #935: the open page's button in the top bar wears the same quiet mark as the chosen project in the list,
// without a full ink frame nor a thick line at the bottom.
const css = readFileSync(new URL('../panel/style.css', import.meta.url), 'utf8');
const rule = (selector) => {
  const at = css.indexOf(selector + ' {');
  assert.ok(at >= 0, `rule ${selector} exists`);
  return css.slice(at, css.indexOf('}', at));
};

test('the open page button looks like the chosen project, without ink frame nor bottom line', () => {
  const pressed = rule('#general-open[aria-pressed="true"], #pile-open[aria-pressed="true"]');
  const current = rule('.project-item[aria-current="true"], .project-item[aria-current="true"]:hover');
  const value = (block, prop) => block.match(new RegExp(`(?:^|[;{ ])${prop}:\\s*([^;]+)`))?.[1].trim();
  assert.equal(value(pressed, 'background'), value(current, 'background'));
  assert.equal(value(pressed, 'border-color'), value(current, 'border-color'));
  assert.doesNotMatch(pressed, /inset/);
  assert.ok(value(pressed, 'text-shadow'), 'a bolder label that keeps its width');
  assert.notEqual(value(pressed, 'border-color'), 'var(--text)');
  assert.equal(css.match(/#general-open\[aria-pressed="true"\]/g).length, 1, 'one rule only');
});
