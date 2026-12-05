# El Grifo Tuerto — guía para agentes

Juego web de D&D (reglas 2024 / SRD 5.2.1) con un Dungeon Master de IA, **Duncan**, sobre Gemini.
React 19 + Vite 6 + Tailwind 4, sin backend propio: las partidas viven en `localStorage` (con
exportación e importación en JSON); con cuenta opcional (Supabase Auth) se pueden copiar a la nube
(tabla `cloud_campaigns`). El modo online usa Supabase Realtime (Broadcast + Presence, sin tablas). Se despliega en Vercel desde `main` (`vercel.json` redirige todo a `/`).

## Comandos

```sh
npm install
npm run dev                                   # vite en localhost:5173
npm test                                      # vitest run (jsdom), todos los tests
npm test -- src/utils/checks.test.js          # un solo archivo
npm test -- src/utils/encounter               # todos los que casen con el filtro
npm test -- -t "nombre del test"              # por nombre
npm run lint                                  # eslint
npm run build                                 # vite build → dist/
```

Online sin Supabase: añade `?transporte=local` a la URL (BroadcastChannel entre pestañas).

## Cómo trabajar barato

1. Lee este mapa primero y abre solo los archivos del área que vas a tocar.
2. Usa grep (nombre de función, campo o texto en español) antes de leer archivos enteros;
   los archivos grandes léelos por rangos (ver la tabla de abajo).
3. La cabecera de cada archivo de `src/utils` y `src/online` explica sus reglas y su
   formato de datos: con leer las primeras 20-40 líneas suele bastar.
4. Lanza solo los tests del área mientras trabajas y el conjunto completo + lint al final.

## Mapa por áreas

La lógica de juego son **funciones puras** en `src/utils` (los dados llegan como callback
`rollDie(sides)`, devuelven objetos nuevos y datos planos que se guardan con la partida).
Los componentes React solo llaman a esas funciones. `src/data` son tablas del SRD.

| Área | Archivos clave |
|---|---|
| Portada / landing | `src/App.jsx` (carga perezosa de `GameScreen` y modales), `components/Hero, Features, Faq, LiveTavernDemo…` |
| Pantalla de juego (orquestador) | `components/GameScreen.jsx` (migra la partida) → `components/TavernApp.jsx` (todo el estado y los handlers) → `components/game/GameLayout.jsx` |
| Estado de partida y guardado | `utils/campaignStorage.js` (`migrateCampaign`, guardar, exportar/importar JSON), `utils/campaignIndex.js` (lectura ligera para la portada), `utils/backupReminder.js`, `utils/saveSlots.js` |
| Cuenta y partidas en la nube | `online/supabaseClient.js` (cliente único y perezoso, compartido con las salas), `cloud/cloudAccount.js` (sesión: enlace mágico, contraseña, Google), `cloud/cloudSaves.js` (tabla, hash del contenido, `resolveSync`, enlaces `tavern_cloud_links`), `cloud/autoSync.js` (sube sola la partida ya enlazada), `cloud/useCloudSaves.js`, UI `components/cloud/CloudSaves.jsx` dentro de `CampaignsModal.jsx`; SQL en `supabase/migrations/` |
| Biblioteca de la cuenta | `library/library.js` (tabla `library_items`, `LIBRARY_KINDS`: `character`, `zone` y `board`; zonas y tableros son `editable` con `updateLibraryItem`; aventuras y criaturas serán tipos nuevos; `LIBRARY_LIMIT`), `library/characterTemplate.js` (plantilla = borrador del creador con versión, `draftFromTemplate` valida y migra), `library/zoneTemplate.js`, `library/boardTemplate.js`, `library/useLibrary.js`, UI `components/library/LibraryModal.jsx` (pestañas Personajes/Zonas/Tableros; desde la cuenta en `CloudSaves`), `ZoneEditor.jsx` y `WizardLibrary.jsx` (usar y guardar en `CharacterWizard`); SQL en `supabase/migrations/20261205000000_library_items.sql` y `20261206000000_library_zones_boards.sql` |
| Zonas y tableros propios | `utils/customZones.js` (zona de la Biblioteca → nodo del mundo con `node.zone` y `node.links`; `roadPairs`/`roadNeighbours` = caminos; conexiones pendientes), `utils/customBoard.js` (tablero propio: tamaño `BOARD_SIZES`, pincel `paintCell` con los obstáculos y terrenos de `battlemap.js`, `boardProblem`; copias en `campaign.boards`), `draftFromBoard` en `dmPrepLaunch.js`, editor = `DmFightSetup` con `mode='board'`, DM: pestaña «Biblioteca» de `DmPrepModal` y el selector «Tablero» de `DmFightSetup`; importar a la campaña con `utils/libraryImport.js` (`importZone`, `importZones`; UI `library/ZonePickerDialog.jsx` en `PartySetup` y el mapa); Duncan: `describeZonesForPrompt` (en `buildDMPrompt`, `zoneBoards`) y combate en el tablero de la zona (`boardOfNode`, `boardBattlefield`, `withBoardTraps`, `createBattleMap` con `layout`) |
| Duncan: prompt y respuesta | `utils/dmPrompt.js` (`buildDMPrompt`, `dmResponseSchema`, `parseDMReply`, limpiadores `clean*`), `utils/campaignMemory.js` (resumen corto en vez de la crónica entera) |
| Duncan: llamada y turno | `utils/gameEngine.js` (`generateDMResponse`: decide IA o motor local, tiradas, emboscadas, tiendas) |
| Cliente Gemini y fallback | `utils/geminiClient.js` (`GEMINI_MODELS = flash-latest → flash-lite-latest`; si un modelo da 503/cuota pasa al otro y recuerda el preferido un rato), `utils/geminiKeys.js` (claves en `localStorage` `tavern_gemini_keys`, rotación), `utils/sceneKeys.js` (qué claves usa cada escena online) |
| Motor local sin IA | `gameEngine.js` + `combatNarration.js`, `spellNarration.js`, `checkNarration.js`, `localQuests.js`, `localRecruit.js` |
| Combate | `utils/encounter.js` (motor completo), `utils/battlemap.js` (tablero 12×12: obstáculos y terreno difícil según el lugar, tamaños 1×1 a 4×4, movimiento, alcance, oportunidad, flanqueo, cobertura, bordes; `encounter.map`), `utils/battleAreas.js` (plantillas de conjuros de área y zonas que duran, `encounter.zones`; reutilizable para trampas del DM) con `data/spellAreas.js` (forma, tamaño y alcance de cada conjuro), UI `components/game/BattleMap.jsx`, `utils/enemyTactics.js` (IA local de los enemigos: objetivo, retirada, conjuros, moral), `data/monsterSpells.js` (conjuros de monstruos), `utils/combat.js` (ataques con arma), `utils/surprise.js` (sorpresa y emboscadas), `utils/loot.js`, `utils/combatSnapshots.js`, UI `components/game/CombatView.jsx`, `EncounterBuilder.jsx` |
| Simulador de combate | `utils/simulator.js`, `utils/simulatorAI.js` (costes en `AI_TUNING`), `components/simulator/` |
| Tiradas y CD | `utils/checks.js` (`DC_SCALE`, `clampDC`, `resolveCheck`, `LOCAL_DC_TABLE`, `CONTEXT_MODIFIERS`, `NPC_PROFILES`), `utils/dice.js`, dados 3D en `src/dice3d/` (three + cannon-es, carga perezosa) |
| Condiciones y heridas | `utils/conditions.js` (condiciones 2024, ventaja/desventaja, agotamiento), `data/monsterConditions.js`, `data/spellConditions.js`; miembros (brazos/piernas) en `utils/equipment.js` (`LIMB_IDS`, `setLimbStatus`) y heridas graves en `encounter.js` (`graveWound`) |
| Magia | `utils/spellcasting.js`, `data/spells*.js`, `components/game/SpellsTab.jsx`, `wizard/StepSpells.jsx` |
| Equipo y tiendas | `utils/equipment.js` (manos, armadura, CA), `utils/items.js` (precios, monedas, pociones), `utils/shops.js`, `data/weapons.js, armor.js, gear.js`, UI `EquipmentPanel.jsx`, `ShopModal.jsx` |
| Party y reclutas | `utils/party.js` (`MAX_PARTY = 4`, bolsa común, `resolveTargets`, `splitXp`), `utils/partyActions.js` (descansos, fin de combate, recompensas, rescate), `utils/recruit.js`, `localRecruit.js`, UI `PartyPanel.jsx`, `wizard/PartySetup.jsx` |
| Party separada | `utils/splitParty.js` (`party.startMode`, `party.split`, grupos con escena propia) |
| Misiones | `utils/quests.js` (topes de recompensa), `utils/localQuests.js`, UI `QuestJournal.jsx` |
| XP y niveles | `utils/leveling.js`, `utils/characterLevel.js`, `data/progression.js`, UI `LevelUpModal.jsx` |
| Creación de personaje | `utils/characterBuilder.js`, `data/srd.js`, `components/wizard/` |
| Zonas de inicio por origen | `utils/origins.js`, `data/startZones.js` |
| Mundos y mapa | `data/gameData.js` (`PRESET_WORLDS`, `PRESET_CHARACTERS`), `components/game/WorldMapPanel.jsx`, `components/WorldForgeModal.jsx`; viajes en `TavernApp.handleTravelToNode`; niebla de guerra y fichas de cada miembro en `utils/mapFog.js` (`world.knownNodeIds`) |
| Bestiario | `data/monsters.js`, `utils/bestiary.js` |
| Online (salas) | `src/online/`: `transport.js` (Supabase o local, `onlineConfig`), `session.js` (anfitrión e invitado sin React), `useOnlineRoom.js` (hooks), `room.js` (sala, asientos, votos, cola, chat), `protocol.js` (`sanitizeIntent`, `applyIntent`), `snapshot.js` (qué se comparte), `security.js` (firmas ECDSA, `assertNoSecrets`, `createRateLimiter`), `roomCode.js` (el código de sala es la huella de la clave del anfitrión), `hostSign.js` (firma de `welcome`/`state`/`notice` y comprobación en el invitado), `actions.js`, `newHero.js`, `ownChanges.js` |
| DM humano (fase 1: la mesa) | `utils/dmTable.js` (`campaign.dmTable`: notas, susurros, narración, tiradas sin CD), `online/dmRoom.js` (`room.mode = 'dm'`, peticiones al DM con enfriamiento `REQUEST_COOLDOWN_MS`), `online/whispers.js` (susurros cifrados al jugador y firmados por el anfitrión), UI `components/online/DmTableDrawer.jsx`, `DmRequests.jsx`; en `TavernApp` `humanDm` apaga a Duncan (`handleSendAction`) |
| DM humano (fase 2: tiradas y retoques) | `utils/dmRolls.js` (`dmTable.asks`: tiradas pedidas con CD, ventaja y resultado decidido `forced` que nunca sale del DM, `publicAsks`; tiradas secretas al registro privado `dmTable.log`), `utils/dmAdjust.js` (`applyDmAdjustment`: oro, PX, PG, estados, objetos; nunca estadísticas base), intención `rollAnswer` en `protocol.js`, sección `dmAsks` en `snapshot.js`, UI `components/online/DmRollsPanel.jsx`, `DmAdjustPanel.jsx` (dentro de `DmTableDrawer`) y `DmAsksBanner.jsx` (invitado) |
| DM humano (fase 3: combate y trampas) | `utils/dmCombat.js` (montar combate: `draftFight`, `placeInDraft`, `autoPlace`, `startDraft`; `moveEnemyByDm`; trampas fuera de combate `springTrapOutside`), sección «The fight of a human DM» al final de `encounter.js` (`encounter.dmControlled`, `dmEnemyAction`, `setDmControl`, `addReinforcements`, `removeEnemy`, `adjustEnemyHp`, `endFightByDm`, trampas ocultas `encounter.traps` con `placeTrap`/`trapOnHeroes`), `utils/traps.js` + `data/traps.js` (catálogo, eventos propios en `dmTable.events`), `utils/dmFightView.js` (`publicFight`: lo que ven los jugadores; sin importar el motor), UI `components/online/DmFightSetup.jsx`, `DmCombatView.jsx`, `DmTrapsPanel.jsx`, `TrapPicker.jsx` |
| DM humano (fase 4: preparación y Duncan ayudante) | `utils/dmPrep.js` (`dmTable.prepared`: encuentros preparados; ligero, sin bestiario), `preparedFromDraft`/`placeholderHeroes` en `dmCombat.js`, `utils/dmPrepLaunch.js` (`draftFromPrepared`, `preparedGroups`; carga el bestiario), `utils/dmAssistant.js` (`buildAssistPrompt`, `askDuncanHelp`), conjuros de las criaturas del DM en `encounter.js` (`dmEnemySpell`, `spells` de `dmEnemyChoices`), UI `components/online/DmPrepModal.jsx`, `DmAssistantPanel.jsx` (en `DmTableDrawer`), `DmFightSetup` con `mode='prepare'`/`prepared` |
| Préstamo de claves Gemini | `online/keyLending.js` (ECDH + AES-GCM cifrado al anfitrión, solo en memoria), `utils/sceneKeys.js`, UI `components/online/KeyLendingPanel.jsx` |
| Chat | Chat de jugadores en `online/room.js` + `components/online/RoomPanel.jsx` / `GuestTable.jsx`; narración en `components/game/StoryStream.jsx` |
| UI online | `components/online/` (`GuestTable.jsx` = pantalla del invitado, `HostRoomDrawer.jsx`, `JoinRoomModal.jsx`) |
| UI general | `components/game/lazyParts.js` (partes con carga bajo demanda), `RichText.jsx` + `utils/richText.js` (solo `**negrita**`/`*cursiva*`, sin HTML), `utils/audio.js`, `hooks/` |

## Archivos grandes (léelos por partes)

| Archivo | Líneas | Cómo leerlo |
|---|---|---|
| `src/data/monsters.js` | ~3280 | Un solo array `MONSTERS` (~350 criaturas). No lo leas: busca con grep `id: 'goblin` y abre ±40 líneas. Úsalo vía `utils/bestiary.js` (`getMonster`). |
| `src/components/TavernApp.jsx` | ~1950 | 1-380 estado, escenas y autoguardado · 381-705 `handleSendAction` (turno de Duncan) · 706-768 compañeros · 769-1002 combate (`startEncounter`, `handleCombatAction`, `handleFinishEncounter`) · 1003-1218 ataques, tiradas, conjuros, nivel, descanso · 1219-1352 tiendas, objetos, misiones, viajes · 1353-1685 sala online (`useHostRoom`, `runQueued`) · 1686-1714 escenas de party separada · 1715-fin JSX. |
| `src/utils/encounter.js` | ~1490 | 1-45 cabecera con las reglas · 142 `createEncounter` · 248-404 sorpresa y golpe inicial · 427 `normalizeEncounter` · 510-900 condiciones, concentración, daño, caer/levantarse · 944 `playerAction` / 986 `resolveHeroAction` · 1192-1410 turnos enemigos (objetivo, ataques, heridas graves, huida) · 1458 `runEnemyTurns` · 1472 `describeEncounterResult`. |
| `src/components/wizard/WizardSteps.jsx` | ~800 | Un componente por paso: `StepClass` 92, `StepBackground` 143, `StepSpecies` 194, `StepAbilities` 296, `StepSkills` 505, `StepIdentity` 596, `StepSummary` 707. |

Rondando 550-700 líneas: `dmPrompt.js`, `conditions.js`, `gameEngine.js`, `equipment.js`,
`checks.js`, `srd.js`, `progression.js`, `PartyPanel.jsx`, `CombatSimulator.jsx`.
Los números de línea son orientativos: confírmalos con grep.

## Reglas del juego ya decididas (no romper)

- **La IA narra, el juego decide.** Combate, daño, precios, oro, botín, recompensas de misión
  y XP los calcula el juego; Duncan solo los narra. Lo estructurado de su respuesta pasa por
  el esquema JSON y los `clean*` de `dmPrompt.js` antes de tocar la partida.
- **Oro común:** `party.gold` es la bolsa de todos; los miembros no guardan oro propio
  (`memberSheet` lo inyecta y `updateMember` lo devuelve a la bolsa). Céntimos con precisión 0,01 po.
- **A 0 PG, inconsciente, sin salvaciones de muerte:** condición `inconsciente` con duración
  `down`; los enemigos eligen otro objetivo; una curación o poción de un aliado lo despierta;
  si se gana, se levanta con 1 PG. Se pierde solo si caen todos, y entonces Duncan los rescata
  (mitad de PG, se queda con la mitad de la bolsa).
- **XP de combate repartida** entre los que estuvieron en la pelea (`encounter.heroIds`,
  inconscientes incluidos) con `splitXp`. **XP de escenas y misiones completa** para cada
  miembro (`storyXp` multiplica por el número de miembros antes de repartir).
- **Efectos de escena a varios miembros:** daño y curación llevan destinatarios
  (`damageTargets`/`healingTargets`, `"todos"` = `ALL_TARGETS`); sin lista válida, afecta a
  quien actúa (`resolveTargets`).
- **`controlledBy`** en cada miembro dice quién lo juega (`LOCAL_CONTROLLER = 'local'` offline,
  id de jugador online). Online, el anfitrión es la autoridad: comprueba con `applyIntent`
  que el jugador controla ese personaje y que es su turno.
- **CD según la situación:** Duncan fija la CD en el campo «prueba» (escala 5-30, `DC_SCALE`,
  por defecto 15) y **el juego tira** el d20 y compara (`resolveCheck`). Sin IA, el motor local
  usa `LOCAL_DC_TABLE` + `CONTEXT_MODIFIERS`. Las pruebas enfrentadas usan la ficha del
  bestiario o un `NPC_PROFILES`.
- **Turno 2024:** acción + acción adicional; beber o dar una poción es acción adicional.
- **Remedios (objetos que curan o protegen):** los objetos llevan `cures` (misma forma que el `cures` de los conjuros,
  `{ ids, count?, exhaustion? }`, la misma lógica `cureConditions`) o `grants` (un estado que dan); `applyCuringItem` en
  `items.js`. **Antídoto** (no SRD, 100 po, solo en el boticario) quita envenenado; **Antitoxina** (SRD, 50 po) no cura: da
  `antitoxina` (ventaja en salvaciones contra el veneno, `isPoisonSave`, hasta un descanso corto). Se usan desde la ficha
  (sobre uno mismo) y en combate como acción adicional con la acción `potion` (a un aliado, a su lado). Si no harían nada, no se gastan.
- **Tablero de combate:** casillas de 1,5 m; las criaturas Grandes ocupan 2×2, Enormes 3×3 y Gargantuescas 4×4; moverse es gratis (velocidad/1,5 casillas) y el terreno difícil cuesta el doble; Correr y Retirada son acciones; ataque de oportunidad al salir del alcance (los monstruos usan el `reach` de su ficha), flanqueo con ventaja, desventaja a distancia con un enemigo al lado o a largo alcance. Dar una poción exige estar al lado. Un combate guardado sin tablero recibe uno al cargar.
- **Tablero, fase 2:** solo los obstáculos dan cobertura (media +2 CA y salvación de DES, tres cuartos +5, total impide apuntar; los bajos, como mesas o barriles, media como mucho). Los conjuros de área se colocan en el tablero dentro de su alcance y afectan a todos los que estén dentro, aliados incluidos; los que duran (Rayo de Luna, Nube Aniquiladora…) dejan una zona que hiere a quien entre en ella por primera vez en un turno o acabe su turno dentro (una sola vez por turno y criatura) mientras dure la concentración. Las curaciones de toque (Curar Heridas, Regenerar; `TOUCH_HEALS`) exigen estar al lado del aliado. Un héroe en el borde puede salir del tablero (abandona el combate, con ataques de oportunidad); si se van todos los que siguen en pie, el combate acaba en huida. Un enemigo que huye por la moral (no el que se rinde) sigue en el tablero (`enemy.fleeing`) y en su turno corre (con Correr si hace falta) hacia el borde más cercano al que llegue, provocando ataques de oportunidad; sale por el borde como un héroe (`status: 'fled'`, misma PX), si cae por el camino está abatido, y acorralado se acerca lo que puede y Esquiva. Las que lleva el DM no huyen solas; sin tablero desaparece como antes.
- **Sorpresa:** los sorprendidos tiran iniciativa con desventaja; el golpe inicial del jugador
  se juega antes de la iniciativa y cuenta como su turno de la ronda 1. Emboscada del motor
  local al explorar: 8 % (`AMBUSH_CHANCE`), nunca dos seguidas.
- **Combate abierto = nada de fuera de combate:** desde que empieza hasta que se cierra («Volver a la crónica», también si ya se perdió) no se descansa, ni se pide a Duncan, ni se usan objetos o conjuros desde la ficha, ni se compra, viaja o cambia equipo fuera de la vista de combate (`utils/combatLock.js`).
- **Tiendas:** precios del SRD, se vende a la mitad; la IA solo abre la tienda.
- **Misiones:** recompensas fijadas al abrirlas con topes por nivel (`quests.js`); fallidas o
  abandonadas no pagan; el jugador solo puede abandonarlas.
- **Party de 1 a 4** (`MAX_PARTY`); descanso largo = una habitación por miembro.
- **DM humano:** una partida nueva empieza eligiendo quién dirige (`wizard/DirectorChoice.jsx`): con
  DM humano no se crea ningún personaje (grupo vacío, `dmCampaignStart`) y se va a abrir la sala; los
  personajes los crean los jugadores al entrar. En una campaña existente se elige al abrir la sala. Con DM no tiene
  personaje (el protocolo le niega `claim`/`act`/…), Duncan no se llama, no hay votaciones y todos
  empiezan juntos (un grupo separado se reúne donde elige el DM, `gatherParty`). Los jugadores piden
  viajar (`travelRequest`) y el DM acepta o rechaza. El personaje de un jugador desconectado espera,
  salvo que el DM lo lleve («Llevarlo yo», `room.dmHeld`; vuelve solo a su jugador). El mapa del DM no
  tiene niebla pero marca lo que los jugadores no han descubierto. Si el DM se desconecta, pausa.
- **DM humano, tiradas y retoques:** el DM pide tiradas (habilidad, característica o salvación) con CD y
  ventaja/desventaja; el jugador pulsa «Tirar» y el juego tira con su ficha. Si el DM decide el resultado,
  el juego elige al azar un valor del d20 que lo da con los modificadores (y el otro dado coherente con
  ventaja o desventaja; si ninguno sirve, 20/1 natural): el jugador ve una tirada normal y el campo
  `forced` nunca se comparte. Las tiradas secretas y los retoques van al registro privado del DM; los
  retoques se cuentan en la crónica salvo que el DM los haga en silencio. A 0 PG por un retoque, inconsciente
  hasta que lo curen.
- **DM humano, combate y trampas:** el DM monta el combate con criaturas del bestiario (`EncounterBuilder`), las coloca en
  casillas libres o «Colocar solos», marca las que lleva él y puede esconder trampas; nada llega a los jugadores hasta empezar.
  Las criaturas las mueve la IA salvo las que lleve el DM (`encounter.dmControlled`): su turno espera al DM (mover, una
  acción del bloque o Ataque múltiple, Correr, Retirada, terminar); devolverla en su turno sin haber hecho nada la deja actuar
  a la IA, si ya actuó termina el turno. Las que lleva el DM no hacen chequeos de moral. A mitad de combate: refuerzos (con su
  iniciativa; el turno en curso se conserva), quitar una criatura (sin PX), retocar sus PG, recolocarla y terminar el combate
  (victoria: el resto se retira y cuenta su PX; el grupo se retira; o tregua, `status: 'truce'`: nadie gana, sin PX ni botín, las
  criaturas que quedan se marchan vivas y los héroes siguen como estén, los caídos con 1 PG). Si cae todo el grupo, el rescate es el
  de siempre pero su texto no nombra a Duncan: el neutro o el que escriba el DM (`dmTable.rescueText`, `describeDmRescue`). Trampas ocultas: las pisan héroes y criaturas (la IA no
  las evita; las del DM, donde él las mueva), se paran en la casilla y queda a la vista ya saltada; un apresado se libera con
  su acción («Liberarse» para las del DM). Trampas y eventos (catálogo editable o personalizados guardados en la campaña)
  a uno o varios personajes con su salvación, en combate o fuera (fuera, solo duran los estados envenenado, cegado, asustado
  y ensordecido, hasta un descanso corto; un conjuro que los cure, como Restablecimiento Menor, también los quita, al lanzador
  o al aliado elegido, en combate tocándolo). Los jugadores no ven los PG de las criaturas (solo «Ileso»…«A punto de caer»), ni
  las trampas ocultas, ni quién lleva cada criatura (`publicFight`). Tiradas pedidas, secretas y retoques se pueden hacer
  también con un combate abierto. Al ganar, el DM elige quién se lleva los objetos del botín.
- **DM humano, preparación y Duncan ayudante:** el DM prepara antes de la sesión encuentros (criaturas con élites, tablero, colocación,
  trampas ocultas y las que lleva él; los héroes no se guardan) en `dmTable.prepared`, y trampas/eventos como eventos de la campaña
  (`dmTable.events`). «Lanzar» abre el montaje de la fase 3 ya relleno para retocar y empezar; «A todos» lanza una trampa preparada
  sobre el grupo. Sin personajes aún, se prepara para un grupo supuesto (número y nivel). Duncan está apagado salvo que el DM le pida
  ayuda (escena, PNJ, diálogo, encuentro, trampa, resumen) con su propia clave: la propuesta solo la ve el DM, que la edita y la publica
  como su narración o la pasa a sus notas; Duncan nunca decide ni actúa, y las notas del DM solo le llegan si el DM lo marca. Las
  criaturas que lleva el DM también lanzan sus conjuros (`data/monsterSpells.js`, con sus usos por combate; curar como acción adicional
  si el conjuro lo es; las áreas con plantilla se apuntan en el tablero).
- **DM humano, acciones de los jugadores:** como el DM no tiene personaje, cada jugador compra y vende
  (`trade`, `tradeAt` de `shops.js`; las tiendas del lugar van en la sección `shops` del snapshot), pide en
  la taberna (`drink`) y pasa objetos de su personaje a un compañero (`transfer`); el anfitrión lo comprueba
  y lo aplica. Los descansos los pide un jugador y el DM acepta o rechaza (`restRequest`, petición `rest`).
  Quién deja el grupo y abandonar misiones siguen siendo cosa del DM.
- **Seguridad de las salas:** el código de sala (10 caracteres, se enseña «K7RM2-Q8XPA») es la huella de la clave de
  firma del anfitrión (PBKDF2, `roomCode.js`); el anfitrión firma todo lo que manda a los jugadores y el invitado solo
  acepta lo firmado por la clave de ese código (`hostSign.js`), con contador contra repeticiones y un `welcome` por `hello`.
  Una sala guardada con código antiguo (6 caracteres) recibe el suyo nuevo al abrirse; «Cambiar código de sala» crea otra
  clave (la sala, los asientos y las identidades se quedan; el jugador conserva su identidad por nombre). Expulsar
  (`room.banned`, solo en el anfitrión) impide volver por id o por nombre. `hello` y `sync` pasan por el limitador; `sync`
  solo de conectados. Con DM humano el mundo se envía con `fogForPlayers` (`mapFog.js`): los lugares que nadie conoce
  van sin nombre ni descripción. Los canales siguen siendo públicos: quien tenga el código puede escuchar.
- **Cuenta opcional:** sin iniciar sesión todo funciona igual (navegador + JSON). Con sesión,
  el jugador sube a la nube las partidas que quiera; las ya subidas se actualizan solas
  (`autoSync.js`) solo si la copia de la nube sigue siendo la última que sincronizó ese
  navegador. Si las dos copias cambiaron, se enseñan las dos fechas y elige el jugador.
  La tabla tiene RLS: cada usuario solo ve y toca sus filas, y como mucho 20 partidas por cuenta (disparador en
  `supabase/migrations/`, `CLOUD_LIMIT` en `cloudSaves.js`; actualizar una que ya está siempre se puede). El SQL se aplica
  a mano en el panel. El inicio de sesión usa PKCE (`flowType: 'pkce'`): el enlace mágico o Google vuelven con `?code=…`,
  que solo sirve en el navegador que lo pidió.
- **Biblioteca (plantillas de personaje):** con sesión, el creador guarda el personaje terminado como plantilla («Guardar como
  plantilla en mi Biblioteca») y lo rellena desde una («Mi Biblioteca»), para revisarlo y confirmarlo. La plantilla es un MODELO:
  guarda el borrador del creador (`{ v, draft }`), no la ficha; equipo, PG y oro salen de las reglas al construirla, y nada de la
  campaña vuelve a la plantilla. Cada modo sigue con sus reglas: online viaja el borrador como siempre y el anfitrión lo valida,
  tira los dados y construye la ficha sin oro; en solitario se conservan las tiradas de la plantilla. Al cargar se valida y migra
  (`draftFromTemplate`); una plantilla de una versión más nueva se rechaza. Tabla `library_items` con RLS, `user_id` lo pone la
  base de datos, 64 KB por fila, 50 por tipo y cuenta (`LIBRARY_LIMIT`), nunca claves de Gemini (`containsSecret`).
- **Zonas y tableros de la Biblioteca:** una zona es nombre, descripción, terreno (`TERRAINS` del tablero), peligros, conexiones
  (a otra zona de la Biblioteca o a un lugar de un mundo, por nombre) y quizá un tablero propio. Un tablero se dibuja casilla a
  casilla solo con los obstáculos y terrenos difíciles que ya existen (uno por casilla; nunca un obstáculo sobre una criatura o
  una trampa), tamaño 8-16, con criaturas, trampas ocultas y las que lleva el DM (o sin criaturas), y solo se guarda si nadie queda
  encerrado. Los héroes empiezan abajo y salen por cualquier borde, como siempre. En una campaña todo es una COPIA
  (`campaign.boards`, nodos con `zone`): cambiar la Biblioteca no cambia la campaña. Una zona añadida no entra en la cadena de
  caminos del mundo: sus caminos son sus `links` (en los dos sentidos); una conexión a algo que no está en ese mundo queda
  pendiente (sin camino, no se inventa) y se convierte en camino sola si ese lugar o zona se añade después. El nombre no puede
  repetir el de otro lugar. Los jugadores de un DM humano solo ven nombre y descripción (`fogForPlayers` quita `zone`).
  El DM añade zonas («ya la conocen» o desconocida) y copia tableros desde «Preparado para la sesión»; al montar un combate en
  una zona con tablero, ese tablero sale elegido. Una zona se puede quitar del mundo (`removeZoneFromWorld`) solo si nadie del
  grupo está en ella (ni es el punto de reunión): sus caminos desaparecen, las conexiones de otras zonas hacia ella vuelven a
  quedar pendientes y su tablero copiado se queda en la campaña. Los peligros son solo texto; el inicio y la salida de los
  héroes no se configuran.
- **Zonas propias con Duncan:** el jugador (con sesión) las añade al crear la campaña (`PartySetup`) o después desde el mapa.
  Duncan recibe en el prompt la zona donde está la escena (descripción, terreno, peligros, solo sus caminos conocidos, si tiene
  tablero) y las otras zonas conocidas, con la orden de no contradecirlas ni inventar caminos; las desconocidas solo como «lugar
  cercano que no conocen» (como cualquier lugar) y las conexiones pendientes nunca. Nombrar una zona desconocida solo la
  descubre si un camino la une a un lugar conocido (`mentionedNodes`). Un combate en una zona usa su terreno y, si tiene tablero,
  sus casillas tal cual y sus trampas ocultas (ocultas también a los jugadores, `withoutHiddenTraps`); las criaturas las elige Duncan.
  Desde el mapa también se quita una zona propia (mismas condiciones que con DM).
- **Claves de Gemini en el navegador:** solo `tavern_gemini_keys` (lista); el antiguo `tavern_gemini_key` se lee si no hay
  lista y se borra al guardarla. En Ajustes (y al cerrar sesión, si se marca) se pueden borrar todas (`clearStoredGeminiKeys`).
  Prestar una clave avisa de que el anfitrión puede verla.
- **Cabeceras de Vercel:** `vercel.json` manda CSP (solo scripts propios; conecta con Gemini, `*.supabase.co` https/wss y
  Google Fonts), anti-iframe y demás; `src/securityHeaders.test.js` lo comprueba. Un origen nuevo hay que añadirlo a la CSP.

## Convenciones

- Tests junto al código: `foo.js` → `foo.test.js` en la misma carpeta (vitest + jsdom).
  Casi todo se prueba sobre las funciones puras de `utils/` y `online/`.
- Lógica nueva en funciones puras de `utils/` (dados por `rollDie`), no en estado de React.
  `TavernApp.jsx` solo conecta. Cada archivo empieza con un comentario que explica sus reglas
  y su formato de datos: mantenlo al día.
- Comentarios e identificadores en inglés; **todo texto visible para el jugador en español**
  (de España). Ids de datos en inglés, nombres en español.
- Material del SRD 5.2.1 lleva la nota de licencia CC-BY-4.0 en la cabecera del archivo.
- Las partidas antiguas deben seguir cargando: un campo nuevo necesita su `normalize*` y
  pasar por `migrateCampaign` (`campaignStorage.js`).
- Variables de entorno: solo `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (ver
  `.env.example`; en local `.env.local`). Vite las mete **al compilar**: cambiarlas en Vercel
  exige redesplegar. Son públicas (clave anon, nunca `service_role`). Sin ellas el juego
  funciona sin el botón de sala online y sin cuenta.
- **Nunca se suben claves de Gemini** (ni a git, ni a la sala, ni a la partida). Cada jugador
  pone la suya en el navegador; `snapshot.js` no las incluye y `security.js` bloquea cualquier
  mensaje que las contenga.
- Carga perezosa: lo que no hace falta en la portada va con `lazy`/`lazyWithPreload`; no
  importes el motor de juego desde componentes de la portada.
