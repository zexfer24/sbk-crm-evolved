-- La sesión vence desde la última interacción registrada en el CRM, por
-- session_id. GoTrue puede renovar tokens sin actualizar este reloj.
set local lock_timeout = '5s';

alter table public.acceso_config
  add column inactividad_minutos integer not null default 30 check (inactividad_minutos between 1 and 720),
  add column inactividad_desde timestamptz not null default statement_timestamp();

-- Las sesiones existentes arrancan con el instante de la migración. Para
-- las nuevas, el inicio es created_at de GoTrue. Solo se registra una fila
-- cuando hay una interacción o al fijar el vencimiento antes de cambiar el plazo.
create table public.acceso_inactividad_sesiones (
  session_id uuid primary key references auth.sessions (id) on delete cascade,
  ultima_actividad_en timestamptz not null,
  vencida_en timestamptz
);

alter table public.acceso_inactividad_sesiones enable row level security;
revoke all on table public.acceso_inactividad_sesiones from public, anon, authenticated, service_role;

create function liminal.acceso_sesion_id()
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when claim ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then claim::uuid
  end
  from (select coalesce(auth.jwt() ->> 'session_id', nullif(current_setting('request.jwt.claim.session_id', true), '')) as claim) c;
$$;

revoke execute on function liminal.acceso_sesion_id() from public, anon, authenticated, service_role;

create function liminal.acceso_vencimiento(p_uid uuid, p_sid uuid)
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(i.vencida_en,
    greatest(i.ultima_actividad_en, s.created_at, c.inactividad_desde) + make_interval(mins => c.inactividad_minutos))
  from auth.sessions s
  cross join public.acceso_config c
  left join public.acceso_inactividad_sesiones i on i.session_id = s.id
  where c.id = 1 and s.id = p_sid and s.user_id = p_uid;
$$;

revoke execute on function liminal.acceso_vencimiento(uuid, uuid) from public, anon, authenticated, service_role;

create function liminal.acceso_fin_sesion(p_uid uuid, p_sid uuid)
returns text
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_vence timestamptz := liminal.acceso_vencimiento(p_uid, p_sid);
begin
  if v_vence <= statement_timestamp() then
    return 'sesion_inactiva';
  end if;
  -- Un JWT de GoTrue con exp puede seguir firmado tras borrar auth.sessions.
  -- Las comprobaciones SQL internas sin JWT de GoTrue mantienen su contrato.
  if p_uid is not null and auth.jwt() ->> 'exp' is not null and v_vence is null then
    return 'sesion_cerrada';
  end if;
  return null;
end;
$$;

revoke execute on function liminal.acceso_fin_sesion(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.acceso_ok()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_sid uuid := liminal.acceso_sesion_id();
begin
  v_uid := auth.uid();

  if exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = v_uid) then
    -- D6: el bloqueo rige aunque la exigencia esté apagada.
    return false;
  end if;
  if public.acceso_token_cerrado() or liminal.acceso_fin_sesion(v_uid, v_sid) is not null then
    -- Las tres causas de cierre rigen también con la exigencia apagada.
    return false;
  end if;
  if not coalesce((select c.exigir from public.acceso_config c where c.id = 1), false) then
    return true;
  end if;
  if v_uid is null or v_sid is null then
    -- Sin sesión o con un session_id mal formado: no entra, nunca excepción.
    return false;
  end if;

  return exists (
    select 1
      from public.acceso_sesiones s
      join public.acceso_equipos e on e.id = s.equipo_id
     where s.session_id = v_sid
       and s.agent_id = v_uid
       and s.valido_hasta > now()
       and e.estado = 'aprobado'
  );
end;
$$;

comment on function public.acceso_ok() is
  'Comprueba bloqueo, contraseña, sesión de Auth e inactividad. Con exigencia encendida, requiere vinculación vigente a un equipo aprobado. Las políticas por fila reutilizan acceso_rol().';

-- Los dos revokes por firma y el grant. `anon` también: `agents_update_self` no
-- lleva cláusula TO (corre `TO public`) y la evalúa con los privilegios del rol
-- que consulta, como las tres funciones de acceso (ver permisos-funciones).
revoke execute on function public.acceso_ok() from public;
revoke execute on function public.acceso_ok() from anon, authenticated;
grant execute on function public.acceso_ok() to anon, authenticated, service_role;

create or replace function public.es_seguridad()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_jwt jsonb := auth.jwt();
begin
  if v_uid is null or v_jwt is null then
    return false;
  end if;
  if not exists (select 1 from public.agents a where a.id = v_uid and a.role = 'seguridad') then
    return false;
  end if;
  if public.acceso_token_cerrado()
     or liminal.acceso_fin_sesion(v_uid, liminal.acceso_sesion_id()) is not null then
    return false;
  end if;
  if v_jwt ->> 'aal' is distinct from 'aal2' then
    return false;
  end if;
  if jsonb_typeof(v_jwt -> 'amr') is distinct from 'array' then
    return false;
  end if;
  -- El CASE evita que el cast corra sobre un timestamp que no es número:
  -- Postgres no garantiza el orden de evaluación de un AND.
  return exists (
    select 1
      from jsonb_array_elements(v_jwt -> 'amr') m
     where jsonb_typeof(m) = 'object'
       and m ->> 'method' = 'totp'
       and case
             when (m ->> 'timestamp') ~ '^[0-9]+(\.[0-9]+)?$'
               then (m ->> 'timestamp')::numeric > extract(epoch from now()) - 12 * 3600
             else false
           end
  );
end;
$$;

comment on function public.es_seguridad() is
  'Exige una sesión vigente de Seguridad con aal2 y TOTP de menos de 12 horas. Puerta de las RPC del panel.';

revoke execute on function public.es_seguridad() from public;
revoke execute on function public.es_seguridad() from anon, authenticated;
grant execute on function public.es_seguridad() to authenticated, service_role;

create or replace function public.estado_de_acceso()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sid uuid := liminal.acceso_sesion_id();
  v_estado jsonb := public.acceso_estado_de(v_uid, v_sid);
  v_fin text;
begin
  -- Los bloqueos de cuenta y los cambios de clave conservan su motivo.
  if v_estado ->> 'motivo' = 'cuenta_bloqueada' or v_estado ->> 'rol' is null then
    return v_estado;
  end if;
  if public.acceso_token_cerrado() then
    v_fin := 'sesion_cerrada';
  else
    v_fin := liminal.acceso_fin_sesion(v_uid, v_sid);
  end if;
  if v_fin is not null then
    return v_estado || jsonb_build_object('permitido', false, 'motivo', v_fin, 'codigo', null, 'valido_hasta', null);
  end if;
  return v_estado;
end;
$$;

comment on function public.estado_de_acceso() is
  '{agent_id, session_id, rol, exigir, permitido, motivo, codigo, valido_hasta} de la sesión actual (2/12/2026). Es también la fuente del session_id ya verificado por PostgREST. motivo: ok | sin_equipo | pendiente | revocado | movil | vencido | cuenta_bloqueada | sesion_de_otro_equipo | demasiados_pendientes | sesion_cerrada | sesion_inactiva.';

revoke execute on function public.estado_de_acceso() from public;
revoke execute on function public.estado_de_acceso() from anon, authenticated;
grant execute on function public.estado_de_acceso() to authenticated, service_role;

-- Solo Seguridad tiene esta excepción de equipo para leer su propia fila.
-- Usa el estado de la sesión, que incorpora el vencimiento y el cambio de clave.
alter policy agents_select_self on public.agents
  using (case
    when id is distinct from auth.uid() then false
    when role = 'seguridad' then (public.estado_de_acceso() ->> 'permitido')::boolean
    else public.acceso_ok()
  end);

create or replace function public.acceso_panel()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_resultado jsonb;
begin
  if not public.es_seguridad() then
    raise exception 'Solo la cuenta de seguridad, con su segundo factor vigente, puede ver este panel.'
      using errcode = 'insufficient_privilege';
  end if;

  select jsonb_build_object(
    'exigir', coalesce((select c.exigir from public.acceso_config c where c.id = 1), false),
    'exigir_cambiado_en', (select c.cambiado_en from public.acceso_config c where c.id = 1),
    'inactividad_minutos', (select c.inactividad_minutos from public.acceso_config c where c.id = 1),

    -- D11: quién entró en los últimos 7 días desde un equipo NO aprobado. La
    -- actividad es la de la sesión (`valido_hasta` es la última vinculación + 12 h).
    'sin_equipo_7d', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'nombre', a.display_name) order by a.display_name, a.id)
        from public.agents a
       where a.role <> 'seguridad'
         and not exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = a.id)
         and exists (
           select 1
             from public.acceso_sesiones s
             join public.acceso_equipos e on e.id = s.equipo_id
            where s.agent_id = a.id
              and e.estado <> 'aprobado'
              and s.valido_hasta > now() - interval '7 days'
         )
    ), '[]'::jsonb),

    'pendientes', coalesce((
      select jsonb_agg(
               (to_jsonb(e) - 'llave_publica')
               || jsonb_build_object('pedido_por_nombre', ap.display_name, 'ultimo_agente_nombre', au.display_name)
               order by e.creado_en desc, e.id)
        from (select * from public.acceso_equipos where estado = 'pendiente' order by creado_en desc, id limit 200) e
        left join public.agents ap on ap.id = e.pedido_por
        left join public.agents au on au.id = e.ultimo_agente
    ), '[]'::jsonb),

    'equipos', coalesce((
      select jsonb_agg(
               (to_jsonb(e) - 'llave_publica')
               || jsonb_build_object(
                    'pedido_por_nombre', ap.display_name,
                    'ultimo_agente_nombre', au.display_name,
                    'aprobado_por_nombre', aa.display_name)
               order by e.estado, e.nombre, e.id)
        from (select * from public.acceso_equipos where estado in ('aprobado', 'revocado') limit 500) e
        left join public.agents ap on ap.id = e.pedido_por
        left join public.agents au on au.id = e.ultimo_agente
        left join public.agents aa on aa.id = e.aprobado_por
    ), '[]'::jsonb),

    'cuentas', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', a.id,
                 'nombre', a.display_name,
                 'rol', a.role,
                 'en_reparto', a.is_active,
                 'bloqueada', exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = a.id),
                 'chats_abiertos', (
                   select count(*) from public.conversations c
                    where c.assigned_agent_id = a.id and c.status <> 'closed'))
               order by a.display_name, a.id)
        from public.agents a
    ), '[]'::jsonb),

    'eventos', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', ev.id,
                 'en', ev.en,
                 'actor', ev.actor,
                 'actor_nombre', aa.display_name,
                 'accion', ev.accion,
                 'equipo_id', ev.equipo_id,
                 'equipo_nombre', eq.nombre,
                 'agent_id', ev.agent_id,
                 'agent_nombre', ag.display_name,
                 'detalle', ev.detalle)
               order by ev.en desc, ev.id desc)
        -- T8: los 100 más nuevos que NO son equipo_nuevo más los 20 más nuevos que
        -- sí. Quien pida equipos nuevos una y otra vez (hasta 10 por día por
        -- persona) no puede empujar fuera de las 100 filas lo que importa:
        -- aprobar, revocar, bloquear, cambios de clave.
        from (
          (select * from public.acceso_eventos where accion <> 'equipo_nuevo' order by en desc, id desc limit 100)
          union all
          (select * from public.acceso_eventos where accion = 'equipo_nuevo' order by en desc, id desc limit 20)
        ) ev
        left join public.agents aa on aa.id = ev.actor
        left join public.agents ag on ag.id = ev.agent_id
        left join public.acceso_equipos eq on eq.id = ev.equipo_id
    ), '[]'::jsonb)
  ) into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.acceso_panel() is
  'Todo lo que pinta /seguridad en una sola llamada (2/12/2026). Solo es_seguridad(). Claves: exigir, exigir_cambiado_en, inactividad_minutos, sin_equipo_7d [{id,nombre}], pendientes [equipo + pedido_por_nombre/ultimo_agente_nombre], equipos [equipo + los tres nombres; aprobados y revocados], cuentas [{id,nombre,rol,en_reparto,bloqueada,chats_abiertos}], eventos (los 100 más nuevos que no son equipo_nuevo + los 20 más nuevos que sí, con nombres). Nunca devuelve llave_publica.';

revoke execute on function public.acceso_panel() from public;
revoke execute on function public.acceso_panel() from anon, authenticated;
grant execute on function public.acceso_panel() to authenticated, service_role;

create function public.acceso_inactividad(p_actividad boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_sid uuid := liminal.acceso_sesion_id();
  v_minutos integer;
  v_ahora timestamptz;
  v_vence timestamptz;
begin
  if v_uid is null or v_sid is null or public.acceso_token_cerrado()
     or not exists (select 1 from public.agents a where a.id = v_uid)
     or exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = v_uid) then
    raise exception 'La sesión no permite registrar actividad.' using errcode = '42501';
  end if;

  -- La política y las interacciones comparten este orden de bloqueo. La
  -- consulta de una pestaña espera una interacción concurrente de su sesión,
  -- de modo que no cierre por un plazo que otra pestaña acaba de extender.
  select c.inactividad_minutos into strict v_minutos
    from public.acceso_config c where c.id = 1 for share;
  perform pg_advisory_xact_lock(hashtextextended('acceso:inactividad:' || v_sid::text, 0));

  perform 1 from auth.sessions s where s.id = v_sid and s.user_id = v_uid for key share;
  if not found then
    raise exception 'La sesión ya no está disponible.' using errcode = '42501';
  end if;

  v_vence := liminal.acceso_vencimiento(v_uid, v_sid);
  v_ahora := clock_timestamp();

  if p_actividad and v_vence > v_ahora then
    insert into public.acceso_inactividad_sesiones (session_id, ultima_actividad_en)
    values (v_sid, v_ahora)
    on conflict (session_id) do update set ultima_actividad_en = excluded.ultima_actividad_en;
    v_vence := v_ahora + make_interval(mins => v_minutos);
  end if;

  return jsonb_build_object('vence_en', v_vence, 'ahora', v_ahora, 'vencida', v_vence <= v_ahora);
end;
$$;

revoke execute on function public.acceso_inactividad(boolean) from public;
revoke execute on function public.acceso_inactividad(boolean) from anon, authenticated;
grant execute on function public.acceso_inactividad(boolean) to authenticated;

create function public.acceso_cambiar_inactividad(p_minutos integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antes integer;
  v_desde timestamptz;
  v_ahora timestamptz;
begin
  if not public.es_seguridad() then
    raise exception 'Solo Seguridad, con el segundo factor vigente, puede cambiar el tiempo de inactividad.' using errcode = '42501';
  end if;
  if p_minutos is null or p_minutos not between 1 and 720 then
    raise exception 'Indica un tiempo de inactividad entre 1 y 720 minutos.' using errcode = '22023';
  end if;

  select c.inactividad_minutos, c.inactividad_desde into strict v_antes, v_desde
    from public.acceso_config c where c.id = 1 for update;
  if not public.es_seguridad() then
    raise exception 'La sesión de Seguridad ya no está vigente.' using errcode = '42501';
  end if;
  if p_minutos <> v_antes then
    v_ahora := clock_timestamp();

    -- Fija el cierre con el plazo que estaba vigente antes de ampliarlo.
    -- Incluye sesiones que ningún navegador alcanzó a consultar. Las que
    -- siguen activas pasan a usar el nuevo plazo desde su última interacción.
    if p_minutos > v_antes then
      insert into public.acceso_inactividad_sesiones (session_id, ultima_actividad_en, vencida_en)
      select s.id, actividad.en, actividad.en + make_interval(mins => v_antes)
      from auth.sessions s
      join public.agents a on a.id = s.user_id
      left join public.acceso_inactividad_sesiones i on i.session_id = s.id
      cross join lateral (select greatest(i.ultima_actividad_en, s.created_at, v_desde) as en) actividad
      where i.vencida_en is null and actividad.en + make_interval(mins => v_antes) <= v_ahora
      for key share of s
      on conflict (session_id) do update set vencida_en = excluded.vencida_en;
    end if;

    update public.acceso_config set inactividad_minutos = p_minutos where id = 1;
    insert into public.acceso_eventos (actor, accion, detalle)
    values (auth.uid(), 'inactividad_cambiar', jsonb_build_object('antes', v_antes, 'minutos', p_minutos));
  end if;
  return jsonb_build_object('minutos', p_minutos);
end;
$$;

revoke execute on function public.acceso_cambiar_inactividad(integer) from public;
revoke execute on function public.acceso_cambiar_inactividad(integer) from anon, authenticated;
grant execute on function public.acceso_cambiar_inactividad(integer) to authenticated;

do $$
declare
  firma regprocedure;
begin
  foreach firma in array array[
    'public.acceso_inactividad(boolean)'::regprocedure,
    'public.acceso_cambiar_inactividad(integer)'::regprocedure
  ] loop
    if not (select p.prosecdef from pg_proc p where p.oid = firma)
       or has_function_privilege('anon', firma, 'EXECUTE')
       or not has_function_privilege('authenticated', firma, 'EXECUTE') then
      raise exception 'Permisos inesperados en %', firma;
    end if;
  end loop;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.acceso_inactividad_sesiones'::regclass)
     or has_table_privilege('authenticated', 'public.acceso_inactividad_sesiones', 'SELECT, INSERT, UPDATE, DELETE')
     or has_table_privilege('anon', 'public.acceso_inactividad_sesiones', 'SELECT, INSERT, UPDATE, DELETE')
     or (select c.inactividad_minutos from public.acceso_config c where c.id = 1) is distinct from 30 then
    raise exception 'No se instaló la configuración inicial de inactividad con sus permisos.';
  end if;
end;
$$;
