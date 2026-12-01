import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { CloudAccountBox, CloudCampaignList, CloudConflictDialog } from './CloudSaves';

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

describe('CloudAccountBox', () => {
  it('offers Google, a magic link and a password when signed out', () => {
    const el = render(<CloudAccountBox account={{ status: 'signed-out', user: null, error: null, notice: null }} />);
    expect(el.textContent).toContain('Entrar con Google');
    expect(el.textContent).toContain('Enviarme un enlace');
    act(() => [...el.querySelectorAll('button')].find(b => b.textContent.includes('Email y contraseña')).click());
    expect(el.querySelector('input[type="password"]')).not.toBeNull();
    expect(el.textContent).toContain('Crear cuenta');
  });

  it('shows who is signed in and the errors', () => {
    const el = render(<CloudAccountBox account={{ status: 'signed-in', user: { email: 'a@b.es' }, error: 'Algo falló', notice: null }} />);
    expect(el.textContent).toContain('a@b.es');
    expect(el.textContent).toContain('Cerrar sesión');
    expect(el.textContent).toContain('Algo falló');
  });
});

describe('CloudCampaignList', () => {
  it('lists the cloud campaigns with their state and lets play one', () => {
    const playCloud = vi.fn();
    const row = { id: 'a', title: 'La Cripta', updated_at: '2026-11-30T10:00:00Z', summary: { heroName: 'Aria', members: 2, worldName: 'Valdris' } };
    const el = render(<CloudCampaignList cloud={{
      rows: [row, { ...row, id: 'b', title: 'Otra' }], loading: false, listError: null,
      states: { a: 'conflict' }, busyId: null, refresh: vi.fn(), playCloud, deleteCloud: vi.fn()
    }} />);
    expect(el.textContent).toContain('La Cripta');
    expect(el.textContent).toContain('+1 en el grupo');
    expect(el.textContent).toContain('Copias distintas');
    expect(el.textContent).toContain('Solo en la nube');
    act(() => [...el.querySelectorAll('button')].find(b => b.textContent.includes('Jugar')).click());
    expect(playCloud).toHaveBeenCalledWith(row);
  });
});

describe('CloudConflictDialog', () => {
  it('shows the date of each copy, marks the newer and lets choose', () => {
    const onChoose = vi.fn();
    const el = render(<CloudConflictDialog
      conflict={{ local: { title: 'La Cripta', updatedAt: '2026-11-01T10:00:00Z' }, cloud: { updated_at: '2026-11-20T10:00:00Z' }, intent: 'play' }}
      onChoose={onChoose}
      onCancel={vi.fn()}
    />);
    expect(el.textContent).toContain('La de este dispositivo');
    expect(el.textContent).toContain('La de la nube');
    expect(el.textContent.match(/Guardada:/g)).toHaveLength(2);
    const cloudButton = [...el.querySelectorAll('button')].find(b => b.textContent.includes('La de la nube'));
    expect(cloudButton.textContent).toContain('Más reciente');
    act(() => cloudButton.click());
    expect(onChoose).toHaveBeenCalledWith('cloud');
  });

  it('renders nothing without a conflict', () => {
    const el = render(<CloudConflictDialog conflict={null} onChoose={vi.fn()} onCancel={vi.fn()} />);
    expect(el.innerHTML).toBe('');
  });
});
