-- La Biblioteca guarda también zonas (kind = 'zone') y tableros de combate (kind = 'board').
-- Ver src/library/library.js, src/library/zoneTemplate.js y src/library/boardTemplate.js.
--
-- Solo cambia la lista de tipos permitidos: la tabla, sus políticas (RLS), el tope de
-- 64 KB por fila y el de 50 elementos de cada tipo por cuenta (el disparador
-- library_items_guard cuenta por tipo) siguen igual. Un tablero de 16×16 con todas sus
-- casillas pintadas, 120 criaturas colocadas y 20 trampas ocupa unos 19 KB; el juego no sube más de 32 KB.
--
-- Ejecútalo una vez en Supabase → SQL Editor, después de 20261205000000_library_items.sql.
-- Se puede volver a ejecutar sin romper nada.

alter table public.library_items drop constraint if exists library_items_kind;
alter table public.library_items
  add constraint library_items_kind check (kind in ('character', 'zone', 'board'));
