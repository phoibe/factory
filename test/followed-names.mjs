// Whether a text names a project the factory follows, from the keys of test/fixtures/project-keys.json alone (hunt
// #813): for the tests that check one text (a help, a section), instead of writing the name they look for.
import { readFileSync } from 'node:fs';
import { namedProjects } from '../tools/project-names.mjs';

const { keys, words = [] } = JSON.parse(readFileSync(new URL('fixtures/project-keys.json', import.meta.url), 'utf8'));
export const namesFollowed = (text, owner = 'phoibe') => namedProjects(text, owner, new Set(keys), new Set(words)).length > 0;
