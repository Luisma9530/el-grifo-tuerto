// A character template of the account's Library (library.js, kind 'character').
//
// A template is a MODEL, not a linked character: it keeps the creation wizard's
// choices as they were when the hero was made (the wizard's "draft": class,
// background, species and its options, ability scores and how they were made,
// skills, spells, name, avatar, alignment, languages, backstory). Starting
// equipment, hit points and gold are not stored: they come out of those choices
// when the sheet is built (characterBuilder.buildCharacter), with the rules of
// the game being played. Using a template fills the wizard with a copy of the
// draft for the player to review and confirm; nothing a hero gains or loses in a
// campaign ever goes back to the template.
//
// Data stored: { v: CHARACTER_TEMPLATE_VERSION, draft }.
// Loading (draftFromTemplate) never trusts what comes back: a template saved by an
// older version is migrated step by step (MIGRATIONS), unknown fields are dropped,
// values with the wrong shape are reset, ids that no longer exist in the rules are
// cleared, and the wizard's own sanitizeDraft runs last, so the wizard just asks
// again for whatever is missing. A template from a newer version of the game is
// refused rather than half-read.
//
// The modes keep their rules: online, the guest's wizard sends the draft as always
// and the host validates it, rolls the dice (method 'roll') and builds the sheet
// without gold (newHero.js); solo, the draft keeps the values rolled when the
// template was made (the wizard lets the player roll again).

import { ABILITIES, AVATARS, LANGUAGES, CLASSES, BACKGROUNDS, SPECIES, FEATS } from '../data/srd';
import {
  emptyDraft, sanitizeDraft, getClass, getBackground, getSpecies
} from '../utils/characterBuilder';
import { cleanDraft } from '../online/newHero';

export const CHARACTER_TEMPLATE_VERSION = 1;
export const MAX_TEMPLATE_NAME = 80;

const ABILITY_IDS = ABILITIES.map(a => a.id);
const METHODS = ['standard', 'pointbuy', 'roll'];
const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const known = (list, id) => (list.some(item => item.id === id) ? id : null);

// Each entry turns the data of version n into version n + 1 (none yet: v1 is the first).
const MIGRATIONS = {};

/** What a template stores for a draft (a plain copy, without the rolled pool's history). */
export function templateDataFromDraft(draft) {
  const clean = draftFromRaw(draft);
  if (!clean) throw new Error('El personaje no se puede guardar como plantilla: le faltan datos.');
  return { v: CHARACTER_TEMPLATE_VERSION, draft: clean };
}

/** The light summary the Library list shows without reading the draft. */
export function characterTemplateSummary(draft) {
  const species = getSpecies(draft?.speciesId);
  const option = species?.options?.choices.find(c => c.id === draft?.speciesOption);
  return {
    heroName: typeof draft?.name === 'string' ? draft.name.trim().slice(0, 40) : '',
    avatar: AVATARS.includes(draft?.avatar) ? draft.avatar : '',
    className: getClass(draft?.classId)?.name || '',
    speciesName: option && (species.id === 'elf' || species.id === 'gnome') ? option.name : (species?.name || ''),
    backgroundName: getBackground(draft?.backgroundId)?.name || ''
  };
}

/** The default name of a new template: the hero's name. */
export function defaultTemplateName(draft) {
  const name = typeof draft?.name === 'string' ? draft.name.trim() : '';
  return (name || 'Personaje sin nombre').slice(0, MAX_TEMPLATE_NAME);
}

/**
 * The wizard's draft from a stored template.
 * @returns {{ ok: true, draft: object } | { ok: false, error: string }}
 */
export function draftFromTemplate(data) {
  if (!isPlainObject(data)) return { ok: false, error: 'Esta plantilla está dañada.' };
  let v = Number.isInteger(data.v) ? data.v : 1;
  if (v > CHARACTER_TEMPLATE_VERSION) {
    return { ok: false, error: 'Esta plantilla se guardó con una versión más nueva del juego. Recarga la página para usarla.' };
  }
  let current = data;
  while (v < CHARACTER_TEMPLATE_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) return { ok: false, error: 'Esta plantilla es de una versión que ya no se puede leer.' };
    current = step(current);
    v += 1;
  }
  const draft = draftFromRaw(current.draft);
  return draft ? { ok: true, draft } : { ok: false, error: 'Esta plantilla está dañada.' };
}

/**
 * A wizard draft from untrusted data: lenient (a wrong field is reset, not the
 * whole template lost), then the same checks as a draft from the network
 * (cleanDraft) and the wizard's own sanitizeDraft.
 */
function draftFromRaw(raw) {
  if (!isPlainObject(raw)) return null;
  const scoresIn = isPlainObject(raw.baseScores) ? raw.baseScores : {};
  const validScore = v => Number.isInteger(v) && v >= 3 && v <= 20;
  const bonusIn = isPlainObject(raw.bonus) ? raw.bonus : {};
  const ability = v => (ABILITY_IDS.includes(v) ? v : null);
  const method = METHODS.includes(raw.method) ? raw.method : 'standard';
  const pre = {
    ...raw,
    method,
    baseScores: Object.fromEntries(ABILITY_IDS.map(id => [id, validScore(scoresIn[id]) ? scoresIn[id] : null])),
    bonus: { mode: ['twoOne', 'allOne'].includes(bonusIn.mode) ? bonusIn.mode : 'twoOne', plus2: ability(bonusIn.plus2), plus1: ability(bonusIn.plus1) },
    classSkills: Array.isArray(raw.classSkills) ? raw.classSkills.filter(s => typeof s === 'string').slice(0, 8) : [],
    speciesSkills: Array.isArray(raw.speciesSkills) ? raw.speciesSkills.filter(s => typeof s === 'string').slice(0, 4) : [],
    languages: Array.isArray(raw.languages) ? [...new Set(raw.languages.filter(l => LANGUAGES.includes(l)))].slice(0, 4) : [],
    spells: isPlainObject(raw.spells) ? raw.spells : {}
  };
  const clean = cleanDraft(pre) || cleanDraft({ ...pre, spells: {} }) || cleanDraft({ ...pre, spells: {}, classSkills: [], speciesSkills: [] });
  if (!clean) return null;
  const rolledPool = method === 'roll' && Array.isArray(raw.rolledPool) && raw.rolledPool.length === 6 && raw.rolledPool.every(n => Number.isInteger(n) && n >= 3 && n <= 18)
    ? [...raw.rolledPool]
    : null;
  const draft = {
    ...emptyDraft(),
    ...clean,
    classId: known(CLASSES, clean.classId),
    backgroundId: known(BACKGROUNDS, clean.backgroundId),
    speciesId: known(SPECIES, clean.speciesId),
    extraFeatId: known(FEATS, clean.extraFeatId),
    rolledPool,
    // Rolled scores without their pool can't be checked: they are assigned again
    baseScores: method === 'roll' && !rolledPool ? Object.fromEntries(ABILITY_IDS.map(id => [id, null])) : clean.baseScores
  };
  return sanitizeDraft(draft);
}
