import React, { useState } from 'react';
import { BookMarked, Cloud, CloudDownload, LogOut, Mail, KeyRound, Play, Trash2, RefreshCw, AlertTriangle, Loader2 } from 'lucide-react';
import {
  signInWithMagicLink, signInWithPassword, signUpWithPassword, signInWithGoogle, signOut, clearCloudMessages
} from '../../cloud/cloudAccount';
import { CLOUD_LIMIT, CLOUD_LIMIT_MESSAGE } from '../../cloud/cloudSaves';
import { getStoredGeminiKeys } from '../../utils/geminiKeys';

const fullDate = iso => {
  const date = new Date(iso || 0);
  if (!iso || Number.isNaN(date.getTime())) return 'fecha desconocida';
  return date.toLocaleString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const STATE_LABELS = {
  same: { text: 'Al día en este dispositivo', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-600/40' },
  download: { text: 'La nube es más nueva', className: 'bg-sky-500/15 text-sky-300 border-sky-600/40' },
  upload: { text: 'Este dispositivo tiene cambios sin subir', className: 'bg-amber-500/15 text-amber-300 border-amber-600/40' },
  conflict: { text: 'Copias distintas', className: 'bg-red-500/15 text-red-300 border-red-600/40' }
};

/** Sign in / signed in box (only rendered when Supabase is configured). */
export function CloudAccountBox({ account, onOpenLibrary = null }) {
  const [mode, setMode] = useState('link'); // 'link' | 'password'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sending, setSending] = useState(false);
  // Shared computers: also wipe this browser's Gemini keys on signing out
  const [wipeKeys, setWipeKeys] = useState(false);

  const act = async (fn) => {
    setSending(true);
    try {
      await fn();
    } finally {
      setSending(false);
    }
  };

  const messages = (
    <>
      {account.error && (
        <p className="text-xs text-red-300 bg-red-950/50 border border-red-900/60 rounded-lg px-3 py-2">{account.error}</p>
      )}
      {account.notice && (
        <p className="text-xs text-emerald-200 bg-emerald-950/50 border border-emerald-900/60 rounded-lg px-3 py-2">{account.notice}</p>
      )}
    </>
  );

  if (account.status === 'off' || account.status === 'loading') {
    return (
      <div className="rounded-xl border border-sky-900/40 bg-[#121520] p-4 text-xs text-stone-400 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-sky-400" /> Comprobando tu cuenta…
      </div>
    );
  }

  if (account.status === 'signed-in') {
    return (
      <div className="rounded-xl border border-sky-900/40 bg-[#121520] p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-stone-300 flex items-center gap-2">
            <Cloud className="w-4 h-4 text-sky-400" />
            <span>Sesión iniciada como <strong className="text-sky-200">{account.user?.email || 'tu cuenta'}</strong></span>
          </p>
          <div className="flex items-center gap-1.5">
          {onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-stone-950 text-xs font-bold"
              title="Tus plantillas de personaje guardadas en la cuenta"
            >
              <BookMarked className="w-3.5 h-3.5" /> Mi Biblioteca
            </button>
          )}
          <button
            type="button"
            onClick={() => act(async () => {
              await signOut({ wipeGeminiKeys: wipeKeys });
              setWipeKeys(false);
            })}
            disabled={sending}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-300 text-xs disabled:opacity-50"
          >
            <LogOut className="w-3.5 h-3.5" /> Cerrar sesión
          </button>
          </div>
        </div>
        {getStoredGeminiKeys().length > 0 && (
          <label className="flex items-start gap-2 text-[11px] text-stone-400 cursor-pointer">
            <input
              type="checkbox"
              checked={wipeKeys}
              onChange={e => setWipeKeys(e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <span>Al cerrar sesión, borrar también mis claves de Gemini de este navegador (recomendable en un ordenador compartido).</span>
          </label>
        )}
        {messages}
      </div>
    );
  }

  const submit = (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    if (mode === 'link') act(() => signInWithMagicLink(email));
    else act(() => signInWithPassword(email, password));
  };

  return (
    <div className="rounded-xl border border-sky-900/40 bg-[#121520] p-4 space-y-3">
      <div>
        <h4 className="font-cinzel text-sm font-bold text-sky-200 flex items-center gap-2">
          <Cloud className="w-4 h-4 text-sky-400" /> Partidas en la nube (opcional)
        </h4>
        <p className="text-xs text-stone-400 mt-1">
          Inicia sesión para guardar tus campañas en la nube y seguirlas en otro dispositivo.
          Sin cuenta todo sigue igual: tus partidas se guardan en este navegador.
        </p>
      </div>

      <button
        type="button"
        onClick={() => act(signInWithGoogle)}
        disabled={sending}
        className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-stone-100 hover:bg-white text-stone-900 text-xs font-bold disabled:opacity-50"
      >
        <span className="font-black text-sm" aria-hidden="true">G</span> Entrar con Google
      </button>

      <div className="flex gap-1 text-[11px]" role="tablist">
        {[['link', 'Enlace por email', <Mail key="i" className="w-3 h-3" />], ['password', 'Email y contraseña', <KeyRound key="i" className="w-3 h-3" />]].map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            onClick={() => { setMode(id); clearCloudMessages(); }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md border ${mode === id ? 'bg-sky-900/40 border-sky-700/60 text-sky-200' : 'border-stone-800 text-stone-400 hover:text-stone-200'}`}
          >
            {icon} {label}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="flex flex-col sm:flex-row gap-2">
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="tu@email.com"
          aria-label="Email"
          className="flex-1 min-w-0 bg-[#0f1118] border border-stone-700 rounded-lg px-3 py-2 text-sm text-stone-100 placeholder-stone-600 focus:outline-none focus:border-sky-500"
        />
        {mode === 'password' && (
          <input
            type="password"
            required
            minLength={6}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Contraseña"
            aria-label="Contraseña"
            className="flex-1 min-w-0 bg-[#0f1118] border border-stone-700 rounded-lg px-3 py-2 text-sm text-stone-100 placeholder-stone-600 focus:outline-none focus:border-sky-500"
          />
        )}
        <button
          type="submit"
          disabled={sending}
          className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-stone-950 text-xs font-bold disabled:opacity-50"
        >
          {mode === 'link' ? 'Enviarme un enlace' : 'Entrar'}
        </button>
        {mode === 'password' && (
          <button
            type="button"
            disabled={sending || !email.trim() || password.length < 6}
            onClick={() => act(() => signUpWithPassword(email, password))}
            className="px-4 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-300 text-xs font-semibold disabled:opacity-50"
          >
            Crear cuenta
          </button>
        )}
      </form>
      {messages}
    </div>
  );
}

/** The signed-in user's campaigns in the cloud. */
export function CloudCampaignList({ cloud }) {
  const { rows, loading, listError, states, busyId, refresh, playCloud, deleteCloud } = cloud;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h4 className="font-cinzel text-sm font-bold text-sky-200 flex items-center gap-2">
          <CloudDownload className="w-4 h-4 text-sky-400" /> En la nube
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-sky-500/15 text-sky-300 border border-sky-600/30" title={`Como mucho ${CLOUD_LIMIT} partidas por cuenta`}>{rows.length}/{CLOUD_LIMIT}</span>
        </h4>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="p-1.5 rounded-lg text-stone-400 hover:text-sky-300 hover:bg-stone-900 disabled:opacity-50"
          title="Actualizar la lista"
          aria-label="Actualizar la lista de la nube"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
      {listError && <p className="text-xs text-red-300">{listError}</p>}
      {!listError && rows.length >= CLOUD_LIMIT && (
        <p className="text-xs text-amber-300">{CLOUD_LIMIT_MESSAGE}</p>
      )}
      {!loading && !listError && rows.length === 0 && (
        <p className="text-xs text-stone-500 italic">
          Aún no tienes partidas en la nube. Usa el botón de la nube de una partida de abajo para subirla.
        </p>
      )}
      {rows.map(row => {
        const state = STATE_LABELS[states[row.id]];
        const busy = busyId === row.id;
        const summary = row.summary || {};
        return (
          <div key={row.id} className="rounded-lg border border-sky-900/40 bg-[#11141d] p-3 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="font-cinzel text-sm font-bold text-stone-100 truncate">{row.title}</p>
              <p className="text-[11px] text-stone-400 truncate">
                {summary.avatar || '👤'} {summary.heroName || 'Héroe'}{summary.heroClass ? ` (${summary.heroClass})` : ''}
                {summary.members > 1 ? ` +${summary.members - 1} en el grupo` : ''}
                {summary.worldName ? ` · 🌍 ${summary.worldName}` : ''}
              </p>
              <p className="text-[11px] text-stone-500 font-mono mt-0.5">Guardada en la nube: {fullDate(row.updated_at)}</p>
              <span className={`inline-block mt-1 px-2 py-0.5 rounded border text-[10px] ${state ? state.className : 'bg-stone-800/60 text-stone-400 border-stone-700'}`}>
                {state ? state.text : 'Solo en la nube'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => playCloud(row)}
                disabled={Boolean(busyId)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-stone-950 text-xs font-bold disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                Jugar
              </button>
              <button
                type="button"
                onClick={() => deleteCloud(row)}
                disabled={Boolean(busyId)}
                className="p-2 rounded-lg bg-stone-900 hover:bg-red-950/50 border border-stone-800 hover:border-red-800/60 text-stone-500 hover:text-red-400 disabled:opacity-50"
                title="Borrar de la nube"
                aria-label={`Borrar «${row.title}» de la nube`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ConflictOption({ choice, title, date, newer, onChoose }) {
  return (
    <button
      type="button"
      onClick={() => onChoose(choice)}
      className="flex-1 text-left rounded-xl border border-stone-700 hover:border-amber-500/70 bg-[#16121e] hover:bg-[#1c1626] p-4 transition-colors"
    >
      <p className="text-sm font-bold text-stone-100">{title}</p>
      <p className="text-xs text-stone-400 font-mono mt-1">Guardada: {fullDate(date)}</p>
      {newer && <span className="inline-block mt-2 px-2 py-0.5 rounded text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-600/40">Más reciente</span>}
    </button>
  );
}

/** Two different copies: shows the date of each and lets the player choose. */
export function CloudConflictDialog({ conflict, onChoose, onCancel }) {
  if (!conflict) return null;
  const localDate = conflict.local?.updatedAt;
  const cloudDate = conflict.cloud?.updated_at;
  const localNewer = new Date(localDate || 0) >= new Date(cloudDate || 0);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80" role="dialog" aria-modal="true" aria-labelledby="cloud-conflict-title">
      <div className="w-full max-w-lg rounded-2xl bg-[#131018] border-2 border-amber-900/50 p-5 space-y-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <h4 id="cloud-conflict-title" className="font-cinzel text-base font-bold text-amber-100">
              Hay dos copias distintas de «{conflict.local?.title || conflict.cloud?.title}»
            </h4>
            <p className="text-xs text-stone-400 mt-1">
              Elige con cuál te quedas. La otra se sustituirá (si quieres conservarla, cancela y exporta antes un JSON).
            </p>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <ConflictOption onChoose={onChoose} choice="local" title="La de este dispositivo" date={localDate} newer={localNewer} />
          <ConflictOption onChoose={onChoose} choice="cloud" title="La de la nube" date={cloudDate} newer={!localNewer} />
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={onCancel} className="px-4 py-2 rounded-lg bg-stone-850 hover:bg-stone-800 text-stone-300 text-xs font-semibold">
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
