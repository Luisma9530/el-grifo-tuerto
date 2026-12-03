// Traps and events a human DM can spring on the party (see utils/traps.js for
// the rules and the data format). Our own short list, inspired by the usual
// traps and hazards of the game: the numbers follow the 2024 guidance for
// traps (DC 10-15 for a nuisance, 15-20 for a dangerous one; damage grows with
// the level). The DM edits the DC, the damage and the save before springing one.
//
// kind: 'trap' (a mechanism or a rune: it can stay hidden on a square of the
// battle map) or 'event' (something that happens to the party).

export const TRAP_CATALOG = [
  { id: 'pit', kind: 'trap', name: 'Foso oculto', text: 'El suelo cede bajo los pies y se cae a un foso.', save: 'des', dc: 12, damage: '2d6', damageType: 'contundente', half: false, condition: 'derribado' },
  { id: 'spikedPit', kind: 'trap', name: 'Foso con estacas', text: 'Un foso cubierto con estacas afiladas en el fondo.', save: 'des', dc: 14, damage: '4d6', damageType: 'perforante', half: false, condition: 'derribado' },
  { id: 'poisonDart', kind: 'trap', name: 'Dardo envenenado', text: 'Una placa de presión dispara un dardo desde la pared.', save: 'des', dc: 13, damage: '2d6', damageType: 'veneno', half: false, condition: 'envenenado' },
  { id: 'swingingBlade', kind: 'trap', name: 'Cuchilla oscilante', text: 'Una hoja enorme baja del techo como un péndulo.', save: 'des', dc: 15, damage: '2d10', damageType: 'cortante', half: true, condition: null },
  { id: 'fallingBlock', kind: 'trap', name: 'Bloque que cae', text: 'Un bloque de piedra se desprende del techo.', save: 'des', dc: 15, damage: '4d10', damageType: 'contundente', half: true, condition: 'derribado' },
  { id: 'fireRune', kind: 'trap', name: 'Runa de fuego', text: 'Una runa grabada en el suelo estalla en llamas.', save: 'des', dc: 13, damage: '4d6', damageType: 'fuego', half: true, condition: null },
  { id: 'lightningRune', kind: 'trap', name: 'Runa de relámpago', text: 'Una descarga recorre el suelo desde una runa escondida.', save: 'des', dc: 14, damage: '3d8', damageType: 'relámpago', half: true, condition: null },
  { id: 'poisonGas', kind: 'trap', name: 'Gas venenoso', text: 'Unas rendijas sueltan una nube verdosa.', save: 'con', dc: 13, damage: '3d6', damageType: 'veneno', half: true, condition: 'envenenado' },
  { id: 'net', kind: 'trap', name: 'Red que cae', text: 'Una red lastrada cae desde arriba.', save: 'des', dc: 11, damage: '', damageType: '', half: false, condition: 'apresado' },
  { id: 'bearTrap', kind: 'trap', name: 'Cepo', text: 'Unas mandíbulas de hierro se cierran sobre la pierna.', save: 'des', dc: 12, damage: '2d6', damageType: 'perforante', half: false, condition: 'apresado' },
  { id: 'fearGlyph', kind: 'trap', name: 'Glifo del miedo', text: 'Un símbolo arcano llena la mente de terror.', save: 'sab', dc: 13, damage: '', damageType: '', half: false, condition: 'asustado' },
  { id: 'flashRune', kind: 'trap', name: 'Destello cegador', text: 'Un fogonazo de luz estalla delante de los ojos.', save: 'con', dc: 12, damage: '', damageType: '', half: false, condition: 'cegado' },
  { id: 'thunderTrap', kind: 'trap', name: 'Trueno atrapado', text: 'Una vasija se rompe y libera un estruendo ensordecedor.', save: 'con', dc: 13, damage: '2d8', damageType: 'trueno', half: true, condition: 'ensordecido' },
  { id: 'acidSpray', kind: 'trap', name: 'Chorro de ácido', text: 'Un tubo escondido rocía ácido.', save: 'des', dc: 13, damage: '3d6', damageType: 'ácido', half: true, condition: null },
  { id: 'rockfall', kind: 'event', name: 'Desprendimiento de rocas', text: 'Las rocas caen ladera abajo.', save: 'des', dc: 14, damage: '3d10', damageType: 'contundente', half: true, condition: 'derribado' },
  { id: 'collapse', kind: 'event', name: 'Derrumbe', text: 'El techo cruje y se viene abajo.', save: 'des', dc: 15, damage: '4d8', damageType: 'contundente', half: true, condition: null },
  { id: 'freezingStorm', kind: 'event', name: 'Tormenta helada', text: 'El viento y el granizo castigan al grupo.', save: 'con', dc: 12, damage: '2d6', damageType: 'frío', half: true, condition: null },
  { id: 'scorchingHeat', kind: 'event', name: 'Calor abrasador', text: 'El sol o el fuego cercano agotan las fuerzas.', save: 'con', dc: 12, damage: '1d6', damageType: 'fuego', half: false, condition: null },
  { id: 'rapids', kind: 'event', name: 'Corriente del río', text: 'El agua arrastra y golpea contra las piedras.', save: 'fue', dc: 13, damage: '2d6', damageType: 'contundente', half: true, condition: null },
  { id: 'spoiledFood', kind: 'event', name: 'Comida en mal estado', text: 'Algo de lo que comieron estaba podrido.', save: 'con', dc: 11, damage: '', damageType: '', half: false, condition: 'envenenado' },
  { id: 'eerieVoice', kind: 'event', name: 'Voz espectral', text: 'Un susurro de ultratumba hiela la sangre.', save: 'sab', dc: 12, damage: '1d6', damageType: 'psíquico', half: true, condition: 'asustado' },
  { id: 'quicksand', kind: 'event', name: 'Arenas movedizas', text: 'El suelo se vuelve arena que traga.', save: 'fue', dc: 12, damage: '', damageType: '', half: false, condition: 'apresado' }
];
