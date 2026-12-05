import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, afterEach, vi } from 'vitest';
import WorldMapPanel from './WorldMapPanel';
import { addZoneToWorld } from '../../utils/customZones';
import { PRESET_WORLDS } from '../../data/gameData';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root = null;
let host = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
const byText = text => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text));
const render = props => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<WorldMapPanel onTravelToNode={() => {}} onOpenShop={() => {}} {...props} />));
};

describe('WorldMapPanel: own zones in a game with Duncan', () => {
  const world = addZoneToWorld(JSON.parse(JSON.stringify(PRESET_WORLDS[0])), { name: 'Cripta', connections: [{ type: 'place', name: PRESET_WORLDS[0].mapNodes[1].name }] }, { libraryId: 'z' }).world;

  it('lists them and takes one out after confirming', () => {
    const onRemoveZone = vi.fn(() => ({ ok: true, text: '«Cripta» ya no está en el mapa.' }));
    render({ world, onRemoveZone, onAddZone: () => ({ ok: true }) });
    expect(byText('Añadir una zona de mi Biblioteca')).toBeTruthy();
    act(() => host.querySelector('button[aria-label="Quitar Cripta del mundo"]').click());
    act(() => byText('Sí, quitarla').click());
    expect(onRemoveZone).toHaveBeenCalledWith(world.mapNodes.find(n => n.name === 'Cripta').id);
    expect(host.textContent).toContain('ya no está en el mapa');
  });

  it('nothing to take out during a fight (or without zones of the player)', () => {
    render({ world, onRemoveZone: null });
    expect(host.querySelector('button[aria-label="Quitar Cripta del mundo"]')).toBeNull();
  });
});
