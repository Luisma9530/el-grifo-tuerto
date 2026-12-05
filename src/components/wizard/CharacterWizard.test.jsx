import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { emptyDraft, sanitizeDraft } from '../../utils/characterBuilder';

// The Library picker answers straight away with a template (fake: no account needed)
const picked = vi.hoisted(() => ({ draft: null }));
vi.mock('../library/WizardLibrary', () => ({
  TemplatePickerDialog: ({ onPick }) => (
    <button type="button" onClick={() => onPick(picked.draft, { id: 't1', name: 'Mi enano' })}>elegir plantilla</button>
  ),
  SaveTemplateBox: () => <p>caja de guardar plantilla</p>
}));

import CharacterWizard from './CharacterWizard';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no scrolling
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

let root = null;
let host = null;
async function render(element) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(element));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

const fighterDraft = () => sanitizeDraft({
  ...emptyDraft(),
  classId: 'fighter', backgroundId: 'soldier', speciesId: 'dwarf',
  baseScores: { fue: 15, des: 14, con: 13, int: 8, sab: 10, car: 12 },
  bonus: { mode: 'twoOne', plus2: 'fue', plus1: 'con' },
  classSkills: ['acrobatics', 'survival'],
  name: 'Durgan', languages: ['Enano', 'Élfico']
});
const button = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(text) || b.getAttribute('aria-label')?.includes(text));

describe('CharacterWizard with a template of the Library', () => {
  it('fills the wizard and opens the summary to review and confirm', async () => {
    picked.draft = fighterDraft();
    const onComplete = vi.fn();
    const el = await render(<CharacterWizard world={{ name: 'Valdris' }} onComplete={onComplete} onCancel={() => {}} />);
    await act(async () => button(el, 'Usar una plantilla de mi Biblioteca').click());
    await act(async () => button(el, 'elegir plantilla').click());
    expect(el.textContent).toContain('Plantilla «Mi enano» cargada');
    expect(el.textContent).toContain('caja de guardar plantilla');
    expect(onComplete).not.toHaveBeenCalled();
    await act(async () => button(el, 'Comenzar la aventura').click());
    expect(onComplete).toHaveBeenCalledTimes(1);
    const [character, draft] = onComplete.mock.calls[0];
    expect(character.name).toBe('Durgan');
    expect(draft.classId).toBe('fighter');
  });

  it('an unfinished template opens the step that is missing', async () => {
    picked.draft = sanitizeDraft({ ...fighterDraft(), languages: [] });
    const el = await render(<CharacterWizard world={{ name: 'Valdris' }} onComplete={() => {}} onCancel={() => {}} />);
    await act(async () => button(el, 'Usar una plantilla de mi Biblioteca').click());
    await act(async () => button(el, 'elegir plantilla').click());
    expect(el.textContent).toContain('Falta algo por elegir');
    expect(el.querySelector('[aria-current="step"]').textContent).toContain('Identidad');
  });
});
