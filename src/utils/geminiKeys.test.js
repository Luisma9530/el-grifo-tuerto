import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getStoredGeminiKeys, saveStoredGeminiKeys, setMainGeminiKey, clearStoredGeminiKeys,
  GEMINI_KEYS_STORAGE, LEGACY_GEMINI_KEY_STORAGE, GEMINI_KEYS_EVENT
} from './geminiKeys';

const KEY_A = 'AIzaSyA-primera-clave-larga';
const KEY_B = 'AIzaSyB-segunda-clave-larga';

describe('Gemini keys in this browser', () => {
  beforeEach(() => localStorage.clear());

  it('still reads an old save that only has the single key', () => {
    localStorage.setItem(LEGACY_GEMINI_KEY_STORAGE, KEY_A);
    expect(getStoredGeminiKeys()).toEqual([{ id: 'default', label: 'Mi Clave Principal', key: KEY_A }]);
  });

  it('saves only the list and drops the old single copy', () => {
    localStorage.setItem(LEGACY_GEMINI_KEY_STORAGE, KEY_A);
    saveStoredGeminiKeys([{ id: 'b', label: 'B', key: KEY_B }]);
    expect(localStorage.getItem(LEGACY_GEMINI_KEY_STORAGE)).toBeNull();
    expect(JSON.parse(localStorage.getItem(GEMINI_KEYS_STORAGE))).toEqual([{ id: 'b', label: 'B', key: KEY_B }]);
    expect(getStoredGeminiKeys().map(k => k.key)).toEqual([KEY_B]);
  });

  it('an emptied list does not bring back the old key', () => {
    localStorage.setItem(LEGACY_GEMINI_KEY_STORAGE, KEY_A);
    saveStoredGeminiKeys([]);
    expect(getStoredGeminiKeys()).toEqual([]);
  });

  it('makes a key the main one without losing the others', () => {
    saveStoredGeminiKeys([{ id: 'a', label: 'A', key: KEY_A }, { id: 'b', label: 'B', key: KEY_B }]);
    expect(setMainGeminiKey(` ${KEY_B} `).map(k => k.id)).toEqual(['b', 'a']);
    const added = setMainGeminiKey('AIzaSyC-tercera-clave-larga');
    expect(added.map(k => k.key)).toEqual(['AIzaSyC-tercera-clave-larga', KEY_B, KEY_A]);
    expect(setMainGeminiKey('corta')).toHaveLength(3);
  });

  it('wipes every key (new list and old copy) and tells the open screens', () => {
    const heard = vi.fn();
    window.addEventListener(GEMINI_KEYS_EVENT, heard);
    saveStoredGeminiKeys([{ id: 'a', label: 'A', key: KEY_A }]);
    localStorage.setItem(LEGACY_GEMINI_KEY_STORAGE, KEY_B);
    expect(clearStoredGeminiKeys()).toBe(1);
    expect(localStorage.getItem(GEMINI_KEYS_STORAGE)).toBeNull();
    expect(localStorage.getItem(LEGACY_GEMINI_KEY_STORAGE)).toBeNull();
    expect(getStoredGeminiKeys()).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(2);
    window.removeEventListener(GEMINI_KEYS_EVENT, heard);
  });
});
