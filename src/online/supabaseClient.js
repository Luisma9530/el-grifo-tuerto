// The one Supabase client of the page, shared by the online rooms (Realtime,
// see transport.js) and the optional account with cloud saves (src/cloud/).
//
// - It needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (public, see
//   .env.example). Without them there are no rooms and no account; the game
//   works the same with its saves in this browser.
// - The library is loaded only when it is needed (a room, the account window,
//   or a session already open in this browser), never for the landing page.
// - The session (if the player signed in) is kept by the library in
//   localStorage under `sb-<project>-auth-token`.
// - Sign-in uses the PKCE flow: before going to the magic link or Google, the
//   library keeps a secret (`sb-<project>-…code-verifier`) in this browser; the
//   link comes back with a one-use `?code=…` that only works together with that
//   secret, so no session token ever travels in the URL. `detectSessionInUrl`
//   swaps the code for the session and removes it from the address. A link
//   opened in another browser has no secret there and does not sign in.

export function supabaseSettings(env = import.meta.env) {
  const url = env?.VITE_SUPABASE_URL;
  const anonKey = env?.VITE_SUPABASE_ANON_KEY;
  return url && anonKey ? { url, anonKey } : null;
}

let clientPromise = null;

/** The shared client (created the first time). Rejects when Supabase is not configured. */
export function getSupabaseClient(env = import.meta.env) {
  if (clientPromise) return clientPromise;
  const settings = supabaseSettings(env);
  if (!settings) return Promise.reject(new Error('Supabase no está configurado en este sitio.'));
  clientPromise = import('@supabase/supabase-js').then(({ createClient }) => createClient(settings.url, settings.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    // Client-side cap, well under the free plan's limits
    realtime: { params: { eventsPerSecond: 8 } }
  }));
  clientPromise.catch(() => { clientPromise = null; });
  return clientPromise;
}

/** Is there a Supabase session saved in this browser? (read without loading the library) */
export function hasStoredSession(storage = globalThis.localStorage) {
  try {
    for (let i = 0; i < (storage?.length || 0); i++) {
      const key = storage.key(i);
      if (/^sb-.+-auth-token$/.test(key || '') && storage.getItem(key)) return true;
    }
  } catch { /* storage blocked */ }
  return false;
}

/** Is a PKCE sign-in waiting in this browser (the secret kept before leaving for the link)? */
export function hasPendingSignIn(storage = globalThis.localStorage) {
  try {
    for (let i = 0; i < (storage?.length || 0); i++) {
      const key = storage.key(i);
      // `…-code-verifier` and `…-flow-<id>-code-verifier`, not the index `…-flows-code-verifier`
      if (/^sb-.+-code-verifier$/.test(key || '') && !/-flows-code-verifier$/.test(key) && storage.getItem(key)) return true;
    }
  } catch { /* storage blocked */ }
  return false;
}

/** Has the address a sign-in code (PKCE: `?code=…`)? */
export const hasAuthCode = (search = '') => /[?&]code=[^&]/.test(search || '');

/**
 * Did the page open from a sign-in link (magic link, Google) or its error?
 * PKCE links bring `?code=…` (the game uses no other `code` parameter); old
 * (implicit) links and errors bring `#access_token=…` / `error_description=…`.
 */
export function isAuthRedirect(hash = '', search = '') {
  return /(^|[#&])(access_token|error_description)=/.test(hash || '') || /[?&]error_description=/.test(search || '')
    || hasAuthCode(search);
}

/**
 * Why a sign-in link left no session (null if it did, or if there was no link).
 * `pending`: this browser had started a PKCE sign-in before opening the page.
 */
export function failedLinkMessage({ hash = '', search = '', signedIn = false, pending = false } = {}) {
  if (signedIn) return null;
  if (hasAuthCode(search)) {
    return pending
      ? 'El enlace de inicio de sesión ha caducado o ya se usó. Pide otro.'
      : 'Abre el enlace en el mismo navegador donde lo pediste. Si era para confirmar tu cuenta, ya está confirmada: entra con tu email y contraseña.';
  }
  if (/(^|[#&])access_token=/.test(hash || '')) return 'Ese enlace ya no sirve (es de antes de un cambio en el inicio de sesión). Pide uno nuevo.';
  return null;
}

/** The address without the sign-in leftovers (`code`, `sb_flow_id`, and a token or error in the hash). */
export function cleanAuthUrl(pathname = '/', search = '', hash = '') {
  const params = new URLSearchParams(search || '');
  params.delete('code');
  params.delete('sb_flow_id');
  ['error', 'error_code', 'error_description'].forEach(k => params.delete(k));
  const query = params.toString();
  const keepHash = hash && !/(^|[#&])(access_token|refresh_token|error|error_description)=/.test(hash);
  return `${pathname}${query ? `?${query}` : ''}${keepHash ? hash : ''}`;
}
