import React, { useState } from 'react';
import { Sparkles, Send, NotebookPen, Trash2, Loader2 } from 'lucide-react';
import { ASSIST_KINDS, MAX_ASK, MAX_ANSWER } from '../../utils/dmAssistant';

/**
 * Duncan as the helper of a human DM (see utils/dmAssistant.js): off unless the DM
 * asks. What he proposes only the DM sees; the DM edits it and publishes it in the
 * chronicle as their narration, copies it to their notes or throws it away.
 *
 * hasKeys: a Gemini key in this browser; onAsk(kind, request, { withNotes }) → Promise<{ ok, text?, error? }>
 * onPublish(text); onToNotes(text); onOpenKeys(): where to put a key
 */
export default function DmAssistantPanel({ hasKeys, onAsk, onPublish, onToNotes, onOpenKeys = null }) {
  const [kind, setKind] = useState('scene');
  const [request, setRequest] = useState('');
  const [withNotes, setWithNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState('');
  const [message, setMessage] = useState(null);
  const hint = ASSIST_KINDS.find(k => k.id === kind)?.hint || '';

  if (!hasKeys) {
    return (
      <p className="text-stone-400">
        Duncan está apagado en tu mesa. Si quieres que te eche una mano (describir un lugar, inventar un PNJ, sugerir un encuentro…), pon tu clave de Gemini en este navegador.
        {onOpenKeys && <> <button type="button" onClick={onOpenKeys} className="text-violet-300 hover:underline">Poner clave</button></>}
      </p>
    );
  }

  const ask = async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const res = await onAsk(kind, request, { withNotes });
    setBusy(false);
    if (res?.ok) setAnswer(res.text);
    else setMessage({ ok: false, text: res?.error || 'Duncan no ha podido contestar.' });
  };

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-stone-400">Solo le escribe cuando tú se lo pides. Lo que proponga solo lo ves tú: retócalo y publícalo si te sirve. Nunca decide ni hace nada en la partida.</p>
      <form onSubmit={ask} className="space-y-1.5">
        <select value={kind} onChange={e => setKind(e.target.value)} aria-label="Qué le pides a Duncan" className="w-full bg-[#1a1523] border border-stone-700 rounded px-1.5 py-1 text-stone-100">
          {ASSIST_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
        <textarea value={request} onChange={e => setRequest(e.target.value)} maxLength={MAX_ASK} rows={2} placeholder={hint} aria-label="Tu petición a Duncan"
          className="w-full bg-[#1a1523] border border-stone-700 focus:border-violet-500 rounded-lg px-2 py-1.5 text-stone-100 focus:outline-none resize-y" />
        <label className="flex items-center gap-1.5 cursor-pointer text-stone-300" title="Duncan las lee para ayudarte mejor; nunca se publican tal cual">
          <input type="checkbox" checked={withNotes} onChange={e => setWithNotes(e.target.checked)} className="accent-violet-500" /> Que tenga en cuenta mis notas
        </label>
        <button type="submit" disabled={busy} className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-600 disabled:opacity-50 text-white font-bold flex items-center gap-1.5">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} {busy ? 'Duncan está pensando…' : 'Pedir a Duncan'}
        </button>
      </form>
      {answer && (
        <div className="space-y-1.5 p-2 rounded-lg border border-violet-800/60 bg-violet-950/20">
          <p className="text-[11px] text-violet-200">Propuesta de Duncan · solo la ves tú (puedes editarla)</p>
          <textarea value={answer} onChange={e => setAnswer(e.target.value)} maxLength={MAX_ANSWER} rows={8} aria-label="Propuesta de Duncan"
            className="w-full bg-[#1a1523] border border-stone-700 focus:border-violet-500 rounded-lg px-2 py-1.5 text-stone-100 focus:outline-none resize-y" />
          <div className="flex flex-wrap gap-1">
            <button type="button" disabled={!answer.trim()} onClick={() => { onPublish(answer); setAnswer(''); setMessage({ ok: true, text: 'Publicado en la crónica como tu narración.' }); }}
              className="px-2 py-1 rounded-lg bg-violet-700 hover:bg-violet-600 disabled:opacity-40 text-white font-bold flex items-center gap-1">
              <Send className="w-3 h-3" /> Publicar en la narración
            </button>
            <button type="button" disabled={!answer.trim()} onClick={() => { onToNotes(answer); setMessage({ ok: true, text: 'Añadido al final de tus notas.' }); }}
              className="px-2 py-1 rounded-lg border border-violet-700 text-violet-100 hover:bg-violet-950/40 flex items-center gap-1">
              <NotebookPen className="w-3 h-3" /> A mis notas
            </button>
            <button type="button" onClick={() => { setAnswer(''); setMessage(null); }} className="px-2 py-1 rounded-lg border border-stone-700 text-stone-400 hover:text-stone-200 flex items-center gap-1 ml-auto">
              <Trash2 className="w-3 h-3" /> Descartar
            </button>
          </div>
        </div>
      )}
      {message && <p className={message.ok ? 'text-violet-200' : 'text-red-300'} role="status">{message.text}</p>}
    </div>
  );
}
