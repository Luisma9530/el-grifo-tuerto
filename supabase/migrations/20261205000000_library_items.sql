-- La Biblioteca de la cuenta (opcional, solo con sesión). Ver src/library/library.js.
-- Hoy guarda plantillas de personaje (kind = 'character'); más adelante, zonas,
-- tableros, aventuras y criaturas: cada tipo nuevo se añade a la lista de `kind`
-- (library_items_kind) con otra migración, sin rehacer la tabla.
--
-- Cada usuario solo puede leer y escribir sus propias filas (Row Level Security),
-- user_id lo pone la base de datos (auth.uid()), como mucho 64 KB por fila y como
-- mucho 50 elementos de cada tipo por cuenta (el disparador de abajo).
--
-- Ejecútalo una vez en Supabase → SQL Editor. Se puede volver a ejecutar sin romper nada.

create table if not exists public.library_items (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         uuid        not null default gen_random_uuid(),
  kind       text        not null,
  name       text        not null check (char_length(name) between 1 and 80),
  summary    jsonb       not null default '{}'::jsonb,
  data       jsonb       not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint library_items_kind check (kind in ('character')),
  -- Tope de tamaño por fila (una plantilla de personaje ocupa unos 2 KB; el juego no sube más de 32 KB)
  constraint library_items_data_size check (pg_column_size(data) <= 64 * 1024),
  constraint library_items_summary_size check (pg_column_size(summary) <= 4 * 1024)
);

create index if not exists library_items_user_kind_idx
  on public.library_items (user_id, kind, updated_at desc);

alter table public.library_items enable row level security;

drop policy if exists "library_items_select_own" on public.library_items;
create policy "library_items_select_own" on public.library_items
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "library_items_insert_own" on public.library_items;
create policy "library_items_insert_own" on public.library_items
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "library_items_update_own" on public.library_items;
create policy "library_items_update_own" on public.library_items
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "library_items_delete_own" on public.library_items;
create policy "library_items_delete_own" on public.library_items
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Sin sesión (rol anon) no hay acceso; con sesión, solo lo que dejan las políticas
revoke all on public.library_items from anon;
grant select, insert, update, delete on public.library_items to authenticated;

-- El dueño lo pone siempre la base de datos (aunque alguien mande otro user_id),
-- y como mucho 50 elementos de cada tipo por cuenta (LIBRARY_LIMIT en src/library/library.js).
-- Cambiar el tipo de un elemento cuenta como uno nuevo de ese tipo.
create or replace function public.library_items_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.user_id := auth.uid();
  if new.user_id is null then
    raise exception 'library_items: hace falta iniciar sesión' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    new.updated_at := now();
    if new.kind = old.kind then
      return new;
    end if;
  end if;
  -- Two saves at once from the same account must not both slip past the count
  perform pg_advisory_xact_lock(hashtext('library_items:' || new.user_id::text));
  if exists (select 1 from public.library_items l where l.user_id = new.user_id and l.id = new.id and l.kind = new.kind) then
    return new; -- an upsert of an item already there
  end if;
  if (select count(*) from public.library_items l where l.user_id = new.user_id and l.kind = new.kind) >= 50 then
    raise exception 'library_items_limit: como mucho 50 elementos de cada tipo por cuenta'
      using errcode = 'P0001', hint = 'Borra alguno de tu Biblioteca para guardar más.';
  end if;
  return new;
end;
$$;

drop trigger if exists library_items_guard on public.library_items;
create trigger library_items_guard
  before insert or update on public.library_items
  for each row execute function public.library_items_guard();
