// Duncan as the helper of a human DM (phase 4 of the human DM; see dmTable.js).
//
// In a campaign with a human DM Duncan is off: he only writes when the DM asks
// him for help (and only with a Gemini key in the DM's browser). What he writes
// is a proposal that only the DM sees; the DM may edit it and publish it in the
// chronicle as their own narration, copy it to their notes, or throw it away.
// Duncan never decides or does anything in the game: no rolls, no changes, no
// fights. The DM's notes reach Gemini only when the DM ticks it.
//
// Kinds of help (ASSIST_KINDS): describe a scene or a place, make up an NPC, a
// dialogue, suggest an encounter or a trap for the party's level (grounded on the
// bestiary and the trap catalog, which the game can then run), sum up what has
// happened.
//
// The prompt is built here (pure); askDuncanHelp sends it with the DM's keys,
// one after another when a key fails (quota, invalid).

import { requestGemini } from './geminiClient';
import { searchMonsters, suggestEncounter, WORLD_TAGS, formatCr } from './bestiary';
import { TRAP_CATALOG } from '../data/traps';

export const ASSIST_KINDS = [
  { id: 'scene', label: 'Describir una escena o un lugar', hint: 'La entrada de la cripta al anochecer…' },
  { id: 'npc', label: 'Inventar un PNJ', hint: 'El tabernero del puerto, desconfiado…' },
  { id: 'dialogue', label: 'Un diálogo', hint: 'Qué dice la guardia si le preguntan por el ladrón…' },
  { id: 'encounter', label: 'Sugerir un encuentro', hint: 'Algo en el camino del bosque, no muy duro…' },
  { id: 'trap', label: 'Sugerir una trampa', hint: 'Para el pasillo del templo…' },
  { id: 'summary', label: 'Resumir lo que ha pasado', hint: '(opcional) Céntrate en…' }
];

export const MAX_ASK = 600;
export const MAX_ANSWER = 4000;
const RECENT_MESSAGES = 14;
const MAX_LINE = 400;
const MAX_NOTES = 3000;
const MAX_CANDIDATES = 40;

const KIND_TASKS = {
  scene: 'Describe la escena o el lugar que te pide, en 1-3 párrafos, en segunda persona del plural (os dirigís a los jugadores), con detalles para los sentidos y algo con lo que interactuar. No decidas qué hacen los personajes.',
  npc: 'Inventa un PNJ: nombre, aspecto en una frase, qué quiere, un secreto, cómo habla (con una frase de ejemplo entre comillas). Breve, en una lista corta.',
  dialogue: 'Escribe lo que dice el PNJ (o los PNJ) en esa situación: unas pocas réplicas, con su forma de hablar. Solo el PNJ habla; no escribas lo que dicen o hacen los personajes de los jugadores.',
  encounter: 'Sugiere uno o dos encuentros adecuados para el grupo usando SOLO criaturas de la lista del bestiario que te doy (con su nombre exacto). Para cada uno: qué criaturas y cuántas, el lugar y cómo actúan. Termina con una línea de dificultad aproximada. El DM lo montará luego en el juego.',
  trap: 'Sugiere una o dos trampas o peligros para ese sitio. Para cada uno: qué ven los jugadores si se fijan, qué pasa al activarlo y sus números para el juego (salvación y CD, daño en dados como 2d6, estado si lo hay: derribado, apresado, envenenado, cegado, asustado o ensordecido). Puedes partir del catálogo que te doy.',
  summary: 'Resume lo que ha pasado en la partida en un párrafo corto o una lista de puntos, para leérselo a los jugadores al empezar la sesión. No inventes nada que no esté en la crónica.'
};

// eslint-disable-next-line no-control-regex -- control characters (but new lines) are what it removes
const clean = (text, max) => (typeof text === 'string' ? text.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

const partyLine = h => `- ${h.name}: ${[h.race, h.className, h.level ? `nivel ${h.level}` : ''].filter(Boolean).join(', ')}`;

const chronicleLine = m => {
  const text = clean(m?.text, MAX_LINE).replace(/\s+/g, ' ');
  if (!text) return null;
  const who = m.sender === 'player' ? (m.actor || 'Jugador') : m.sender === 'dm' ? 'DM' : m.sender === 'duncan' ? 'Narrador' : 'Juego';
  return `${who}: ${text}`;
};

/** The creatures of the bestiary that fit the party (for an encounter): a few suggested fights and a list to pick from. */
function encounterHints(levels, worldId) {
  const tags = WORLD_TAGS[worldId] || null;
  const top = Math.max(1, ...levels);
  const list = searchMonsters({ maxCr: Math.max(1, top + 2), tags }).filter(m => m.xp > 0);
  const step = Math.max(1, Math.ceil(list.length / MAX_CANDIDATES));
  const picked = list.filter((_, i) => i % step === 0).slice(0, MAX_CANDIDATES);
  const examples = ['moderate', 'high'].map(d => suggestEncounter(levels, { difficulty: d, tags }))
    .filter(g => g.length)
    .map((groups, i) => `${i ? 'Difícil' : 'Moderado'}: ${groups.map(g => `${g.count} × ${g.monster.name}`).join(' + ')}`);
  return [
    'Criaturas del bestiario del juego que encajan (nombre, VD):',
    picked.map(m => `${m.name} (VD ${formatCr(m.cr)})`).join('; '),
    examples.length ? `Ejemplos calculados por el juego para este grupo — ${examples.join(' · ')}` : ''
  ].filter(Boolean).join('\n');
}

const trapHints = () => `Catálogo de trampas del juego: ${TRAP_CATALOG.map(t => t.name).join('; ')}.`;

/**
 * The prompt for Duncan.
 * @param kind     one of ASSIST_KINDS
 * @param request  what the DM asks (free text, may be empty)
 * @param {{ world, place, heroes, messages, summary, notes }} context
 *   world: { id, name, description? }; place: { name, desc? }; heroes: party sheets;
 *   messages: the chronicle; summary: the campaign summary; notes: the DM's notes (only when the DM ticks it)
 */
export function buildAssistPrompt(kind, request, { world = null, place = null, heroes = [], messages = [], summary = '', notes = '' } = {}) {
  const task = KIND_TASKS[kind] || KIND_TASKS.scene;
  const levels = heroes.length ? heroes.map(h => Number(h.level) || 1) : [1];
  const recent = (messages || []).slice(kind === 'summary' ? -RECENT_MESSAGES * 3 : -RECENT_MESSAGES).map(chronicleLine).filter(Boolean);
  const parts = [
    'Eres Duncan, ayudante del Dungeon Master humano de una partida de D&D (reglas 2024). El DM dirige la partida: tú solo propones textos e ideas que el DM leerá, retocará y decidirá si usa.',
    'Escribe en español de España, con buen ritmo y sin relleno. Puedes usar **negrita** y *cursiva*, nada de títulos con # ni HTML. No tires dados, no decidas resultados ni lo que hacen los personajes de los jugadores.',
    `TAREA: ${task}`,
    `MUNDO: ${clean(world?.name, 80) || 'sin nombre'}${world?.description ? ` — ${clean(world.description, 300)}` : ''}`,
    place?.name ? `LUGAR ACTUAL: ${clean(place.name, 80)}${place.desc ? ` — ${clean(place.desc, 300)}` : ''}` : '',
    heroes.length ? `GRUPO:\n${heroes.map(partyLine).join('\n')}` : 'GRUPO: aún no hay personajes (los crean los jugadores al entrar); supón un grupo de nivel 1.',
    summary ? `RESUMEN DE LA CAMPAÑA: ${clean(summary, 1500)}` : '',
    recent.length ? `LO ÚLTIMO EN LA CRÓNICA:\n${recent.join('\n')}` : '',
    notes ? `NOTAS PRIVADAS DEL DM (tenlas en cuenta, no las reveles tal cual):\n${clean(notes, MAX_NOTES)}` : '',
    kind === 'encounter' ? encounterHints(levels, world?.id) : '',
    kind === 'trap' ? trapHints() : '',
    `PETICIÓN DEL DM: ${clean(request, MAX_ASK) || '(ninguna en concreto: usa el contexto)'}`
  ];
  return parts.filter(Boolean).join('\n\n');
}

/** Duncan's answer as the DM gets it: no headings or HTML, at most MAX_ANSWER characters. */
export function cleanAssistText(text) {
  return clean(String(text || ''), MAX_ANSWER * 2)
    .replace(/<[^>]*>/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_ANSWER);
}

const FAILURES = {
  key: 'Tu clave de Gemini no es válida.',
  quota: 'Se ha agotado la cuota de tus claves de Gemini por ahora.',
  overloaded: 'Gemini está saturado ahora mismo. Prueba en un momento.',
  timeout: 'Gemini ha tardado demasiado. Prueba otra vez.',
  network: 'No hay conexión con Gemini.',
  'bad-request': 'Gemini no ha aceptado la petición.'
};

/**
 * Ask Duncan for help with the DM's keys (the next key when one fails because of it).
 * @param {string[]} keys
 * @param {{ request?: Function }} options  request: requestGemini (tests)
 * @returns {Promise<{ ok: true, text } | { ok: false, error }>}
 */
export async function askDuncanHelp(keys, kind, ask, context, { request = requestGemini } = {}) {
  const list = (keys || []).filter(k => typeof k === 'string' && k.trim());
  if (!list.length) return { ok: false, error: 'Pon tu clave de Gemini para pedirle ayuda a Duncan.' };
  const prompt = buildAssistPrompt(kind, ask, context);
  let last = null;
  for (const key of list) {
    const res = await request(key, { prompt, generationConfig: { temperature: kind === 'summary' ? 0.4 : 0.9 } });
    if (res?.ok) {
      const text = cleanAssistText(res.text);
      if (text) return { ok: true, text };
      last = 'overloaded';
      continue;
    }
    last = res?.reason || 'network';
    if (!['key', 'quota'].includes(last)) break;
  }
  return { ok: false, error: FAILURES[last] || 'Duncan no ha podido contestar.' };
}
