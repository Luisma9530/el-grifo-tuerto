import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect } from 'vitest';
import { useLockPageScroll } from './useLockPageScroll';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Layer({ active }) {
  useLockPageScroll(active);
  return null;
}

describe('useLockPageScroll', () => {
  it('locks the page while the layer is open and gives back the previous styles', () => {
    document.body.style.overflow = 'auto';
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<Layer active />));
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');
    act(() => root.render(<Layer active={false} />));
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.body.style.overflow).toBe('auto');
    act(() => root.render(<Layer active />));
    act(() => root.unmount());
    expect(document.body.style.overflow).toBe('auto');
    container.remove();
    document.body.style.overflow = '';
  });
});
