// The one Supabase client of the page, shared by the online rooms (Realtime,
// see transport.js) and the optional account with cloud saves (src/cloud/).
//
// - It needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (public, see
//   .env.example). Without them there are no rooms and no account; the game
//   works the same with its saves in this browser.
// - The library is loaded only when it is needed (a room, the account window,
//   or a session already open in this browser), never for the landing page.
// - The session (if the player signed in) is kept by the library in
//   localStorage under `sb-<project>-auth-token`; `detectSessionInUrl` reads the
//   tokens a magic link or Google leave in the URL (#access_token=…) and clears them.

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
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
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

/** Did the page open from a sign-in link (magic link, Google) or its error? */
export function isAuthRedirect(hash = '', search = '') {
  return /(^|[#&])(access_token|error_description)=/.test(hash || '') || /[?&]error_description=/.test(search || '');
}
