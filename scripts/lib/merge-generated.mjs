// What the factory installs and regenerates in a project: never the owner's or the agent's work.
export const isGenerated = (path) => path.startsWith('.factory/') && !path.startsWith('.factory/journal/')
  || path.startsWith('.claude/skills/') || path === '.claude/settings.json' || path === '.claude/settings.local.json';
