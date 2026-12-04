import { describe, it, expect, beforeEach } from 'vitest';
import { supabaseSettings, hasStoredSession, isAuthRedirect, getSupabaseClient, hasPendingSignIn, hasAuthCode, failedLinkMessage, cleanAuthUrl } from './supabaseClient';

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
  beforeEach(() => localStorage.clear());

  it('spots the return of a PKCE link (?code=…)', () => {
    expect(hasAuthCode('?code=abc-123')).toBe(true);
    expect(hasAuthCode('?sala=ABCD&code=')).toBe(false);
    expect(isAuthRedirect('', '?code=abc-123')).toBe(true);
    expect(isAuthRedirect('', '?code=abc-123&sb_flow_id=x')).toBe(true);
    expect(isAuthRedirect('', '?sala=ABCD')).toBe(false);
  });

  it('knows whether this browser started a PKCE sign-in', () => {
    expect(hasPendingSignIn()).toBe(false);
    localStorage.setItem('sb-abcd-auth-token-flows-code-verifier', '[]');
    expect(hasPendingSignIn()).toBe(false);
    localStorage.setItem('sb-abcd-auth-token-code-verifier', '"secreto"');
    expect(hasPendingSignIn()).toBe(true);
  });

  it('spots the return from a sign-in link', () => {
    expect(isAuthRedirect('#access_token=abc&refresh_token=d')).toBe(true);
    expect(isAuthRedirect('#error=access_denied&error_description=Email+link+is+invalid')).toBe(true);
    expect(isAuthRedirect('', '?error=x&error_description=y')).toBe(true);
    expect(isAuthRedirect('', '?sala=ABCD')).toBe(false);
    expect(isAuthRedirect('#mapa')).toBe(false);
  });
});

describe('a sign-in link that did not sign in', () => {
  it('explains why', () => {
    expect(failedLinkMessage({ search: '?code=x', signedIn: true })).toBeNull();
    expect(failedLinkMessage({ search: '?code=x', pending: false })).toMatch(/mismo navegador/);
    expect(failedLinkMessage({ search: '?code=x', pending: true })).toMatch(/caducado/);
    expect(failedLinkMessage({ hash: '#access_token=a&refresh_token=b' })).toMatch(/Pide uno nuevo/);
    expect(failedLinkMessage({ search: '?sala=ABCD' })).toBeNull();
  });

  it('cleans the address and keeps the rest', () => {
    expect(cleanAuthUrl('/', '?code=x&sb_flow_id=y', '')).toBe('/');
    expect(cleanAuthUrl('/', '?sala=ABCD&code=x', '#mapa')).toBe('/?sala=ABCD#mapa');
    expect(cleanAuthUrl('/', '', '#access_token=a&refresh_token=b')).toBe('/');
    expect(cleanAuthUrl('/', '?error=a&error_description=b', '')).toBe('/');
  });
});
