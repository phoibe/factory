// A small GitHub for the cards the factory opens by itself (issue #964): the factory's, written by its robot, and each
// project's, written with the owner's key. `messages`: what mentioned the owner, card or message on it.
import { markGitHubDown } from '../scripts/lib/ratelimit.mjs';

export function repoCards(login, { refuse = null } = {}) {
  const issues = [];
  const comments = {};
  const messages = [];
  const r = { issues, messages, refuse, down: false, open: () => issues.filter((i) => i.state === 'open') };
  const call = (what) => {
    if (r.refuse) throw new Error(`${what} -> ${r.refuse}`);
    if (r.down) throw markGitHubDown(new Error(`${what} -> 502`));
  };
  const heard = (n, body) => { if (body.includes('@')) messages.push({ n, message: body }); };
  r.gh = {
    listOpenIssues: async () => { call('GET /issues'); return r.open(); },
    listComments: async (n) => comments[n] || [],
    createIssue: async (title, body, labels = []) => {
      call('POST /issues');
      const i = { number: issues.length + 1, title, body, labels, state: 'open', user: { login } };
      issues.push(i);
      heard(i.number, `${title}\n${body}`);
      return i;
    },
    comment: async (n, body) => { call('POST /comments'); (comments[n] ||= []).push({ body, user: { login } }); heard(n, body); },
    closeIssue: async (n) => { call('PATCH /issues'); issues.find((i) => i.number === n).state = 'closed'; },
  };
  return r;
}

export function hub(owner) {
  const projects = {};
  const project = (name) => (projects[name] ||= repoCards(owner));
  const factory = repoCards('github-actions[bot]');
  return { factory, project, cards: { own: factory.gh, forProject: (name) => project(name).gh } };
}
