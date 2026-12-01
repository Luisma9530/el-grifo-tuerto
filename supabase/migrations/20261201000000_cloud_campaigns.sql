-- Partidas en la nube (opcional, solo con cuenta). Ver src/cloud/cloudSaves.js.
-- Cada usuario solo puede leer y escribir sus propias filas (Row Level Security).
-- Ejecútalo una vez en Supabase → SQL Editor. Se puede volver a ejecutar sin romper nada.

create table if not exists public.cloud_campaigns (
  user_id      uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id           text        not null check (char_length(id) between 1 and 100),
  title        text        not null default '' check (char_length(title) <= 200),
  summary      jsonb       not null default '{}'::jsonb,
  data         jsonb       not null,
  content_hash text        not null check (char_length(content_hash) = 64),
  updated_at   timestamptz not null,            -- fecha de la partida (su updatedAt)
  uploaded_at  timestamptz not null default now(),
  primary key (user_id, id),
  -- Tope de tamaño por partida (el juego no sube más de 4 MB)
  constraint cloud_campaigns_data_size check (pg_column_size(data) <= 5 * 1024 * 1024)
);

create index if not exists cloud_campaigns_user_updated_idx
  on public.cloud_campaigns (user_id, updated_at desc);

alter table public.cloud_campaigns enable row level security;

drop policy if exists "cloud_campaigns_select_own" on public.cloud_campaigns;
create policy "cloud_campaigns_select_own" on public.cloud_campaigns
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "cloud_campaigns_insert_own" on public.cloud_campaigns;
create policy "cloud_campaigns_insert_own" on public.cloud_campaigns
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "cloud_campaigns_update_own" on public.cloud_campaigns;
create policy "cloud_campaigns_update_own" on public.cloud_campaigns
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "cloud_campaigns_delete_own" on public.cloud_campaigns;
create policy "cloud_campaigns_delete_own" on public.cloud_campaigns
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Sin sesión (rol anon) no hay acceso; con sesión, solo lo que dejan las políticas
revoke all on public.cloud_campaigns from anon;
grant select, insert, update, delete on public.cloud_campaigns to authenticated;
