import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, afterEach, vi } from 'vitest';

vi.mock('../../library/useLibrary', async (importOriginal) => {
  const real = await importOriginal();
  const lib = { rows: [], loading: false, error: null, busyId: null, blocker: null, signedIn: true, account: { status: 'signed-in' }, refresh: () => {}, load: async () => null, clearError: () => {} };
  return { ...real, useLibrary: () => lib };
});

import DmPrepModal from './DmPrepModal';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root = null;
let host = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
const byText = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent.includes(text));

describe('DmPrepModal: zones of the world', () => {
  it('the DM takes a zone out after confirming, and sees why when it can\'t', () => {
    const zone = { id: 'zone_1', name: 'Cripta', desc: '', zone: { terrain: 'dungeon', hazards: [], libraryId: 'z', boardId: null, pending: [] } };
    const removeZone = vi.fn()
      .mockReturnValueOnce({ ok: false, error: 'Alguien del grupo está en «Cripta»' })
      .mockReturnValueOnce({ ok: true, text: '«Cripta» ya no está en el mapa.' });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(<DmPrepModal prepared={[]} events={[]} heroes={[]} tools={{}} canLaunch={false} onClose={() => {}} zones={[zone]} boards={[]} libraryTools={{ removeZone }} />));
    act(() => byText(host, 'Biblioteca').click());
    act(() => host.querySelector('button[aria-label="Quitar Cripta del mundo"]').click());
    act(() => byText(host, 'Sí, quitarla').click());
    expect(removeZone).toHaveBeenCalledWith('zone_1');
    expect(host.textContent).toContain('Alguien del grupo');
    act(() => host.querySelector('button[aria-label="Quitar Cripta del mundo"]').click());
    act(() => byText(host, 'Sí, quitarla').click());
    expect(host.textContent).toContain('ya no está en el mapa');
  });
});
