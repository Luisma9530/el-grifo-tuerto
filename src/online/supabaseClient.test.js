import { describe, it, expect, beforeEach } from 'vitest';
import { supabaseSettings, hasStoredSession, isAuthRedirect, getSupabaseClient } from './supabaseClient';

describe('supabaseSettings', () => {
  it('needs both the URL and the anon key', () => {
    expect(supabaseSettings({ VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: 'k' })).toEqual({ url: 'https://x.supabase.co', anonKey: 'k' });
    expect(supabaseSettings({ VITE_SUPABASE_URL: 'https://x.supabase.co' })).toBeNull();
    expect(supabaseSettings({})).toBeNull();
  });

  it('gives no client without them', async () => {
    await expect(getSupabaseClient({})).rejects.toThrow(/no está configurado/);
  });
});

describe('hasStoredSession', () => {
  beforeEach(() => localStorage.clear());

  it('finds the session the library keeps', () => {
    expect(hasStoredSession()).toBe(false);
    localStorage.setItem('tavern_saved_campaigns', '[]');
    expect(hasStoredSession()).toBe(false);
    localStorage.setItem('sb-abcd-auth-token', '{"access_token":"x"}');
    expect(hasStoredSession()).toBe(true);
  });
});

describe('isAuthRedirect', () => {
  it('spots the return from a sign-in link', () => {
    expect(isAuthRedirect('#access_token=abc&refresh_token=d')).toBe(true);
    expect(isAuthRedirect('#error=access_denied&error_description=Email+link+is+invalid')).toBe(true);
    expect(isAuthRedirect('', '?error=x&error_description=y')).toBe(true);
    expect(isAuthRedirect('', '?sala=ABCD')).toBe(false);
    expect(isAuthRedirect('#mapa')).toBe(false);
  });
});
