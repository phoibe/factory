// The « Avancé » block of the settings (issue #342): folded by default, with one short line saying what is inside.
export const ADVANCED_KEY = 'factory.advanced';

const MACHINE_NAMES = { 'dev-server': 'Serveur de dev', github: 'Machines GitHub' };

// The machine this project's jobs really run on: public projects always on GitHub, « default » follows the general one.
export function effectiveMachine({ isPrivate, project, general }) {
  if (!isPrivate) return 'github';
  return !project || project === 'default' ? general : project;
}

// « Nuit des suites de branche » (issue #740), hours of Paris: the same reading as `readNight` of
// scripts/lib/runners.mjs (not shipped with the panel), held equal by test/panel-settings.test.mjs.
export const DEFAULT_NIGHT = Object.freeze({ from: 22, to: 7 });
export const isHour = (h) => Number.isInteger(h) && h >= 0 && h <= 23;
export function readNight(raw) {
  if (raw && typeof raw === 'object' && isHour(raw.from) && isHour(raw.to) && raw.from !== raw.to) return { from: raw.from, to: raw.to };
  return { ...DEFAULT_NIGHT };
}

export function advancedSummary({ machine, checksOn, checksTotal, packsOn }) {
  const checks = `${checksOn} contrôle${checksOn > 1 ? 's' : ''} sur ${checksTotal}`;
  const packs = packsOn === 0 ? 'aucun savoir-faire activé' : `${packsOn} savoir-faire activé${packsOn > 1 ? 's' : ''}`;
  return [MACHINE_NAMES[machine] || MACHINE_NAMES['dev-server'], checks, packs].join(' · ');
}
