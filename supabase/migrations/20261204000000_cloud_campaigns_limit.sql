-- Tope de partidas en la nube por cuenta (20). Ver src/cloud/cloudSaves.js (CLOUD_LIMIT).
-- Sin él, cualquiera con una cuenta podría llenar la base de datos llamando a la API.
-- Ejecútalo una vez en Supabase → SQL Editor, después de 20261201000000_cloud_campaigns.sql.
-- Se puede volver a ejecutar sin romper nada.
--
-- El juego sube con `upsert` (insert … on conflict do update): el disparador
-- BEFORE INSERT salta también cuando la fila ya existe y acabará en update, así
-- que una partida que ya está en la nube siempre se puede actualizar. Solo se
-- rechaza una partida nueva cuando la cuenta ya tiene 20.

create or replace function public.cloud_campaigns_enforce_limit()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Two uploads at once from the same account must not both slip past the count
  perform pg_advisory_xact_lock(hashtext('cloud_campaigns:' || new.user_id::text));
  if exists (select 1 from public.cloud_campaigns c where c.user_id = new.user_id and c.id = new.id) then
    return new; -- an update of a campaign already in the cloud
  end if;
  if (select count(*) from public.cloud_campaigns c where c.user_id = new.user_id) >= 20 then
    raise exception 'cloud_campaigns_limit: como mucho 20 partidas por cuenta'
      using errcode = 'P0001', hint = 'Borra alguna partida de la nube para subir más.';
  end if;
  return new;
end;
$$;

drop trigger if exists cloud_campaigns_limit on public.cloud_campaigns;
create trigger cloud_campaigns_limit
  before insert on public.cloud_campaigns
  for each row execute function public.cloud_campaigns_enforce_limit();
