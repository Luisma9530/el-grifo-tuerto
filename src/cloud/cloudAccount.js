// The optional account (Supabase Auth): email with a magic link or a password,
// or Google. Without signing in nothing changes: campaigns are saved in this
// browser as always. Signed in, campaigns can also be kept in the cloud
// (cloudSaves.js) and loaded on another device.
//
// A small store outside React (state + subscribers) so the landing page, the
// campaigns window and the game's auto-upload see the same session. The
// Supabase library is loaded only when the account is started: on opening the
// campaigns window, or when the page comes back from a sign-in link, or when
// this browser already has a session (see supabaseClient.js).
//
// State: { status: 'off' | 'loading' | 'signed-out' | 'signed-in' | 'unavailable',
//          user: { id, email } | null, error: string | null, notice: string | null }

import { useSyncExternalStore } from 'react';
import { getSupabaseClient, supabaseSettings } from '../online/supabaseClient';
import { clearCloudLinks } from './cloudSaves';

let state = { status: supabaseSettings() ? 'off' : 'unavailable', user: null, error: null, notice: null };
const listeners = new Set();
let starting = null;

function setState(patch) {
  state = { ...state, ...patch };
  listeners.forEach(fn => fn());
}

export const getCloudState = () => state;

export function subscribeCloud(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** React: the account's state (starts nothing by itself). */
export function useCloudAccount() {
  return useSyncExternalStore(subscribeCloud, getCloudState, getCloudState);
}

const plainUser = user => (user ? { id: user.id, email: user.email || user.user_metadata?.email || '' } : null);

/** Spanish message for the errors Supabase Auth gives most often. */
export function authErrorMessage(error) {
  const text = String(error?.message || error || '');
  if (/invalid login credentials/i.test(text)) return 'Email o contraseña incorrectos.';
  if (/email not confirmed/i.test(text)) return 'Aún no has confirmado tu email: abre el enlace que te enviamos.';
  if (/user already registered/i.test(text)) return 'Ya existe una cuenta con ese email. Entra con tu contraseña o pide un enlace.';
  if (/password should be at least/i.test(text)) return 'La contraseña es demasiado corta (mínimo 6 caracteres).';
  if (/rate limit|too many|security purposes/i.test(text)) return 'Demasiados intentos seguidos. Espera unos minutos y vuelve a probar.';
  if (/provider is not enabled|unsupported provider/i.test(text)) return 'Ese método de inicio de sesión no está activado en este sitio.';
  if (/invalid email|unable to validate email/i.test(text)) return 'Ese email no parece válido.';
  if (/failed to fetch|network/i.test(text)) return 'No hay conexión con el servidor. Prueba de nuevo.';
  return text ? `No se pudo iniciar sesión: ${text}` : 'No se pudo iniciar sesión.';
}

/** Error that a sign-in link may leave in the address (#error_description=…). */
function redirectError() {
  try {
    const params = new URLSearchParams((window.location.hash || '').replace(/^#/, '') || window.location.search);
    const description = params.get('error_description');
    return description ? authErrorMessage(description.replace(/\+/g, ' ')) : null;
  } catch {
    return null;
  }
}

/** Load the library and read the session (once). */
export function startCloudAccount() {
  if (state.status === 'unavailable') return Promise.resolve(null);
  if (starting) return starting;
  const linkError = redirectError();
  setState({ status: 'loading', error: null });
  starting = getSupabaseClient().then(async client => {
    const { data } = await client.auth.getSession();
    setState({ status: data?.session ? 'signed-in' : 'signed-out', user: plainUser(data?.session?.user), error: linkError });
    client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') clearCloudLinks();
      setState({ status: session ? 'signed-in' : 'signed-out', user: plainUser(session?.user) });
    });
    if (linkError) {
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      } catch { /* not important */ }
    }
    return client;
  }).catch(error => {
    starting = null;
    setState({ status: 'signed-out', error: authErrorMessage(error) });
    return null;
  });
  return starting;
}

/** The client if the player is signed in, else null (starts the account if needed). */
export async function signedInClient() {
  const client = await startCloudAccount();
  return client && state.status === 'signed-in' ? client : null;
}

const redirectTo = () => `${window.location.origin}${window.location.pathname}`;

async function run(action) {
  const client = await startCloudAccount();
  if (!client) return false;
  setState({ error: null, notice: null });
  try {
    const { error, notice } = (await action(client)) || {};
    if (error) {
      setState({ error: authErrorMessage(error) });
      return false;
    }
    if (notice) setState({ notice });
    return true;
  } catch (error) {
    setState({ error: authErrorMessage(error) });
    return false;
  }
}

export function signInWithMagicLink(email) {
  return run(async client => {
    const { error } = await client.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: redirectTo() } });
    return { error, notice: error ? null : `Te hemos enviado un enlace a ${email.trim()}. Ábrelo en este dispositivo para entrar.` };
  });
}

export function signInWithPassword(email, password) {
  return run(async client => {
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    return { error };
  });
}

export function signUpWithPassword(email, password) {
  return run(async client => {
    const { data, error } = await client.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: redirectTo() } });
    if (error) return { error };
    // With email confirmation on, there is no session until the link is opened
    return { notice: data?.session ? null : `Cuenta creada. Confirma tu email con el enlace que te enviamos a ${email.trim()}.` };
  });
}

export function signInWithGoogle() {
  return run(async client => {
    const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectTo() } });
    return { error };
  });
}

export function signOut() {
  return run(async client => {
    const { error } = await client.auth.signOut();
    clearCloudLinks();
    return { error, notice: error ? null : 'Has cerrado la sesión. Tus partidas de este navegador siguen aquí.' };
  });
}

export function clearCloudMessages() {
  if (state.error || state.notice) setState({ error: null, notice: null });
}
