import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';

const lib = vi.hoisted(() => ({ current: null }));
vi.mock('../../library/useLibrary', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, useLibrary: () => lib.current };
});

import { TemplatePickerDialog, SaveTemplateBox } from './WizardLibrary';
import LibraryModal from './LibraryModal';
import { NO_ACCOUNT_MESSAGE, NO_CLOUD_MESSAGE, libraryBlocker } from '../../library/useLibrary';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root = null;
let host = null;
function render(element) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(element));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

const ROW = { id: 'a', kind: 'character', name: 'Durgan', summary: { heroName: 'Durgan', className: 'Guerrero', avatar: '🪓' }, updated_at: '2026-12-01T10:00:00Z' };
function fakeLibrary(extra = {}) {
  return {
    account: { status: 'signed-in' }, signedIn: true, blocker: null, rows: [ROW], loading: false, error: null, busyId: null,
    refresh: vi.fn(), save: vi.fn(async () => ({ ...ROW, id: 'n' })), rename: vi.fn(async () => ROW), duplicate: vi.fn(), remove: vi.fn(),
    load: vi.fn(async () => ({ ok: true, value: { name: 'Durgan' } })), clearError: vi.fn(),
    ...extra
  };
}
const button = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(text) || b.getAttribute('aria-label')?.includes(text));

beforeEach(() => { lib.current = fakeLibrary(); });

describe('libraryBlocker', () => {
  it('needs an account, and Supabase on the site', () => {
    expect(libraryBlocker('signed-out')).toBe(NO_ACCOUNT_MESSAGE);
    expect(libraryBlocker('unavailable')).toBe(NO_CLOUD_MESSAGE);
    expect(libraryBlocker('signed-in')).toBeNull();
    expect(libraryBlocker('off')).toBeNull();
  });
});

describe('TemplatePickerDialog', () => {
  it('gives the chosen template to the wizard', async () => {
    const onPick = vi.fn();
    const el = render(<TemplatePickerDialog onPick={onPick} onClose={() => {}} />);
    expect(el.textContent).toContain('Durgan');
    expect(el.textContent).toContain('Guerrero');
    // Only "Usar" here: managing them is in the Library screen
    expect(button(el, 'Renombrar')).toBeUndefined();
    await act(async () => button(el, 'Usar').click());
    expect(lib.current.load).toHaveBeenCalledWith(ROW);
    expect(onPick).toHaveBeenCalledWith({ name: 'Durgan' }, ROW);
  });

  it('explains that an account is needed', () => {
    lib.current = fakeLibrary({ signedIn: false, blocker: NO_ACCOUNT_MESSAGE, account: { status: 'signed-out' }, rows: [] });
    const el = render(<TemplatePickerDialog onPick={() => {}} onClose={() => {}} />);
    expect(el.textContent).toContain('inicia sesión');
    expect(button(el, 'Usar')).toBeUndefined();
  });
});

describe('SaveTemplateBox', () => {
  it('saves the draft once', async () => {
    const draft = { name: 'Durgan' };
    const el = render(<SaveTemplateBox draft={draft} />);
    await act(async () => button(el, 'Guardar como plantilla en mi Biblioteca').click());
    expect(lib.current.save).toHaveBeenCalledWith(draft);
    expect(el.textContent).toContain('Guardada en tu Biblioteca como «Durgan»');
    expect(button(el, 'Guardar como plantilla')).toBeUndefined();
  });

  it('without an account, explains instead of offering the button', () => {
    lib.current = fakeLibrary({ signedIn: false, blocker: NO_ACCOUNT_MESSAGE });
    const el = render(<SaveTemplateBox draft={{}} />);
    expect(el.textContent).toContain(NO_ACCOUNT_MESSAGE);
    expect(button(el, 'Guardar como plantilla')).toBeUndefined();
  });
});

describe('LibraryModal', () => {
  it('renames, duplicates and deletes', async () => {
    const el = render(<LibraryModal isOpen onClose={() => {}} />);
    expect(el.textContent).toContain('1/50');
    act(() => button(el, 'Duplicar').click());
    expect(lib.current.duplicate).toHaveBeenCalledWith(ROW);

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    act(() => button(el, 'Borrar').click());
    expect(lib.current.remove).toHaveBeenCalledWith(ROW);
    confirm.mockRestore();

    act(() => button(el, 'Renombrar').click());
    const input = el.querySelector('input[aria-label="Nuevo nombre"]');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    act(() => {
      setValue.call(input, 'Durgan el Tuerto');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => input.form.requestSubmit());
    expect(lib.current.rename).toHaveBeenCalledWith(ROW, 'Durgan el Tuerto');
  });

  it('does not delete without confirming', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const el = render(<LibraryModal isOpen onClose={() => {}} />);
    act(() => button(el, 'Borrar').click());
    expect(lib.current.remove).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});
