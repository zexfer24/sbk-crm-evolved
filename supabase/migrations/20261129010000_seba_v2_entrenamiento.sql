-- ============================================================================
-- Tablero «Entrenamiento» de Control IA (T4 de «Seba v2 entrena 48 h en la
-- sombra», 29/11/2026)
--
-- Qué resuelve. Seba v2 va a entrenar 48 h en sombra y el operador quiere ver,
-- con números y no a ojo, si la revisión AUTOMÁTICA de cada borrador (T3: la
-- clave `contexto.autorrevision`) va mejorando o no. Esta migración pone lo que
-- el tablero necesita en la base:
--
--   1. `agent_settings.entrenamiento_inicio` y `entrenamiento_reinicios`: cuándo
--      empezó el entrenamiento y cada vez que se reinició el conteo. Los escribe
--      el panel con un supervisor/admin: la política `agent_settings_update`
--      (20260820050000) ya exige `is_supervisor_or_admin()` y `agent_settings_
--      select` deja leer a cualquier agente; no hace falta política nueva.
--   2. `seba_entrenamiento_corridas`: dónde guardan los scripts el RESUMEN de
--      cada corrida (reproducción de turnos pasados y autorrevisión). Sin texto
--      de clientes: solo conteos, tasas y costo. La escribe `service_role`; se
--      lee SOLO por la RPC (RLS habilitada sin políticas y `revoke` explícito:
--      un `select` de `authenticated` da error de permiso, no 0 filas).
--   3. `sombra_entrenamiento(p_desde)`: agrega los borradores de sombra por su
--      revisión automática y trae lo que el tablero pinta (por hora, por regla,
--      últimos con falla o duda, instantes de las fallas para que el CLIENTE
--      calcule su ventana, revisiones humanas, última corrida de cada tipo,
--      gasto y tope).
--
-- Qué cuenta como borrador «de búsqueda». Un borrador con
-- `contexto->'autorrevision'` objeto y `veredicto` en {limpio, dudoso, falla,
-- no_aplica}; es «de búsqueda» si el veredicto NO es `no_aplica`. Los borradores
-- sin la clave (anteriores a T3), con un `autorrevision` que no es un objeto o
-- con un veredicto fuera de esos cuatro valores NO cuentan: no inventamos un
-- veredicto que la revisión no dio. Un `hallazgos` que no sea un arreglo se
-- trata como sin hallazgos (el borrador cuenta, sin reglas).
--
-- Por qué `security definer` y no `invoker`: `agent_shadow_drafts` y
-- `shadow_reviews` llevan una política por fila con `is_supervisor_or_admin()`
-- (una llamada a función POR FILA: la trampa de 20260921030000). Con definer el
-- rol se comprueba UNA vez al entrar —igual que `sombra_resumen`
-- (20261117020000)—; quien no es supervisor/admin recibe 42501. Lleva los DOS
-- revokes (el EXECUTE de fábrica a PUBLIC y el del `alter default privileges`
-- de Supabase a anon/authenticated) más el `grant` a quien la llama, y se
-- autoverifica contra el catálogo real. Medida como `authenticated`, no como
-- postgres (ver `supabase/tests/seba_v2_entrenamiento.sql`).
--
-- `p_desde` se acota a 7 días atrás: un `p_desde` de 1970 no debe leer la tabla
-- entera.
--
-- ESTA MIGRACIÓN SE APLICA DENTRO DE UNA SOLA TRANSACCIÓN --
-- `psql -1 -v ON_ERROR_STOP=1` -- `set local lock_timeout` fuera de una
-- transacción es un NO-OP silencioso (falla cerrado abajo).
--
-- Idempotente: se puede aplicar dos veces sin fallar.
-- ============================================================================
set local lock_timeout = '5s';

do $$
begin
  if current_setting('lock_timeout') in ('0', '0ms') then
    raise exception 'Esta migración se aplica dentro de una transacción (psql -1 -v ON_ERROR_STOP=1): sin ella, set local lock_timeout es un no-op y el DDL correría sin límite de espera.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Inicio y reinicios del entrenamiento
-- ---------------------------------------------------------------------------
alter table public.agent_settings
  add column if not exists entrenamiento_inicio timestamptz;
alter table public.agent_settings
  add column if not exists entrenamiento_reinicios timestamptz[] not null default '{}';

comment on column public.agent_settings.entrenamiento_inicio is
  'Cuándo empezó el entrenamiento de Seba v2 en sombra (tablero «Entrenamiento» de Control IA). null = todavía no empezó. Lo escribe el panel con un supervisor/admin (agent_settings_update).';
comment on column public.agent_settings.entrenamiento_reinicios is
  'Cada vez que se reinició el conteo del entrenamiento (el tablero los marca sobre la curva). Lo escribe el panel con un supervisor/admin.';

-- ---------------------------------------------------------------------------
-- 2. Resumen de cada corrida de los scripts de entrenamiento
-- ---------------------------------------------------------------------------
create table if not exists public.seba_entrenamiento_corridas (
  id uuid primary key default gen_random_uuid(),
  tipo text not null
    constraint seba_entrenamiento_corridas_tipo_check check (tipo in ('reproduccion', 'autorrevision')),
  created_at timestamptz not null default now(),
  resumen jsonb not null
    constraint seba_entrenamiento_corridas_resumen_object check (jsonb_typeof(resumen) = 'object'),
  costo_usd numeric(10,4)
);

comment on table public.seba_entrenamiento_corridas is
  'Resumen de cada corrida de los scripts de entrenamiento de Seba v2 (reproducción de turnos y autorrevisión): conteos, tasas y costo. SIN texto de clientes. Lo escribe service_role; se lee solo por sombra_entrenamiento().';

create index if not exists seba_entrenamiento_corridas_tipo_idx
  on public.seba_entrenamiento_corridas (tipo, created_at desc);

-- RLS habilitada SIN políticas y sin grants a la app: la única puerta de lectura
-- es la RPC `security definer`. El `alter default privileges` de Supabase le da
-- ALL a anon/authenticated/service_role a toda tabla nueva de `public`, por eso
-- el revoke explícito.
alter table public.seba_entrenamiento_corridas enable row level security;
revoke all on public.seba_entrenamiento_corridas from public;
revoke all on public.seba_entrenamiento_corridas from anon, authenticated;
grant select, insert on public.seba_entrenamiento_corridas to service_role;

-- ---------------------------------------------------------------------------
-- 3. sombra_entrenamiento(p_desde)
-- ---------------------------------------------------------------------------
create or replace function public.sombra_entrenamiento(p_desde timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
set plan_cache_mode = force_custom_plan
as $$
declare
  v_desde timestamptz;
  v_resultado jsonb;
begin
  -- El chequeo de rol, UNA sola vez (ver la cabecera): sin él, `security
  -- definer` le abriría los borradores y las revisiones a cualquier sesión.
  if not public.is_supervisor_or_admin() then
    raise exception 'solo supervisor o admin' using errcode = '42501';
  end if;

  v_desde := greatest(coalesce(p_desde, now() - interval '7 days'), now() - interval '7 days');

  with base as (
    -- Un borrador con su revisión automática válida. Los demás (sin la clave,
    -- con un autorrevision que no es un objeto o con un veredicto desconocido)
    -- no entran. Cada lectura de `contexto` se comprueba con jsonb_typeof.
    select
      x.id,
      x.conversation_id,
      x.created_at,
      x.ar,
      x.ar ->> 'veredicto' as veredicto
    from (
      select
        d.id,
        d.conversation_id,
        d.created_at,
        case
          when jsonb_typeof(d.contexto) = 'object'
           and jsonb_typeof(d.contexto -> 'autorrevision') = 'object'
           and jsonb_typeof(d.contexto -> 'autorrevision' -> 'veredicto') = 'string'
           and (d.contexto -> 'autorrevision' ->> 'veredicto') in ('limpio', 'dudoso', 'falla', 'no_aplica')
          then d.contexto -> 'autorrevision'
        end as ar
      from public.agent_shadow_drafts d
      where d.created_at >= v_desde
    ) x
    where x.ar is not null
  ),
  hallazgos as (
    -- Los hallazgos desplegados: solo objetos con regla de texto y tipo falla/dudoso.
    select
      b.id,
      h ->> 'regla' as regla,
      h ->> 'tipo'  as tipo
    from base b
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(b.ar -> 'hallazgos') = 'array' then b.ar -> 'hallazgos' else '[]'::jsonb end
    ) as h
    where jsonb_typeof(h) = 'object'
      and jsonb_typeof(h -> 'regla') = 'string'
      and jsonb_typeof(h -> 'tipo') = 'string'
      and (h ->> 'tipo') in ('falla', 'dudoso')
  )
  select jsonb_build_object(
    'inicio', (select s.entrenamiento_inicio from public.agent_settings s where s.id),
    'reinicios', (select coalesce(to_jsonb(s.entrenamiento_reinicios), '[]'::jsonb) from public.agent_settings s where s.id),
    'por_hora', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'hora', ph.hora,
        'busqueda', ph.busqueda,
        'limpio', ph.limpio,
        'dudoso', ph.dudoso,
        'falla', ph.falla
      ) order by ph.hora), '[]'::jsonb)
      from (
        select
          date_trunc('hour', b.created_at, 'UTC') as hora,
          count(*) filter (where b.veredicto <> 'no_aplica') as busqueda,
          count(*) filter (where b.veredicto = 'limpio') as limpio,
          count(*) filter (where b.veredicto = 'dudoso') as dudoso,
          count(*) filter (where b.veredicto = 'falla') as falla
        from base b
        group by 1
      ) ph
    ),
    'por_regla', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'regla', pr.regla, 'tipo', pr.tipo, 'n', pr.n
      ) order by pr.n desc, pr.regla, pr.tipo), '[]'::jsonb)
      from (
        select h.regla, h.tipo, count(*) as n
        from hallazgos h
        group by h.regla, h.tipo
      ) pr
    ),
    'ultimos', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', u.id,
        'conversation_id', u.conversation_id,
        'created_at', u.created_at,
        'veredicto', u.veredicto,
        'reglas', u.reglas
      ) order by u.created_at desc, u.id), '[]'::jsonb)
      from (
        select
          b.id, b.conversation_id, b.created_at, b.veredicto,
          (select coalesce(jsonb_agg(r.regla order by r.regla), '[]'::jsonb)
             from (select distinct h.regla from hallazgos h where h.id = b.id) r) as reglas
        from base b
        where b.veredicto in ('falla', 'dudoso')
        order by b.created_at desc, b.id
        limit 50
      ) u
    ),
    'fallas_at', (
      select coalesce(jsonb_agg(b.created_at order by b.created_at), '[]'::jsonb)
      from base b
      where b.veredicto = 'falla'
    ),
    'humanas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'draft_id', b.id,
        'draft_created_at', b.created_at,
        'reviewed_at', r.reviewed_at,
        'veredicto', r.veredicto,
        'error_tipo', r.error_tipo
      ) order by r.reviewed_at, b.id), '[]'::jsonb)
      from base b
      join public.shadow_reviews r on r.draft_id = b.id
      where b.veredicto <> 'no_aplica'
    ),
    'corridas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'tipo', c.tipo,
        'created_at', c.created_at,
        'resumen', c.resumen,
        'costo_usd', c.costo_usd
      ) order by c.tipo), '[]'::jsonb)
      from (
        select distinct on (k.tipo) k.tipo, k.created_at, k.resumen, k.costo_usd
        from public.seba_entrenamiento_corridas k
        order by k.tipo, k.created_at desc
      ) c
    ),
    'gasto_hoy', round(public.shadow_spend_today(), 6),
    'tope_diario', (select s.shadow_daily_cap_usd from public.agent_settings s where s.id)
  ) into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.sombra_entrenamiento(timestamptz) is
  'Tablero «Entrenamiento» de Control IA (T4, 29/11/2026): agrega los borradores de sombra desde p_desde (acotado a 7 días) por su revisión automática (contexto.autorrevision, T3): por hora, por regla, últimos 50 con falla o duda, instantes de las fallas, revisiones humanas de los borradores de búsqueda, última corrida de cada tipo, gasto de hoy y tope. Los borradores sin la clave no cuentan. Solo supervisor/admin (42501).';

revoke execute on function public.sombra_entrenamiento(timestamptz) from public;
revoke execute on function public.sombra_entrenamiento(timestamptz) from anon, authenticated;
grant execute on function public.sombra_entrenamiento(timestamptz) to authenticated, service_role;

-- Autoverificación contra el catálogo real (no contra este archivo).
do $$
declare
  f constant text := 'public.sombra_entrenamiento(timestamptz)';
  t constant text := 'public.seba_entrenamiento_corridas';
  v_definer boolean;
begin
  select p.prosecdef into v_definer from pg_proc p where p.oid = f::regprocedure;
  if v_definer is distinct from true then
    raise exception '20261129010000: % no quedó security definer.', f;
  end if;
  if has_function_privilege('anon', f, 'execute') then
    raise exception '20261129010000: anon todavía puede ejecutar % -- faltó uno de los dos revokes.', f;
  end if;
  if not has_function_privilege('authenticated', f, 'execute') then
    raise exception '20261129010000: authenticated no puede ejecutar % y la llama el navegador.', f;
  end if;
  if not has_function_privilege('service_role', f, 'execute') then
    raise exception '20261129010000: service_role no puede ejecutar %.', f;
  end if;
  if has_table_privilege('anon', t, 'select') or has_table_privilege('authenticated', t, 'select') then
    raise exception '20261129010000: anon o authenticated todavía pueden leer % -- solo se lee por la RPC.', t;
  end if;
  if not (has_table_privilege('service_role', t, 'select') and has_table_privilege('service_role', t, 'insert')) then
    raise exception '20261129010000: service_role no puede leer y escribir %.', t;
  end if;
end $$;

-- Sin esto PostgREST sigue sirviendo el esquema cacheado y la RPC y las
-- columnas nuevas dan 404/400 hasta que alguien lo recargue a mano.
notify pgrst, 'reload schema';
