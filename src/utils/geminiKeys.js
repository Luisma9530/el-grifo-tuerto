// The player's Gemini keys stored in this browser (no other dependencies, so
// the landing page and the online layer can read them cheaply).
//
// Storage: `tavern_gemini_keys` = [{ id, label, key }] (the first one is the
// main key). Old saves may only have `tavern_gemini_key` (one key as plain
// text): it is still read when there is no list, and the first save of the list
// removes it, so nothing writes it any more.
// The keys never leave this browser except to Google (see security.js for the
// rooms and cloudSaves.js for the cloud). On a shared computer the player can
// wipe them (clearStoredGeminiKeys), also on signing out of the account.
// Every change fires GEMINI_KEYS_EVENT on window so open screens refresh.
import { requestGemini } from './geminiClient';

export const GEMINI_KEYS_STORAGE = 'tavern_gemini_keys';
export const LEGACY_GEMINI_KEY_STORAGE = 'tavern_gemini_key';
export const GEMINI_KEYS_EVENT = 'tavern-gemini-keys-changed';

function announce(keys) {
  try {
    globalThis.window?.dispatchEvent(new CustomEvent(GEMINI_KEYS_EVENT, { detail: { count: keys.length } }));
  } catch { /* no window (tests, workers) */ }
}

// Storage and Key Pooling helpers for BYOK (Bring Your Own Key) Multi-Player setup
export function getStoredGeminiKeys() {
  try {
    const raw = localStorage.getItem(GEMINI_KEYS_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .map(item => (typeof item === 'string' ? { id: item, label: 'Clave', key: item } : item))
          .filter(item => item && item.key && item.key.trim().length > 10);
      }
    }
    const single = localStorage.getItem(LEGACY_GEMINI_KEY_STORAGE);
    if (single && single.trim().length > 10) {
      return [{ id: 'default', label: 'Mi Clave Principal', key: single.trim() }];
    }
  } catch (e) {
    console.error('Error al recuperar claves de Gemini:', e);
  }
  return [];
}

export function saveStoredGeminiKeys(keyList) {
  const list = Array.isArray(keyList) ? keyList : [];
  try {
    localStorage.setItem(GEMINI_KEYS_STORAGE, JSON.stringify(list));
    // The list holds everything now: the old single copy is not needed
    localStorage.removeItem(LEGACY_GEMINI_KEY_STORAGE);
  } catch (e) {
    console.error('Error al guardar claves de Gemini:', e);
  }
  announce(list);
}

/** Make `key` the main (first) key, keeping the others. Returns the new list. */
export function setMainGeminiKey(key) {
  const clean = String(key || '').trim();
  const current = getStoredGeminiKeys();
  if (clean.length <= 10) return current;
  const existing = current.find(item => item.key.trim() === clean);
  const main = existing || { id: `key_${Date.now().toString(36)}`, label: 'Mi Clave Principal', key: clean };
  const list = [main, ...current.filter(item => item !== existing)];
  saveStoredGeminiKeys(list);
  return list;
}

/** Remove every Gemini key from this browser (shared computers). Returns how many there were. */
export function clearStoredGeminiKeys() {
  const count = getStoredGeminiKeys().length;
  try {
    localStorage.removeItem(GEMINI_KEYS_STORAGE);
    localStorage.removeItem(LEGACY_GEMINI_KEY_STORAGE);
  } catch (e) {
    console.error('Error al borrar claves de Gemini:', e);
  }
  announce([]);
  return count;
}

// Live connection test against Google Gemini API
export async function testGeminiKey(key) {
  const result = await requestGemini(key.trim(), {
    prompt: 'Di en una sola frase breve y con acento de tabernero: "¡Por las barbas de mi abuelo, conexión verificada en la taberna!"'
  });
  if (result.ok) return { success: true, reply: result.text.trim() || '¡Conexión verificada con éxito!' };

  // An overloaded service says nothing about the key: don't reject a good key for that
  if (result.reason === 'overloaded' || result.reason === 'network' || result.reason === 'timeout') {
    return {
      success: false,
      error: 'Google Gemini está saturado o no responde en este momento. La clave puede ser correcta: espera un minuto y vuelve a intentarlo.'
    };
  }
  return { success: false, error: result.error };
}
