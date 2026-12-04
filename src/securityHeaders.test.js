// The security headers Vercel sends (vercel.json). `vite preview` does not apply
// them, so this checks that the Content-Security-Policy lets through every
// origin the game really uses (and nothing it doesn't).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';

// vitest runs from the project's root
const read = file => readFileSync(resolve(cwd(), file), 'utf8');
const vercel = JSON.parse(read('vercel.json'));
const headers = Object.fromEntries(vercel.headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value]));
const csp = Object.fromEntries(headers['Content-Security-Policy'].split(';').map(part => {
  const [name, ...values] = part.trim().split(/\s+/);
  return [name, values];
}));

describe('vercel.json security headers', () => {
  it('keeps the SPA rewrite', () => {
    expect(vercel.rewrites).toEqual([{ source: '/(.*)', destination: '/' }]);
  });

  it('sends the basic headers', () => {
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Permissions-Policy']).toMatch(/camera=\(\)/);
    expect(headers['Permissions-Policy']).toMatch(/microphone=\(\)/);
    expect(headers['Permissions-Policy']).toMatch(/geolocation=\(\)/);
    // Copying the room link needs the clipboard: it must not be switched off
    expect(headers['Permissions-Policy']).not.toMatch(/clipboard/);
  });

  it('cannot be framed and runs only its own scripts', () => {
    expect(csp['frame-ancestors']).toEqual(["'none'"]);
    expect(csp['default-src']).toEqual(["'self'"]);
    expect(csp['script-src']).toEqual(["'self'"]);
    expect(csp['object-src']).toEqual(["'none'"]);
    expect(headers['Content-Security-Policy']).not.toMatch(/unsafe-eval/);
  });

  it('lets Gemini, Supabase (https and wss) and Google Fonts through', () => {
    const gemini = read('src/utils/geminiClient.js').match(/https:\/\/([a-z.]+)\//)[1];
    expect(csp['connect-src']).toContain(`https://${gemini}`);
    expect(csp['connect-src']).toEqual(expect.arrayContaining(['https://*.supabase.co', 'wss://*.supabase.co']));
    const html = read('index.html');
    if (html.includes('fonts.googleapis.com')) expect(csp['style-src']).toContain('https://fonts.googleapis.com');
    if (html.includes('fonts.gstatic.com')) expect(csp['font-src']).toContain('https://fonts.gstatic.com');
  });

  it('index.html has no inline script (script-src has no unsafe-inline)', () => {
    const html = read('index.html');
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
    expect(inline).toEqual([]);
  });
});
