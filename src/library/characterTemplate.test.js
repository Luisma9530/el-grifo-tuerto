import { describe, it, expect } from 'vitest';
import {
  templateDataFromDraft, draftFromTemplate, characterTemplateSummary, defaultTemplateName, CHARACTER_TEMPLATE_VERSION
} from './characterTemplate';
import { randomDraft, emptyDraft, sanitizeDraft, isDraftComplete, buildCharacter, stepIssues } from '../utils/characterBuilder';
import { buildPlayerHero } from '../online/newHero';

function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// What comes back from the database is plain JSON
const stored = data => JSON.parse(JSON.stringify(data));
const fighterDraft = () => sanitizeDraft({
  ...emptyDraft(),
  classId: 'fighter', backgroundId: 'soldier', speciesId: 'dwarf',
  baseScores: { fue: 15, des: 14, con: 13, int: 8, sab: 10, car: 12 },
  bonus: { mode: 'twoOne', plus2: 'fue', plus1: 'con' },
  classSkills: ['acrobatics', 'survival'],
  name: 'Durgan', languages: ['Enano', 'Élfico'],
  backstory: 'Veterano de la guardia.'
});

describe('character templates: save and load', () => {
  it('keeps every choice of the wizard, for any legal hero', () => {
    const rng = seeded(11);
    for (let i = 0; i < 30; i++) {
      const draft = randomDraft(rng);
      const data = stored(templateDataFromDraft(draft));
      expect(data.v).toBe(CHARACTER_TEMPLATE_VERSION);
      const read = draftFromTemplate(data);
      expect(read.ok, read.error).toBe(true);
      expect(read.draft).toEqual(sanitizeDraft(draft));
      expect(isDraftComplete(read.draft)).toBe(true);
    }
  });

  it('builds the same sheet as the hero it came from (solo)', () => {
    const draft = fighterDraft();
    const read = draftFromTemplate(stored(templateDataFromDraft(draft)));
    expect(buildCharacter(read.draft, { id: 'x' })).toEqual(buildCharacter(draft, { id: 'x' }));
  });

  it('keeps the values rolled when it was made, and their assignment', () => {
    const draft = sanitizeDraft({ ...fighterDraft(), method: 'roll', rolledPool: [16, 15, 13, 12, 10, 9], baseScores: { fue: 16, des: 15, con: 13, int: 9, sab: 10, car: 12 } });
    const read = draftFromTemplate(stored(templateDataFromDraft(draft)));
    expect(read.draft.rolledPool).toEqual([16, 15, 13, 12, 10, 9]);
    expect(read.draft.baseScores.fue).toBe(16);
    expect(isDraftComplete(read.draft)).toBe(true);
  });

  it('online, the host still rolls the dice and the hero brings no gold', () => {
    const draft = sanitizeDraft({ ...fighterDraft(), method: 'roll', rolledPool: [18, 18, 18, 18, 18, 18], baseScores: { fue: 18, des: 18, con: 18, int: 18, sab: 18, car: 18 } });
    const read = draftFromTemplate(stored(templateDataFromDraft(draft)));
    const res = buildPlayerHero(stored(read.draft), { level: 2, rollD6: () => 2 });
    expect(res.ok, res.error).toBe(true);
    expect(res.rolled).toEqual([6, 6, 6, 6, 6, 6]);
    expect(res.character.gold).toBe(0);
    expect(res.character.level).toBe(2);
  });

  it('a template is a copy: changing what was loaded never touches the stored data', () => {
    const data = stored(templateDataFromDraft(fighterDraft()));
    const before = JSON.stringify(data);
    const read = draftFromTemplate(data);
    read.draft.name = 'Otro';
    read.draft.baseScores.fue = 8;
    read.draft.languages.push('Dracónico');
    expect(JSON.stringify(data)).toBe(before);
  });

  it('an unfinished draft loads with what it has', () => {
    const data = templateDataFromDraft({ ...emptyDraft(), classId: 'wizard', name: 'Medio' });
    const read = draftFromTemplate(stored(data));
    expect(read.ok).toBe(true);
    expect(read.draft.classId).toBe('wizard');
    expect(isDraftComplete(read.draft)).toBe(false);
  });
});

describe('character templates: old or damaged data', () => {
  it('resets what no longer fits instead of losing the template', () => {
    const data = stored(templateDataFromDraft(fighterDraft()));
    data.draft.classId = 'gunslinger'; // a class that no longer exists
    data.draft.languages = ['Enano', 'Klingon'];
    data.draft.baseScores.fue = 99;
    data.draft.avatar = '<script>';
    data.draft.unknownField = 'x';
    const read = draftFromTemplate(data);
    expect(read.ok).toBe(true);
    expect(read.draft.classId).toBeNull();
    expect(read.draft.languages).toEqual(['Enano']);
    expect(read.draft.baseScores.fue).toBeNull();
    expect(read.draft.unknownField).toBeUndefined();
    expect(read.draft.name).toBe('Durgan');
    // The wizard asks again for what is missing
    const issues = stepIssues(read.draft);
    expect(issues.class.length).toBeGreaterThan(0);
    expect(issues.identity.length).toBeGreaterThan(0);
  });

  it('rolled scores without their pool have to be assigned again', () => {
    const data = stored(templateDataFromDraft(fighterDraft()));
    data.draft.method = 'roll';
    data.draft.rolledPool = [18, 18, 18];
    const read = draftFromTemplate(data);
    expect(read.draft.rolledPool).toBeNull();
    expect(Object.values(read.draft.baseScores).every(v => v == null)).toBe(true);
  });

  it('reads a template without a version as version 1', () => {
    const { draft } = stored(templateDataFromDraft(fighterDraft()));
    expect(draftFromTemplate({ draft }).ok).toBe(true);
  });

  it('refuses a template from a newer version and damaged data', () => {
    const data = stored(templateDataFromDraft(fighterDraft()));
    expect(draftFromTemplate({ ...data, v: CHARACTER_TEMPLATE_VERSION + 1 }).ok).toBe(false);
    expect(draftFromTemplate(null).ok).toBe(false);
    expect(draftFromTemplate({ v: 1, draft: 'hola' }).ok).toBe(false);
    expect(draftFromTemplate([]).ok).toBe(false);
  });

  it('cuts long texts', () => {
    const data = stored(templateDataFromDraft(fighterDraft()));
    data.draft.backstory = 'a'.repeat(5000);
    data.draft.name = 'b'.repeat(200);
    const read = draftFromTemplate(data);
    expect(read.draft.backstory.length).toBeLessThanOrEqual(1200);
    expect(read.draft.name.length).toBe(40);
  });
});

describe('character templates: summary and name', () => {
  it('summarises the hero for the list', () => {
    expect(characterTemplateSummary(fighterDraft())).toMatchObject({ heroName: 'Durgan', className: expect.any(String), speciesName: expect.any(String), backgroundName: expect.any(String) });
    expect(characterTemplateSummary(null)).toEqual({ heroName: '', avatar: '', className: '', speciesName: '', backgroundName: '' });
  });

  it('is named after the hero by default', () => {
    expect(defaultTemplateName(fighterDraft())).toBe('Durgan');
    expect(defaultTemplateName({ name: '  ' })).toBe('Personaje sin nombre');
  });
});
