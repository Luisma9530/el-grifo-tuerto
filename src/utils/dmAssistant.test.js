import { describe, it, expect } from 'vitest';
import { buildAssistPrompt, cleanAssistText, askDuncanHelp, ASSIST_KINDS, MAX_ANSWER } from './dmAssistant';

const context = {
  world: { id: 'oakhaven', name: 'Oakhaven', description: 'Un bosque con niebla.' },
  place: { name: 'Embarcadero de Niebla', desc: 'Tablones podridos.' },
  heroes: [{ name: 'Brega', race: 'Orco', className: 'Guerrero', level: 3 }, { name: 'Lia', race: 'Elfa', className: 'Maga', level: 2 }],
  messages: [{ sender: 'player', actor: 'Brega', text: 'Miro el agua.' }, { sender: 'dm', text: 'Algo se mueve bajo el muelle.' }],
  summary: 'El grupo busca al barquero desaparecido.',
  notes: ''
};

describe('Duncan as the DM helper: the prompt', () => {
  it('has the task, the world, the place, the party, the chronicle and the request', () => {
    const p = buildAssistPrompt('scene', 'La caseta del barquero', context);
    expect(p).toContain('ayudante del Dungeon Master humano');
    expect(p).toContain('Oakhaven');
    expect(p).toContain('Embarcadero de Niebla');
    expect(p).toContain('Brega: Orco, Guerrero, nivel 3');
    expect(p).toContain('Brega: Miro el agua.');
    expect(p).toContain('DM: Algo se mueve bajo el muelle.');
    expect(p).toContain('barquero desaparecido');
    expect(p).toContain('PETICIÓN DEL DM: La caseta del barquero');
    expect(p).not.toContain('NOTAS PRIVADAS');
  });

  it('the DM notes only when given; an encounter lists creatures of the bestiary; a trap, the catalog', () => {
    expect(buildAssistPrompt('npc', '', { ...context, notes: 'El barquero es un cambiaformas.' })).toContain('cambiaformas');
    const enc = buildAssistPrompt('encounter', '', context);
    expect(enc).toContain('Criaturas del bestiario');
    expect(enc).toMatch(/VD \d/);
    expect(buildAssistPrompt('trap', '', context)).toContain('Catálogo de trampas');
    // Without a party yet (a new table)
    expect(buildAssistPrompt('encounter', '', { ...context, heroes: [] })).toContain('aún no hay personajes');
  });

  it('every kind has a label', () => {
    ASSIST_KINDS.forEach(k => expect(buildAssistPrompt(k.id, 'x', context)).toContain('TAREA:'));
  });
});

describe('Duncan as the DM helper: the answer', () => {
  it('cleans headings, HTML and length', () => {
    expect(cleanAssistText('## La caseta\n<b>Hola</b> **niebla**\n\n\n\nfin')).toBe('La caseta\nHola **niebla**\n\nfin');
    expect(cleanAssistText('x'.repeat(MAX_ANSWER + 50))).toHaveLength(MAX_ANSWER);
  });

  it('without keys it does not ask; a key over quota passes to the next; an overloaded Gemini stops', async () => {
    expect((await askDuncanHelp([], 'scene', '', context)).ok).toBe(false);
    const calls = [];
    const request = async key => {
      calls.push(key);
      return key === 'k1' ? { ok: false, reason: 'quota' } : { ok: true, text: '## Escena\nLa niebla.' };
    };
    const res = await askDuncanHelp(['k1', 'k2'], 'scene', 'x', context, { request });
    expect(res).toEqual({ ok: true, text: 'Escena\nLa niebla.' });
    expect(calls).toEqual(['k1', 'k2']);
    const busy = [];
    const down = await askDuncanHelp(['k1', 'k2'], 'scene', 'x', context, { request: async k => { busy.push(k); return { ok: false, reason: 'overloaded' }; } });
    expect(down.ok).toBe(false);
    expect(down.error).toContain('saturado');
    expect(busy).toEqual(['k1']);
  });
});
