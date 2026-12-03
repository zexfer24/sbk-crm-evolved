-- ============================================================================
-- El CRM solo abre en las computadoras del negocio (2/12/2026, plan
-- docs/planes/2026-12-02-acceso-por-equipo.md, T1).
--
-- Contexto: los dueños desconfían de que un asesor que se vaya siga entrando
-- al CRM. El navegador le habla directo a Supabase (46 archivos usan el cliente
-- de navegador), así que un candado en las páginas se salta con la contraseña
-- y `curl`: el candado va en la BASE.
--
-- Medido el 2/12/2026: las 114 políticas de RLS pasan por tres funciones
-- (`is_agent`, `is_supervisor_or_admin`, `can_read_inventory`); las únicas dos
-- tablas que no las usan son las políticas de la fila propia de `agents`
-- (`agents_select_self`, `agents_update_self`). Esta migración mete UNA
-- pregunta nueva, `acceso_ok()`, en esas cinco puertas y no toca ninguna otra
-- política.
--
--   1. `acceso_ok()` (D1): ¿esta sesión puede entrar? Cuenta bloqueada -> no.
--      Exigencia apagada -> sí (nace APAGADA, modo observación: el acceso de
--      las cuentas actuales no cambia). Encendida -> solo con una sesión
--      vinculada a un equipo `aprobado` y vigente (`valido_hasta`).
--      Costo medido por el orquestador con 300.000 mensajes: recordar solo el
--      permiso dejaba las consultas de la bandeja 25-37 % más lentas (descartado);
--      recordar el ROL junto con el permiso (`acceso_rol()`, que las tres
--      funciones de acceso comparan) deja el seq scan de `messages` en 0,9 s,
--      7 veces menos que antes de la migración. La memoria vive en dos ajustes
--      locales a la transacción (`sbk.acceso_clave` = los claims completos,
--      `sbk.acceso_valor` = el rol o '') y no sobrevive a ella (tercer argumento
--      de `set_config` = true). Con la memoria, un cambio de rol o del estado del
--      equipo hecho dentro de la MISMA transacción no se ve con los mismos
--      claims; cambiar de sesión sí (la clave cambia): lo que hace Realtime con
--      cada suscriptor. `acceso_ok()` queda como chequeo directo, sin memoria,
--      solo para las dos políticas de la fila propia de `agents`.
--   2. Rol nuevo `seguridad` (D2-D4): entra desde cualquier equipo y ve SOLO
--      `/seguridad`. Ni chats, ni clientes, ni ventas, ni inventario:
--      `is_agent()`, `is_supervisor_or_admin()` y `can_read_inventory()` lo
--      excluyen. Exige TOTP (`aal2` y un `totp` en `amr` de menos de 12 h) en
--      la base, no solo en la pantalla (`es_seguridad()`). Nadie desde el CRM,
--      ni un admin, puede tocar su fila ni otorgar el rol: solo `service_role`.
--   3. Seis tablas `acceso_*`: RLS activa, SIN políticas, `revoke all` a
--      `public`/`anon`/`authenticated`, grant solo a `service_role`. Se leen y
--      escriben por las RPC de abajo.
--   4. Panel (solo `es_seguridad()`, 42501 al resto): aprobar, renombrar y
--      revocar equipos, encender la exigencia (D11: nunca sin al menos un
--      equipo aprobado) y bloquear cuentas (D6: rige aunque la exigencia esté
--      apagada; `is_active = false` y los chats abiertos se desasignan, y cada
--      uno deja su traspaso por el trigger de `conversations`).
--   5. Contraseñas (D15): un trigger sobre `auth.users` rechaza cualquier
--      cambio de `encrypted_password` sin un permiso de 1 minuto y un solo uso
--      que solo da `acceso_autorizar_cuenta` (una sesión de seguridad con
--      `aal2`, o `service_role`). Rige desde que existe la primera cuenta
--      `seguridad`. No depende del interruptor de equipos.
--   6. `agents`: `agents_role_check` admite `seguridad`; `handle_new_agent()`
--      lo reconoce y nace con `is_active = false`; `enforce_agents_role_guard()`
--      pasa a mirar TODA la fila (hoy solo `role, id, areas`): `agents_update_
--      by_supervisor` dejaría cambiarle a una cuenta `seguridad` el nombre o
--      `is_active`, y D17 prohíbe a todo `authenticated` cambiar un
--      `display_name`.
--
-- RPC y forma de lo que devuelven (T2-T5 trabajan contra esto):
--
--   estado_de_acceso() -- authenticated, service_role. La fuente del
--     `session_id` ya verificado por PostgREST. jsonb:
--       {agent_id, session_id, rol, exigir, permitido, motivo, codigo, valido_hasta}
--     `motivo` en: ok | sin_equipo | pendiente | revocado | movil | vencido |
--     cuenta_bloqueada | sesion_de_otro_equipo | demasiados_pendientes |
--     sesion_cerrada (T8: la contraseña cambió después de emitirse el token).
--     Con la exigencia apagada `permitido` es true pero `motivo` y `codigo` dicen la
--     situación REAL del equipo. `codigo` solo si el equipo no está aprobado
--     (6 caracteres sin guion; el guion lo pone la interfaz). El rol
--     `seguridad` da ok/permitido (no necesita equipo), salvo cuenta
--     bloqueada. Una persona sin fila en `agents`: permitido false, sin_equipo.
--   vincular_equipo(p_session_id uuid, p_agent_id uuid, p_huella text,
--     p_llave jsonb, p_tipo text, p_navegador text, p_sistema text, p_ip text)
--     -- SOLO service_role. Devuelve la misma forma que estado_de_acceso().
--   acceso_panel() -- es_seguridad(). jsonb con EXACTAMENTE estas claves:
--       exigir (bool), exigir_cambiado_en (timestamptz),
--       sin_equipo_7d [{id, nombre}],
--       pendientes  [{id, huella, codigo, tipo, estado, nombre, navegador,
--                     sistema, pedido_por, pedido_por_nombre, creado_en,
--                     visto_en, ultima_ip, ultimo_agente, ultimo_agente_nombre}],
--       equipos     [las mismas claves + aprobado_por, aprobado_por_nombre,
--                    aprobado_en, revocado_en; estado aprobado o revocado],
--       cuentas     [{id, nombre, rol, en_reparto, bloqueada, chats_abiertos}],
--       eventos     [{id, en, actor, actor_nombre, accion, equipo_id,
--                     equipo_nombre, agent_id, agent_nombre, detalle}] (los 100 más
--                     nuevos que NO son equipo_nuevo + los 20 más nuevos que sí)
--   acceso_aprobar_equipo(p_equipo_id uuid, p_nombre text) -> jsonb (la fila
--     del equipo sin la llave pública)
--   acceso_renombrar_equipo(p_equipo_id uuid, p_nombre text) -> jsonb
--   acceso_revocar_equipo(p_equipo_id uuid) -> jsonb
--   acceso_exigir(p_exigir boolean) -> jsonb {exigir, cambiado_en}
--   acceso_bloquear_cuenta(p_agent_id uuid, p_bloquear boolean)
--     -> jsonb {agent_id, bloqueada, chats_desasignados}
--   acceso_autorizar_cuenta(p_agent_id uuid, p_nombre boolean, p_clave boolean)
--     -> jsonb {agent_id, campos, vence_en}
--   Errores de permiso: errcode 42501 y mensaje en español; destino
--   inexistente P0002; entrada inválida 22023; D11 (exigir sin equipos) P0001.
--
--   7. Cierres de la revisión de seguridad y del recorrido en navegador (T8,
--      2/12/2026; la migración no estaba aplicada en ningún servidor, así que se
--      editó aquí y no en una migración nueva):
--        · `acceso_claves_cambiadas` + `acceso_token_cerrado()`: cambiar una
--          contraseña corta TAMBIÉN el token ya emitido (antes seguía leyendo
--          hasta 1 h y `vincular_equipo` lo renovaba). Cierra `acceso_ok()`,
--          `es_seguridad()`, la excepción de `agents_select_self` y deja el
--          motivo `sesion_cerrada` en `estado_de_acceso()`.
--        · `vincular_equipo`: una cuenta bloqueada no registra nada; tope de 10
--          equipos nuevos por persona cada 24 h; un equipo APROBADO que se
--          presenta como móvil ya no pierde su aprobación (solo se corta esa
--          sesión).
--        · `acceso_panel`: el historial no deja que `equipo_nuevo` empuje fuera
--          las acciones que importan.
--        · D17 cubre también `agents.full_name`.
--        · `notes_update/delete`, `ai_lessons_update/delete` y `stickers_delete`
--          exigen `is_agent()`: su rama «lo creé yo» ya no abre una sesión sin
--          equipo.
--
-- ESTA MIGRACIÓN SE APLICA DENTRO DE UNA SOLA TRANSACCIÓN --
-- `psql -1 -v ON_ERROR_STOP=1` -- mismo motivo que las anteriores: `set local
-- lock_timeout` fuera de una transacción es un NO-OP silencioso. Toca `agents`,
-- que `is_agent()` lee en TODAS las políticas: sin tope de espera, un lock
-- largo congelaría el CRM entero.
--
-- BEGIN/COMMIT PROPIOS Y TODOS LOS BLOQUEOS AL INICIO (2/12/2026, revisión
-- del plan, hallazgo F1; mismo patrón que `20260916010000` y `20260917010000`).
-- Hasta esa revisión el archivo tomaba ACCESS EXCLUSIVE de `agents` en la
-- sección 1 y recién al final tocaba `auth.users` (dos triggers) y `notes`,
-- `ai_lessons` y `stickers` (cinco políticas): una consulta en vuelo que lee
-- `notes` y DESPUÉS `agents` (`is_agent()` está en las políticas de casi todo)
-- queda esperando `agents` mientras la migración, ya dueña de `agents`, espera
-- `notes`: interbloqueo. Reproducido contra la base local con dos sesiones
-- (una `begin; select … from notes; pg_sleep(3); select … from agents;` y la
-- migración vieja con `psql -1`): `deadlock detected`, y la víctima la elige
-- Postgres, o sea que puede ser la consulta del negocio o la migración.
-- Ahora todos los `lock table` van PRIMERO, en un orden fijo (notes,
-- ai_lessons, stickers, auth.users, agents) y cada uno en el modo que sus
-- sentencias posteriores necesitan: pedir uno más débil y subirlo después es el
-- mismo interbloqueo con otra forma (medido: `drop policy` y `drop trigger`
-- suben solos a ACCESS EXCLUSIVE). `lock table` exige un bloque de transacción
-- real, que la CLI de Supabase NO abre sola; de ahí el `begin;` explícito y el
-- `commit;` del final. Con `psql -1` salen dos WARNING inofensivos ("already a
-- transaction in progress" y "no transaction in progress"). Consecuencia: ya
-- no hace falta `-1` para que `set local lock_timeout` valga (el `begin;` lo
-- abre), pero se sigue recomendando para que un error deje TODO en reversa.
--
-- Idempotente: se puede aplicar dos veces sin fallar.
-- ============================================================================
begin;

set local lock_timeout = '5s';

-- Guarda contra el no-op silencioso de `set local` (hallazgo 10, revisión
-- `/code-review high` del 19/9/2026): falla cerrado si algo lo dejó en 0.
do $$
begin
  if current_setting('lock_timeout') in ('0', '0ms') then
    raise exception 'Esta migración se aplica dentro de una transacción (psql -1 -v ON_ERROR_STOP=1): sin ella, set local lock_timeout es un no-op y el DDL correría sin límite de espera.';
  end if;
end $$;

-- Bloqueos, en este orden y no en otro (mismo orden en `acceso-revertir.sql`):
--  · `notes`, `ai_lessons`, `stickers`: ACCESS EXCLUSIVE, porque `drop policy`
--    lo exige (la sección 13 las reemplaza).
--  · `auth.users`: SHARE ROW EXCLUSIVE, lo que pide `create or replace
--    trigger` (sección 12). A propósito SIN `drop trigger if exists` antes:
--    ese `drop` sube a ACCESS EXCLUSIVE y frenaría todos los inicios de sesión
--    y lecturas de `auth.users` mientras la transacción siga abierta. En
--    producción esto corre como `postgres`, que NO es dueño de `auth.users`
--    (lo es `supabase_auth_admin`) pero sí tiene el privilegio para este lock
--    y para crear los triggers: comprobado en local como `postgres`.
--  · `agents`: ACCESS EXCLUSIVE (`alter table … drop constraint`, `drop
--    policy`, `drop trigger`). Va ÚLTIMO a propósito: así la migración nunca
--    sostiene `agents` mientras espera otra tabla, que es el ciclo de arriba.
-- Las tablas `acceso_*` son nuevas: nadie más las toca todavía.
lock table public.notes in access exclusive mode;
lock table public.ai_lessons in access exclusive mode;
lock table public.stickers in access exclusive mode;
lock table auth.users in share row exclusive mode;
lock table public.agents in access exclusive mode;

-- ---------------------------------------------------------------------------
-- 1. agents.role admite 'seguridad'
-- ---------------------------------------------------------------------------
alter table public.agents drop constraint if exists agents_role_check;
alter table public.agents
  add constraint agents_role_check
  check (role in ('agent', 'supervisor', 'admin', 'caja', 'seguridad'));

-- ---------------------------------------------------------------------------
-- 2. Las siete tablas. RLS activa SIN políticas; solo service_role las toca
--    directo, el resto pasa por las RPC `security definer` de abajo.
-- ---------------------------------------------------------------------------
create table if not exists public.acceso_config (
  id int primary key check (id = 1),
  exigir boolean not null default false,
  cambiado_en timestamptz not null default now(),
  cambiado_por uuid references public.agents (id) on delete set null
);

-- La fila única. Nace APAGADA: la migración no cambia el acceso de nadie.
insert into public.acceso_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.acceso_equipos (
  id uuid primary key default gen_random_uuid(),
  -- Thumbprint RFC 7638 (SHA-256, base64url) de la llave pública del navegador.
  huella text not null unique,
  llave_publica jsonb not null,
  -- 6 caracteres de un alfabeto sin ambiguos (sin 0/O ni 1/I/L), sin guion.
  codigo text not null unique,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobado', 'revocado')),
  tipo text not null default 'computadora' check (tipo in ('computadora', 'movil')),
  nombre text,
  navegador text,
  sistema text,
  pedido_por uuid references public.agents (id) on delete set null,
  aprobado_por uuid references public.agents (id) on delete set null,
  aprobado_en timestamptz,
  revocado_en timestamptz,
  creado_en timestamptz not null default now(),
  visto_en timestamptz,
  ultima_ip text,
  -- La última persona que usó este equipo (no el User-Agent: eso es navegador/sistema).
  ultimo_agente uuid references public.agents (id) on delete set null,
  constraint acceso_equipos_codigo_forma check (codigo ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$'),
  -- D9: un teléfono o tableta nunca queda aprobado, también a nivel de tabla.
  constraint acceso_equipos_movil_no_aprobado check (not (tipo = 'movil' and estado = 'aprobado')),
  constraint acceso_equipos_aprobado_con_nombre check (estado <> 'aprobado' or nullif(btrim(nombre), '') is not null)
);

create index if not exists acceso_equipos_pedido_por_estado_idx
  on public.acceso_equipos (pedido_por, estado);

create table if not exists public.acceso_sesiones (
  session_id uuid primary key,
  equipo_id uuid not null references public.acceso_equipos (id) on delete cascade,
  agent_id uuid not null references public.agents (id) on delete cascade,
  valido_hasta timestamptz not null
);

create index if not exists acceso_sesiones_equipo_idx on public.acceso_sesiones (equipo_id);
create index if not exists acceso_sesiones_agent_idx on public.acceso_sesiones (agent_id);
create index if not exists acceso_sesiones_valido_hasta_idx on public.acceso_sesiones (valido_hasta);

-- D8: una sesión queda atada al PRIMER equipo que la vinculó y nunca cambia de
-- equipo ni de dueño. Security invoker: no necesita privilegios.
create or replace function public.acceso_sesion_inmutable()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.equipo_id is distinct from old.equipo_id then
    raise exception 'Una sesión no cambia de equipo (public.acceso_sesiones.equipo_id).'
      using errcode = 'insufficient_privilege';
  end if;
  if new.agent_id is distinct from old.agent_id then
    raise exception 'Una sesión no cambia de dueño (public.acceso_sesiones.agent_id).'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

drop trigger if exists acceso_sesion_inmutable on public.acceso_sesiones;
create trigger acceso_sesion_inmutable
  before update on public.acceso_sesiones
  for each row execute function public.acceso_sesion_inmutable();

create table if not exists public.acceso_cuentas_bloqueadas (
  agent_id uuid primary key references public.agents (id) on delete cascade,
  bloqueada_en timestamptz not null default now(),
  bloqueada_por uuid references public.agents (id) on delete set null
);

create table if not exists public.acceso_permisos_clave (
  agent_id uuid primary key references public.agents (id) on delete cascade,
  vence_en timestamptz not null
);

-- El historial NO lleva llaves foráneas en actor/agent_id/equipo_id: es una
-- bitácora, tiene que sobrevivir al borrado de la cuenta o del equipo.
create table if not exists public.acceso_eventos (
  id bigint generated always as identity primary key,
  en timestamptz not null default now(),
  actor uuid,
  accion text not null,
  equipo_id uuid,
  agent_id uuid,
  detalle jsonb not null default '{}'::jsonb
);

create index if not exists acceso_eventos_en_idx on public.acceso_eventos (en desc, id desc);

-- T8 (2/12/2026): cuándo cambió por última vez la contraseña de cada cuenta. La
-- llena un trigger sobre `auth.users` (sección 12) y la lee `acceso_token_cerrado()`.
-- Medido en navegador: tras cambiar la clave desde /seguridad, GoTrue borra las
-- sesiones pero el access token ya emitido seguía valiendo hasta 1 h, y la
-- pantalla abierta siguió leyendo 75 s. Una fila por cuenta (el último cambio);
-- se borra con la cuenta.
create table if not exists public.acceso_claves_cambiadas (
  agent_id uuid primary key references public.agents (id) on delete cascade,
  cambiada_en timestamptz not null
);

-- RLS activa y sin ninguna política; `revoke all` EXPLÍCITO (el `alter default
-- privileges` de Supabase en `public` le da ALL a anon/authenticated/service_role
-- a toda tabla nueva); grant solo a service_role.
alter table public.acceso_config enable row level security;
alter table public.acceso_equipos enable row level security;
alter table public.acceso_sesiones enable row level security;
alter table public.acceso_cuentas_bloqueadas enable row level security;
alter table public.acceso_permisos_clave enable row level security;
alter table public.acceso_eventos enable row level security;
alter table public.acceso_claves_cambiadas enable row level security;

revoke all on table public.acceso_config from public, anon, authenticated;
revoke all on table public.acceso_equipos from public, anon, authenticated;
revoke all on table public.acceso_sesiones from public, anon, authenticated;
revoke all on table public.acceso_cuentas_bloqueadas from public, anon, authenticated;
revoke all on table public.acceso_permisos_clave from public, anon, authenticated;
revoke all on table public.acceso_eventos from public, anon, authenticated;
revoke all on table public.acceso_claves_cambiadas from public, anon, authenticated;
revoke all on sequence public.acceso_eventos_id_seq from public, anon, authenticated;

grant select, insert, update, delete on table public.acceso_config to service_role;
grant select, insert, update, delete on table public.acceso_equipos to service_role;
grant select, insert, update, delete on table public.acceso_sesiones to service_role;
grant select, insert, update, delete on table public.acceso_cuentas_bloqueadas to service_role;
grant select, insert, update, delete on table public.acceso_permisos_clave to service_role;
grant select, insert, update, delete on table public.acceso_eventos to service_role;
grant select, insert, update, delete on table public.acceso_claves_cambiadas to service_role;
grant usage, select on sequence public.acceso_eventos_id_seq to service_role;

-- ---------------------------------------------------------------------------
-- 3. acceso_ok() y acceso_rol(): la pregunta que meten las cinco puertas
-- ---------------------------------------------------------------------------
-- Dos funciones, UNA sola memoria. Security definer para leer las tablas
-- `acceso_*` sin permiso propio. Ninguna es `parallel safe` (la memoria usa
-- set_config): se deja el default (unsafe) a propósito.
--
-- `acceso_ok()` es el chequeo DIRECTO, sin memoria: la usan solo las políticas
-- de la fila propia de `agents` (`agents_select_self`/`agents_update_self`),
-- que tocan UNA fila por consulta.
--
-- `acceso_rol()` es la que pagan las 114 políticas que pasan por `is_agent()`,
-- `is_supervisor_or_admin()` y `can_read_inventory()`: se evalúa POR FILA. Con
-- 300.000 mensajes (medido por el orquestador, 2/12/2026) una memoria que solo
-- guardaba el permiso dejaba las consultas de la bandeja 25-37 % más lentas y
-- el seq scan de `messages` de 6,7 a 8,9 s, porque cada fila seguía leyendo
-- `agents` para saber el rol. Recordar el ROL junto con el permiso lo deja en
-- 0,9 s. Devuelve el rol de `auth.uid()` si tiene acceso, o '' (jamás null)
-- si no hay fila en `agents` o `acceso_ok()` es false; quien la llama lista los
-- roles permitidos, no los excluidos.
--
-- La clave de la memoria incluye TODO lo que `auth.uid()`/`auth.jwt()` leen
-- (los claims completos y los ajustes viejos `request.jwt.claim*`), no solo el
-- `sub`: dos sesiones del mismo usuario (otro `session_id`) tienen resultados
-- distintos. Con claims vacíos NO se recuerda nada (un SQL sin sesión, como las
-- migraciones o un script, no comparte resultado con nadie). La memoria vive
-- lo que la transacción (`set_config(..., true)`).
--
-- CONSECUENCIA ACEPTADA: dentro de la MISMA transacción y con los MISMOS
-- claims, un cambio de `agents.role`, del estado del equipo, de un bloqueo o de
-- `acceso_config.exigir` no se ve en la segunda consulta. En la app cada
-- petición PostgREST es su propia transacción con sus claims, así que nada lo
-- nota; ningún trigger ni función del repo cambia el rol y lo vuelve a
-- consultar en la misma transacción (los únicos escritores de `agents.role` son
-- `handle_new_agent` —un INSERT— y los scripts de alta). Un test SQL que cambie
-- rol o equipo a mitad de transacción reinicia las dos variables con
-- `set_config('sbk.acceso_clave', '', true)` y `set_config('sbk.acceso_valor',
-- '', true)`.
-- T8 (2/12/2026): ¿el token de esta sesión se emitió ANTES del último cambio de
-- contraseña de la cuenta? Sin fila en `acceso_claves_cambiadas` (la cuenta
-- nunca cambió su clave con esta migración puesta) nada cambia. Con fila, el
-- `iat` del token tiene que ser igual o posterior al cambio; si falta o no se
-- puede leer como número, se falla CERRADO (un token sin `iat` no es uno que
-- GoTrue haya emitido).
--
-- La fecha se TRUNCA al segundo: el `iat` de un token son segundos enteros, y
-- quien cambia su clave y entra otra vez en el MISMO segundo (los scripts, la
-- persona que lo hace desde /seguridad y vuelve a iniciar sesión de inmediato)
-- no puede nacer con el token ya cerrado. El costo: un token emitido en el
-- mismo segundo, pero justo antes, sobrevive hasta que venza; es una
-- ventana de menos de un segundo y la GoTrue ya borró esa sesión.
--
-- Lee las claims de las dos formas que PostgREST las deja (`request.jwt.claims`
-- y los ajustes viejos `request.jwt.claim.*`), como `acceso_ok()`. El regex
-- valida ANTES del cast: Postgres no garantiza el orden de evaluación de un AND.
create or replace function public.acceso_token_cerrado()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cambiada timestamptz;
  v_iat_txt text;
begin
  if v_uid is null then
    return false;
  end if;

  select c.cambiada_en into v_cambiada from public.acceso_claves_cambiadas c where c.agent_id = v_uid;
  if v_cambiada is null then
    return false;
  end if;

  v_iat_txt := coalesce(auth.jwt() ->> 'iat', nullif(current_setting('request.jwt.claim.iat', true), ''));
  if v_iat_txt is null or v_iat_txt !~ '^[0-9]{1,12}(\.[0-9]+)?$' then
    return true;
  end if;

  return v_iat_txt::numeric < extract(epoch from date_trunc('second', v_cambiada));
end;
$$;

comment on function public.acceso_token_cerrado() is
  'true si el token de la sesión se emitió ANTES del último cambio de contraseña de la cuenta (T8, 2/12/2026): iat < cambiada_en truncada al segundo. Sin fila de cambio, false. Con fila y sin iat legible, true (falla cerrado). Security definer, parallel unsafe a propósito.';

revoke execute on function public.acceso_token_cerrado() from public;
revoke execute on function public.acceso_token_cerrado() from anon, authenticated;
grant execute on function public.acceso_token_cerrado() to authenticated, service_role;

create or replace function public.acceso_ok()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_sid_txt text;
begin
  v_uid := auth.uid();
  v_sid_txt := coalesce(auth.jwt() ->> 'session_id', nullif(current_setting('request.jwt.claim.session_id', true), ''));

  if exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = v_uid) then
    -- D6: el bloqueo rige aunque la exigencia esté apagada.
    return false;
  end if;
  if public.acceso_token_cerrado() then
    -- T8: la contraseña cambió después de emitirse este token. Rige también con
    -- la exigencia apagada y ANTES de mirarla, igual que el bloqueo.
    return false;
  end if;
  if not coalesce((select c.exigir from public.acceso_config c where c.id = 1), false) then
    return true;
  end if;
  if v_uid is null
     or v_sid_txt is null
     or v_sid_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then
    -- Sin sesión o con un session_id mal formado: no entra, nunca excepción.
    return false;
  end if;

  return exists (
    select 1
      from public.acceso_sesiones s
      join public.acceso_equipos e on e.id = s.equipo_id
     where s.session_id = v_sid_txt::uuid
       and s.agent_id = v_uid
       and s.valido_hasta > now()
       and e.estado = 'aprobado'
  );
end;
$$;

comment on function public.acceso_ok() is
  'true si la sesión actual puede entrar al CRM (2/12/2026, D1): cuenta bloqueada -> false; token emitido antes del último cambio de contraseña (acceso_token_cerrado, T8) -> false; exigencia apagada (acceso_config.exigir) -> true; encendida -> solo con una sesión vinculada a un equipo aprobado y vigente. Chequeo directo, SIN memoria: la usan las políticas de la fila propia de agents. Las políticas por fila pasan por acceso_rol(). Security definer, parallel unsafe a propósito.';

-- Los dos revokes por firma y el grant. `anon` también: `agents_update_self` no
-- lleva cláusula TO (corre `TO public`) y la evalúa con los privilegios del rol
-- que consulta, como las tres funciones de acceso (ver permisos-funciones).
revoke execute on function public.acceso_ok() from public;
revoke execute on function public.acceso_ok() from anon, authenticated;
grant execute on function public.acceso_ok() to anon, authenticated, service_role;

create or replace function public.acceso_rol()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_clave text;
  v_valor text;
  v_rol text;
begin
  v_clave := coalesce(current_setting('request.jwt.claims', true), '') || '|'
          || coalesce(current_setting('request.jwt.claim', true), '') || '|'
          || coalesce(current_setting('request.jwt.claim.sub', true), '') || '|'
          || coalesce(current_setting('request.jwt.claim.session_id', true), '');

  -- Camino rápido: el mismo juego de claims ya se resolvió en esta transacción.
  if v_clave <> '|||' and v_clave = current_setting('sbk.acceso_clave', true) then
    v_valor := current_setting('sbk.acceso_valor', true);
    if v_valor is not null then
      return v_valor;
    end if;
  end if;

  select a.role into v_rol from public.agents a where a.id = auth.uid();
  if v_rol is null or not public.acceso_ok() then
    v_rol := '';
  end if;

  if v_clave <> '|||' then
    perform set_config('sbk.acceso_clave', v_clave, true);
    perform set_config('sbk.acceso_valor', v_rol, true);
  end if;

  return v_rol;
end;
$$;

comment on function public.acceso_rol() is
  'Rol de la sesión actual si tiene acceso al CRM, o '''' (nunca null) si no hay fila en agents o acceso_ok() es false (2/12/2026). La memoria por transacción (sbk.acceso_clave/sbk.acceso_valor, set_config local) es la ÚNICA del acceso por equipo: is_agent(), is_supervisor_or_admin() y can_read_inventory() solo comparan este valor, así que una política por fila no vuelve a leer agents. Security definer, parallel unsafe a propósito.';

revoke execute on function public.acceso_rol() from public;
revoke execute on function public.acceso_rol() from anon, authenticated;
grant execute on function public.acceso_rol() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Las tres funciones de acceso solo comparan acceso_rol()
-- ---------------------------------------------------------------------------
-- Pasan de `language sql` a plpgsql (mismas propiedades: stable, definer,
-- search_path public) con UNA línea. `create or replace` conserva el ACL: NO
-- se revoca nada (excepción permanente de CLAUDE.md; 49 políticas `TO public`
-- las invocan). Se listan los roles PERMITIDOS: un rol desconocido o '' (sin
-- fila o sin acceso) da false, nunca null. Un `seguridad` no entra a nada del
-- CRM; la caja solo al inventario.
create or replace function public.is_agent()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.acceso_rol() in ('agent', 'supervisor', 'admin');
end;
$$;

create or replace function public.is_supervisor_or_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.acceso_rol() in ('supervisor', 'admin');
end;
$$;

create or replace function public.can_read_inventory()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.acceso_rol() in ('agent', 'supervisor', 'admin', 'caja');
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Las dos políticas de la fila propia de `agents`
-- ---------------------------------------------------------------------------
-- `agents_select_self`: la cuenta `seguridad` lee su fila SIN equipo (la
-- necesita para entrar a /seguridad desde cualquier sitio); los demás, solo si
-- `acceso_ok()`. Con la exigencia encendida y sin equipo aprobado, un asesor ya
-- no lee ni su propia fila: `fetchCurrentAgent` da null y las nueve rutas de
-- `/api` que usan service role responden 401/403 solas. La excepción de la
-- cuenta de seguridad NO vale con un token cerrado por un cambio de contraseña
-- (T8): su pantalla abierta no puede seguir leyendo su fila.
drop policy if exists "agents_select_self" on public.agents;
create policy "agents_select_self" on public.agents
  for select to authenticated
  using (id = auth.uid() and ((role = 'seguridad' and not public.acceso_token_cerrado()) or public.acceso_ok()));

-- Conserva `role <> 'caja'` (20261013010000) y el `with check` de
-- 20260928050000; suma `role <> 'seguridad'` y `acceso_ok()` a los dos lados.
drop policy if exists "agents_update_self" on public.agents;
create policy "agents_update_self" on public.agents
  for update
  using (id = auth.uid() and role <> 'caja' and role <> 'seguridad' and public.acceso_ok())
  with check (id = auth.uid() and role <> 'caja' and role <> 'seguridad' and public.acceso_ok());

-- ---------------------------------------------------------------------------
-- 6. handle_new_agent(): reconoce 'seguridad' y nace con is_active = false
-- ---------------------------------------------------------------------------
-- Cuerpo de 20261013010000 más 'seguridad'. El rol sigue saliendo SOLO de
-- `raw_app_meta_data` (lo escribe el servidor, nunca el propio usuario). Una
-- cuenta de seguridad no recibe chats del reparto: `is_active = false`.
create or replace function public.handle_new_agent()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_rol text;
begin
  v_rol := new.raw_app_meta_data ->> 'role';
  if v_rol is null or v_rol not in ('agent', 'supervisor', 'admin', 'caja', 'seguridad') then
    v_rol := 'agent';
  end if;

  insert into public.agents (id, display_name, full_name, avatar_url, role, is_active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)),
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'avatar_url',
    v_rol,
    v_rol not in ('caja', 'seguridad')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.handle_new_agent() from public;
revoke execute on function public.handle_new_agent() from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. enforce_agents_role_guard(): la fila de una cuenta `seguridad` es
--    intocable desde el CRM, y nadie cambia un display_name
-- ---------------------------------------------------------------------------
-- Cuerpo de 20261116030000 (bypass de postgres/supabase_admin/service_role,
-- rama del `id`, rama del `role` con la regla de admin y rama de `areas`),
-- más dos ramas nuevas, y el trigger pasa de `before update of role, id, areas`
-- a `before update` de TODA la fila. SIGUE siendo `security invoker`
-- (current_user debe ser el del llamador).
--
-- Las ramas nuevas van DESPUÉS de la del `id` y ANTES de las viejas, y cada una
-- con su propio mensaje: los tests exigen el mensaje del TRIGGER, no el de la
-- RLS.
create or replace function public.enforce_agents_role_guard()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Migraciones, Studio, scripts del VPS y el cliente admin de la app.
  if current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  if new.id is distinct from old.id then
    raise exception 'No se puede cambiar el id de un agente (public.agents.id).'
      using errcode = 'insufficient_privilege';
  end if;

  -- D4: nadie desde el CRM (ni un admin) otorga ni quita el rol `seguridad`, y
  -- la fila de una cuenta de seguridad no se edita: solo service_role, por
  -- script en el VPS.
  if new.role is distinct from old.role and (old.role = 'seguridad' or new.role = 'seguridad') then
    raise exception 'Nadie desde el CRM puede otorgar ni quitar el rol seguridad (public.agents.role).'
      using errcode = 'insufficient_privilege';
  end if;
  if old.role = 'seguridad' then
    raise exception 'Las cuentas de seguridad no se editan desde el CRM (public.agents).'
      using errcode = 'insufficient_privilege';
  end if;

  -- D17: el nombre visible tampoco lo cambia nadie desde el CRM, ni la persona
  -- misma ni un admin: lo cambia la cuenta de seguridad por /seguridad (la ruta
  -- usa service_role, que pasa arriba). Re-escribir el mismo nombre no es un
  -- cambio.
  if new.display_name is distinct from old.display_name then
    raise exception 'El nombre visible de una cuenta no se cambia desde el CRM (public.agents.display_name).'
      using errcode = 'insufficient_privilege';
  end if;
  -- T8 (2/12/2026): `full_name` también. `presupuestos-data.ts` lo mostraba ANTES
  -- que `display_name`, y la RLS dejaba a cada persona cambiar el suyo: así se
  -- saltaba la regla del nombre sin pasar por /seguridad.
  if new.full_name is distinct from old.full_name then
    raise exception 'El nombre visible de una cuenta no se cambia desde el CRM (public.agents.full_name).'
      using errcode = 'insufficient_privilege';
  end if;

  if new.role is distinct from old.role then
    if not public.is_supervisor_or_admin() then
      raise exception 'Solo un supervisor o admin puede cambiar el rol de un agente (public.agents.role).'
        using errcode = 'insufficient_privilege';
    end if;

    -- Otorgar o quitar 'admin' es cosa de un admin. is_supervisor_or_admin()
    -- ya dejó claro que quien escribe es un agente, así que puede leer su
    -- propia fila bajo RLS.
    if (new.role = 'admin' or old.role = 'admin')
       and not exists (
         select 1 from public.agents
          where id = auth.uid() and role = 'admin'
       ) then
      raise exception 'Solo un admin puede otorgar o quitar el rol admin (public.agents.role).'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- 16/11/2026 (T2, "Entrega 2 de Seba v2"): las áreas que atiende un asesor
  -- las decide un supervisor/admin, no el propio asesor. Re-escribir las mismas
  -- áreas no es un cambio y pasa.
  if new.areas is distinct from old.areas then
    if not public.is_supervisor_or_admin() then
      raise exception 'Solo un supervisor o admin puede cambiar las áreas de un agente (public.agents.areas).'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  return new;
end;
$$;

comment on function public.enforce_agents_role_guard() is
  'Trigger BEFORE UPDATE sobre public.agents (T7b, 28/9/2026; areas desde T2, 16/11/2026; seguridad y display_name desde T1 del acceso por equipo, 2/12/2026): un agente no se asciende solo. Rechaza cambiar el id; cambiar desde o hacia el rol seguridad y editar la fila de una cuenta seguridad (nadie desde el CRM); cambiar un display_name o un full_name (D17); cambiar el rol o las áreas sin ser supervisor/admin; otorgar o quitar admin exige ser admin. postgres/supabase_admin/service_role pasan. SECURITY INVOKER a propósito (current_user debe ser el del llamador).';

drop trigger if exists agents_role_guard on public.agents;
create trigger agents_role_guard
  before update on public.agents
  for each row execute function public.enforce_agents_role_guard();

-- ---------------------------------------------------------------------------
-- 7b. Una cuenta bloqueada no vuelve al reparto (revisión del orquestador, 2/12/2026)
-- ---------------------------------------------------------------------------
-- `acceso_bloquear_cuenta` pone `is_active = false` para que Seba no le asigne
-- chats. Si un supervisor enciende `is_active` desde el roster en una cuenta
-- bloqueada, el reparto (`claim-agent`) le asignaría chats a alguien que no
-- puede entrar: un lead invisible. Este trigger BEFORE UPDATE rechaza el paso
-- de `is_active` a true mientras la cuenta tenga fila en
-- `acceso_cuentas_bloqueadas`, para TODOS los roles de base (también
-- service_role y postgres: desbloquear se hace primero). `security definer`
-- porque debe leer una tabla sin permiso para el llamador; no cambia el estado
-- de nadie, solo lee.
create or replace function public.acceso_bloqueada_no_reparto()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = new.id) then
    raise exception 'Esa cuenta está bloqueada: desbloquéala en /seguridad antes de devolverla al reparto.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

comment on function public.acceso_bloqueada_no_reparto() is
  'Trigger BEFORE UPDATE sobre public.agents (2/12/2026): rechaza (42501) poner is_active = true en una cuenta bloqueada (acceso_cuentas_bloqueadas). Valga para todos los roles de base. Sin grant a nadie.';

revoke execute on function public.acceso_bloqueada_no_reparto() from public;
revoke execute on function public.acceso_bloqueada_no_reparto() from anon, authenticated;

drop trigger if exists acceso_bloqueada_no_reparto on public.agents;
create trigger acceso_bloqueada_no_reparto
  before update on public.agents
  for each row
  when (new.is_active and not old.is_active)
  execute function public.acceso_bloqueada_no_reparto();

-- ---------------------------------------------------------------------------
-- 8. es_seguridad(): una sesión de seguridad con segundo factor reciente (D3, D12)
-- ---------------------------------------------------------------------------
-- Rol `seguridad` + `aal2` + una entrada `totp` en `amr` con menos de 12 h:
-- pasadas las 12 h el panel vuelve a pedir el código. Sin chequeo de equipo: es
-- la única cuenta que abre desde cualquier sitio.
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
  -- T8: un token emitido antes del último cambio de contraseña ya no es de
  -- seguridad (la contraseña se cambió precisamente para sacarlo).
  if public.acceso_token_cerrado() then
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
  'true si la sesión es de una cuenta de rol seguridad, con aal2 y un totp en amr de menos de 12 h (D3, D12). Puerta de todas las RPC del panel.';

revoke execute on function public.es_seguridad() from public;
revoke execute on function public.es_seguridad() from anon, authenticated;
grant execute on function public.es_seguridad() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. El estado de acceso de una sesión
-- ---------------------------------------------------------------------------
-- Helper interno: `estado_de_acceso()` lo llama con el JWT y `vincular_equipo()`
-- (service_role, sin JWT) con los ids que ya verificó la ruta. Solo service_role
-- (las funciones `security definer` que lo llaman corren como su dueño).
create or replace function public.acceso_estado_de(p_agent_id uuid, p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_exigir boolean;
  v_rol text;
  v_s record;
  v_motivo text;
  v_codigo text;
  v_valido timestamptz;
  v_permitido boolean;
begin
  v_exigir := coalesce((select c.exigir from public.acceso_config c where c.id = 1), false);
  select a.role into v_rol from public.agents a where a.id = p_agent_id;

  if v_rol is null then
    v_motivo := 'sin_equipo';
  elsif exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = p_agent_id) then
    v_motivo := 'cuenta_bloqueada';
  elsif v_rol = 'seguridad' then
    v_motivo := 'ok';
  else
    select e.estado, e.tipo, e.codigo, s.valido_hasta
      into v_s
      from public.acceso_sesiones s
      join public.acceso_equipos e on e.id = s.equipo_id
     where s.session_id = p_session_id and s.agent_id = p_agent_id;

    if not found then
      v_motivo := 'sin_equipo';
    elsif v_s.tipo = 'movil' then
      v_motivo := 'movil';
      v_codigo := v_s.codigo;
    elsif v_s.estado = 'pendiente' then
      v_motivo := 'pendiente';
      v_codigo := v_s.codigo;
    elsif v_s.estado = 'revocado' then
      v_motivo := 'revocado';
      v_codigo := v_s.codigo;
    else
      v_valido := v_s.valido_hasta;
      v_motivo := case when v_s.valido_hasta > now() then 'ok' else 'vencido' end;
    end if;
  end if;

  -- Con la exigencia apagada `permitido` es true, pero `motivo` y `codigo`
  -- dicen la situación real (el panel y la observación dependen de eso). Una
  -- persona sin fila en agents y una cuenta bloqueada nunca pasan.
  v_permitido := v_rol is not null
    and v_motivo <> 'cuenta_bloqueada'
    and (v_motivo = 'ok' or not v_exigir);

  return jsonb_build_object(
    'agent_id', p_agent_id,
    'session_id', p_session_id,
    'rol', v_rol,
    'exigir', v_exigir,
    'permitido', v_permitido,
    'motivo', v_motivo,
    'codigo', v_codigo,
    'valido_hasta', v_valido
  );
end;
$$;

revoke execute on function public.acceso_estado_de(uuid, uuid) from public;
revoke execute on function public.acceso_estado_de(uuid, uuid) from anon, authenticated;
grant execute on function public.acceso_estado_de(uuid, uuid) to service_role;

create or replace function public.estado_de_acceso()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sid_txt text := coalesce(auth.jwt() ->> 'session_id', nullif(current_setting('request.jwt.claim.session_id', true), ''));
  v_sid uuid;
  v_estado jsonb;
begin
  if v_sid_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_sid := v_sid_txt::uuid;
  end if;
  v_estado := public.acceso_estado_de(auth.uid(), v_sid);

  -- T8: token emitido antes de un cambio de contraseña. No hay nada que vincular
  -- ni un código que mostrar: la pantalla cierra la sesión local y manda a
  -- /login. Una cuenta bloqueada sigue diciendo que está bloqueada.
  if v_estado ->> 'motivo' is distinct from 'cuenta_bloqueada'
     and v_estado ->> 'rol' is not null
     and public.acceso_token_cerrado() then
    return v_estado || jsonb_build_object('permitido', false, 'motivo', 'sesion_cerrada', 'codigo', null, 'valido_hasta', null);
  end if;
  return v_estado;
end;
$$;

comment on function public.estado_de_acceso() is
  '{agent_id, session_id, rol, exigir, permitido, motivo, codigo, valido_hasta} de la sesión actual (2/12/2026). Es también la fuente del session_id ya verificado por PostgREST. motivo: ok | sin_equipo | pendiente | revocado | movil | vencido | cuenta_bloqueada | sesion_de_otro_equipo | demasiados_pendientes | sesion_cerrada.';

revoke execute on function public.estado_de_acceso() from public;
revoke execute on function public.estado_de_acceso() from anon, authenticated;
grant execute on function public.estado_de_acceso() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. vincular_equipo(): el navegador demuestra qué equipo es (solo service_role)
-- ---------------------------------------------------------------------------
-- Lo llama `POST /api/acceso/vincular` DESPUÉS de verificar la firma del reto.
--   · Crea el equipo si la huella es nueva. Con 5 pendientes de esa persona
--     ELIMINA el más viejo: nunca devuelve ni vincula un equipo de otra huella
--     (aprobar el código de una PC aprobaría otra).
--   · Una sesión queda atada al PRIMER equipo que la vinculó (D8): otra huella
--     recibe `sesion_de_otro_equipo` y no cambia nada (ni siquiera crea el
--     equipo nuevo).
--   · Un equipo PENDIENTE que se presenta como `movil` queda `movil` (D9: la
--     base rechaza aprobarlo). Uno APROBADO que se presenta como móvil NO
--     cambia (T8: un navegador en modo teléfono no puede dejar al negocio sin su
--     computadora): no se vincula ni se renueva esa sesión y se anota el evento
--     a lo sumo una vez al día. Al volver a presentarse como computadora entra
--     sin intervención.
--   · Una cuenta bloqueada no registra nada (T8). Cada persona puede pedir como
--     mucho 10 equipos nuevos cada 24 h: pasado el tope no se crea equipo,
--     evento ni sesión y el motivo es `demasiados_pendientes`.
--   · Refresca `visto_en`/IP e inserta la sesión o le extiende `valido_hasta =
--     now() + 12 h` (D8).
--   · Purga sesiones vencidas hace más de 7 días y pendientes que nadie vio en
--     más de 30.
create or replace function public.vincular_equipo(
  p_session_id uuid,
  p_agent_id uuid,
  p_huella text,
  p_llave jsonb,
  p_tipo text,
  p_navegador text,
  p_sistema text,
  p_ip text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_rol text;
  v_equipo public.acceso_equipos%rowtype;
  v_sesion public.acceso_sesiones%rowtype;
  v_estado jsonb;
  v_codigo text;
  v_intentos int := 0;
  v_pendientes int;
  v_pedidos int;
  v_exigir boolean;
  v_bytes bytea;
  v_pos int;
  v_b int;
  v_id uuid;
begin
  if p_session_id is null or p_agent_id is null then
    raise exception 'Faltan la sesión o la cuenta (vincular_equipo).' using errcode = '22023';
  end if;
  if coalesce(btrim(p_huella), '') = '' or p_llave is null or jsonb_typeof(p_llave) <> 'object' then
    raise exception 'Faltan la huella o la llave pública del equipo (vincular_equipo).' using errcode = '22023';
  end if;
  if p_tipo is null or p_tipo not in ('computadora', 'movil') then
    raise exception 'El tipo de equipo debe ser computadora o movil (vincular_equipo).' using errcode = '22023';
  end if;

  select a.role into v_rol from public.agents a where a.id = p_agent_id;
  if v_rol is null or v_rol = 'seguridad' then
    -- Sin fila en agents no hay a quién vincular; la cuenta de seguridad no
    -- necesita equipo (no se registra nada).
    return public.acceso_estado_de(p_agent_id, p_session_id);
  end if;
  if exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = p_agent_id) then
    -- T8: una cuenta bloqueada no crea equipos, eventos ni sesiones: quien
    -- tiene la clave de una cuenta bloqueada no puede llenar el panel de basura.
    return public.acceso_estado_de(p_agent_id, p_session_id);
  end if;

  -- Una persona a la vez: el tope de 5 pendientes no se rebasa con dos
  -- pedidos simultáneos.
  perform pg_advisory_xact_lock(hashtextextended('acceso:vincular:' || p_agent_id::text, 0));

  delete from public.acceso_sesiones where valido_hasta < now() - interval '7 days';
  delete from public.acceso_equipos
   where estado = 'pendiente' and coalesce(visto_en, creado_en) < now() - interval '30 days';

  select * into v_equipo from public.acceso_equipos where huella = p_huella;
  select * into v_sesion from public.acceso_sesiones where session_id = p_session_id;

  if v_sesion.session_id is not null then
    if v_sesion.agent_id <> p_agent_id then
      raise exception 'Esa sesión pertenece a otra cuenta (vincular_equipo).' using errcode = '42501';
    end if;
    if v_equipo.id is null or v_equipo.id <> v_sesion.equipo_id then
      -- D8: nunca cambia de equipo. Se deja huella en el historial (una vez al día).
      if not exists (
        select 1 from public.acceso_eventos ev
         where ev.accion = 'sesion_de_otro_equipo' and ev.agent_id = p_agent_id
           and ev.equipo_id is not distinct from v_sesion.equipo_id
           and ev.en > now() - interval '1 day'
      ) then
        insert into public.acceso_eventos (actor, accion, equipo_id, agent_id, detalle)
        values (p_agent_id, 'sesion_de_otro_equipo', v_sesion.equipo_id, p_agent_id,
                jsonb_build_object('huella_nueva', p_huella, 'session_id', p_session_id));
      end if;
      v_estado := public.acceso_estado_de(p_agent_id, p_session_id);
      return v_estado || jsonb_build_object('permitido', false, 'motivo', 'sesion_de_otro_equipo', 'codigo', null);
    end if;
  end if;

  if v_equipo.id is null then
    -- T8: tope de 10 equipos nuevos por persona cada 24 h. Con la huella nueva
    -- cada vez, alguien con una clave válida podía generar equipos pendientes y
    -- eventos sin límite (el tope de 5 pendientes solo recicla el más viejo).
    -- Se cuentan los EVENTOS, que no se borran al reciclar. `permitido` lo sigue
    -- decidiendo la exigencia: apagada, nadie se queda fuera por esto.
    select count(*) into v_pedidos
      from public.acceso_eventos ev
     where ev.accion = 'equipo_nuevo' and ev.agent_id = p_agent_id and ev.en > now() - interval '24 hours';
    if v_pedidos >= 10 then
      return public.acceso_estado_de(p_agent_id, p_session_id)
             || jsonb_build_object('motivo', 'demasiados_pendientes', 'codigo', null);
    end if;

    -- Tope de 5 pendientes por persona: se elimina el más viejo, jamás se
    -- devuelve el equipo de otra huella.
    loop
      select count(*) into v_pendientes
        from public.acceso_equipos where pedido_por = p_agent_id and estado = 'pendiente';
      exit when v_pendientes < 5;
      delete from public.acceso_equipos
       where id = (select e.id from public.acceso_equipos e
                    where e.pedido_por = p_agent_id and e.estado = 'pendiente'
                    order by e.creado_en, e.id limit 1);
    end loop;

    loop
      v_intentos := v_intentos + 1;
      if v_intentos > 20 then
        raise exception 'No se pudo generar un código de equipo libre (vincular_equipo).';
      end if;

      -- 6 caracteres con aleatoriedad criptográfica (gen_random_uuid() usa
      -- pg_strong_random). Se descartan los bytes 6 y 8 del uuid (versión y
      -- variante, fijos) y, por rechazo, los >= 248 para que 31 reparta parejo.
      v_codigo := '';
      v_bytes := uuid_send(gen_random_uuid());
      v_pos := 0;
      while length(v_codigo) < 6 loop
        if v_pos >= 16 then
          v_bytes := uuid_send(gen_random_uuid());
          v_pos := 0;
        end if;
        if v_pos not in (6, 8) then
          v_b := get_byte(v_bytes, v_pos);
          if v_b < 248 then
            v_codigo := v_codigo || substr(c_alfabeto, (v_b % 31) + 1, 1);
          end if;
        end if;
        v_pos := v_pos + 1;
      end loop;

      insert into public.acceso_equipos
        (huella, llave_publica, codigo, tipo, navegador, sistema, pedido_por, visto_en, ultima_ip, ultimo_agente)
      values
        (p_huella, p_llave, v_codigo, p_tipo, p_navegador, p_sistema, p_agent_id, now(), p_ip, p_agent_id)
      on conflict do nothing
      returning * into v_equipo;

      exit when v_equipo.id is not null;

      -- Choque: o la huella la ganó otra petición en paralelo, o el código ya
      -- existía. En el primer caso se usa esa fila; en el segundo, otro código.
      select * into v_equipo from public.acceso_equipos where huella = p_huella;
      exit when v_equipo.id is not null;
    end loop;

    insert into public.acceso_eventos (actor, accion, equipo_id, agent_id, detalle)
    values (p_agent_id, 'equipo_nuevo', v_equipo.id, p_agent_id,
            jsonb_build_object('tipo', p_tipo, 'navegador', p_navegador, 'sistema', p_sistema));
  else
    -- T8: un equipo APROBADO que hoy se presenta como móvil (DevTools en modo
    -- teléfono, «ver como móvil») NO cambia de tipo ni de estado: antes pasaba a
    -- pendiente y dejaba a todo el negocio sin su computadora. Solo se corta ESTA
    -- sesión (no se vincula ni se renueva) y se deja un evento por equipo al día.
    -- `permitido` lo decide la exigencia, como en el resto de los motivos.
    if p_tipo = 'movil' and v_equipo.estado = 'aprobado' then
      update public.acceso_sesiones
         set valido_hasta = least(valido_hasta, now())
       where session_id = p_session_id and equipo_id = v_equipo.id and agent_id = p_agent_id;
      if not exists (
        select 1 from public.acceso_eventos ev
         where ev.accion = 'equipo_movil_detectado' and ev.equipo_id = v_equipo.id
           and ev.en > now() - interval '1 day'
      ) then
        insert into public.acceso_eventos (actor, accion, equipo_id, agent_id, detalle)
        values (p_agent_id, 'equipo_movil_detectado', v_equipo.id, p_agent_id,
                jsonb_build_object('estado_anterior', v_equipo.estado, 'aprobado_se_conserva', true));
      end if;
      v_exigir := coalesce((select c.exigir from public.acceso_config c where c.id = 1), false);
      return public.acceso_estado_de(p_agent_id, p_session_id)
             || jsonb_build_object('motivo', 'movil', 'codigo', null, 'permitido', not v_exigir);
    end if;

    -- D9: quien se presenta como móvil queda móvil, y un móvil no está aprobado
    -- (el aprobado salió arriba; acá solo llega un pendiente o un revocado).
    if p_tipo = 'movil' and v_equipo.tipo <> 'movil' then
      update public.acceso_equipos
         set tipo = 'movil'
       where id = v_equipo.id;
      insert into public.acceso_eventos (actor, accion, equipo_id, agent_id, detalle)
      values (p_agent_id, 'equipo_movil_detectado', v_equipo.id, p_agent_id,
              jsonb_build_object('estado_anterior', v_equipo.estado));
    end if;

    update public.acceso_equipos
       set visto_en = now(),
           ultima_ip = coalesce(p_ip, ultima_ip),
           ultimo_agente = p_agent_id,
           navegador = coalesce(p_navegador, navegador),
           sistema = coalesce(p_sistema, sistema)
     where id = v_equipo.id;
  end if;

  v_id := v_equipo.id;

  -- La sesión: nueva, o la misma del mismo equipo (las otras ramas salieron arriba).
  insert into public.acceso_sesiones (session_id, equipo_id, agent_id, valido_hasta)
  values (p_session_id, v_id, p_agent_id, now() + interval '12 hours')
  on conflict (session_id) do update
    set valido_hasta = now() + interval '12 hours'
    where public.acceso_sesiones.equipo_id = excluded.equipo_id;

  return public.acceso_estado_de(p_agent_id, p_session_id);
end;
$$;

revoke execute on function public.vincular_equipo(uuid, uuid, text, jsonb, text, text, text, text) from public;
revoke execute on function public.vincular_equipo(uuid, uuid, text, jsonb, text, text, text, text) from anon, authenticated;
grant execute on function public.vincular_equipo(uuid, uuid, text, jsonb, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 11. El panel de /seguridad (todas: es_seguridad() o 42501)
-- ---------------------------------------------------------------------------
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
  'Todo lo que pinta /seguridad en una sola llamada (2/12/2026). Solo es_seguridad(). Claves: exigir, exigir_cambiado_en, sin_equipo_7d [{id,nombre}], pendientes [equipo + pedido_por_nombre/ultimo_agente_nombre], equipos [equipo + los tres nombres; aprobados y revocados], cuentas [{id,nombre,rol,en_reparto,bloqueada,chats_abiertos}], eventos (los 100 más nuevos que no son equipo_nuevo + los 20 más nuevos que sí, con nombres). Nunca devuelve llave_publica.';

revoke execute on function public.acceso_panel() from public;
revoke execute on function public.acceso_panel() from anon, authenticated;
grant execute on function public.acceso_panel() to authenticated, service_role;

create or replace function public.acceso_aprobar_equipo(p_equipo_id uuid, p_nombre text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_e public.acceso_equipos%rowtype;
  v_nombre text := btrim(coalesce(p_nombre, ''));
begin
  if not public.es_seguridad() then
    raise exception 'Solo la cuenta de seguridad, con su segundo factor vigente, puede aprobar equipos.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_e from public.acceso_equipos where id = p_equipo_id for update;
  if not found then
    raise exception 'Ese equipo no existe.' using errcode = 'P0002';
  end if;
  if v_e.tipo = 'movil' then
    raise exception 'Un teléfono o tableta no se puede aprobar: el CRM solo abre en computadoras.'
      using errcode = '22023';
  end if;
  if v_nombre = '' then
    raise exception 'Ponle un nombre a la computadora antes de aprobarla.' using errcode = '22023';
  end if;

  update public.acceso_equipos
     set estado = 'aprobado',
         nombre = v_nombre,
         aprobado_por = auth.uid(),
         aprobado_en = now(),
         revocado_en = null
   where id = p_equipo_id
  returning * into v_e;

  insert into public.acceso_eventos (actor, accion, equipo_id, agent_id, detalle)
  values (auth.uid(), 'aprobar_equipo', p_equipo_id, v_e.pedido_por, jsonb_build_object('nombre', v_nombre));

  return to_jsonb(v_e) - 'llave_publica';
end;
$$;

revoke execute on function public.acceso_aprobar_equipo(uuid, text) from public;
revoke execute on function public.acceso_aprobar_equipo(uuid, text) from anon, authenticated;
grant execute on function public.acceso_aprobar_equipo(uuid, text) to authenticated, service_role;

create or replace function public.acceso_renombrar_equipo(p_equipo_id uuid, p_nombre text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_e public.acceso_equipos%rowtype;
  v_nombre text := btrim(coalesce(p_nombre, ''));
begin
  if not public.es_seguridad() then
    raise exception 'Solo la cuenta de seguridad, con su segundo factor vigente, puede renombrar equipos.'
      using errcode = 'insufficient_privilege';
  end if;
  if v_nombre = '' then
    raise exception 'El nombre del equipo no puede quedar vacío.' using errcode = '22023';
  end if;

  select * into v_e from public.acceso_equipos where id = p_equipo_id for update;
  if not found then
    raise exception 'Ese equipo no existe.' using errcode = 'P0002';
  end if;

  update public.acceso_equipos set nombre = v_nombre where id = p_equipo_id returning * into v_e;

  insert into public.acceso_eventos (actor, accion, equipo_id, agent_id, detalle)
  values (auth.uid(), 'renombrar_equipo', p_equipo_id, v_e.pedido_por, jsonb_build_object('nombre', v_nombre));

  return to_jsonb(v_e) - 'llave_publica';
end;
$$;

revoke execute on function public.acceso_renombrar_equipo(uuid, text) from public;
revoke execute on function public.acceso_renombrar_equipo(uuid, text) from anon, authenticated;
grant execute on function public.acceso_renombrar_equipo(uuid, text) to authenticated, service_role;

create or replace function public.acceso_revocar_equipo(p_equipo_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_e public.acceso_equipos%rowtype;
begin
  if not public.es_seguridad() then
    raise exception 'Solo la cuenta de seguridad, con su segundo factor vigente, puede revocar equipos.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_e from public.acceso_equipos where id = p_equipo_id for update;
  if not found then
    raise exception 'Ese equipo no existe.' using errcode = 'P0002';
  end if;
  if v_e.estado = 'revocado' then
    return to_jsonb(v_e) - 'llave_publica';
  end if;
  if v_e.estado <> 'aprobado' then
    raise exception 'Solo se puede revocar un equipo aprobado.' using errcode = '22023';
  end if;

  update public.acceso_equipos
     set estado = 'revocado', revocado_en = now()
   where id = p_equipo_id
  returning * into v_e;

  insert into public.acceso_eventos (actor, accion, equipo_id, agent_id, detalle)
  values (auth.uid(), 'revocar_equipo', p_equipo_id, v_e.pedido_por, jsonb_build_object('nombre', v_e.nombre));

  return to_jsonb(v_e) - 'llave_publica';
end;
$$;

revoke execute on function public.acceso_revocar_equipo(uuid) from public;
revoke execute on function public.acceso_revocar_equipo(uuid) from anon, authenticated;
grant execute on function public.acceso_revocar_equipo(uuid) to authenticated, service_role;

-- D11: no se puede encender la exigencia sin al menos un equipo aprobado.
create or replace function public.acceso_exigir(p_exigir boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cambiado timestamptz;
  v_antes boolean;
begin
  if not public.es_seguridad() then
    raise exception 'Solo la cuenta de seguridad, con su segundo factor vigente, puede cambiar la exigencia de equipo.'
      using errcode = 'insufficient_privilege';
  end if;
  if p_exigir is null then
    raise exception 'Indica si se exige o no el equipo autorizado.' using errcode = '22023';
  end if;
  if p_exigir and not exists (select 1 from public.acceso_equipos where estado = 'aprobado') then
    raise exception 'No se puede exigir equipo autorizado sin al menos un equipo aprobado: nadie podría entrar.';
  end if;

  select c.exigir into v_antes from public.acceso_config c where c.id = 1 for update;

  update public.acceso_config
     set exigir = p_exigir, cambiado_en = now(), cambiado_por = auth.uid()
   where id = 1
  returning cambiado_en into v_cambiado;

  insert into public.acceso_eventos (actor, accion, detalle)
  values (auth.uid(),
          case when p_exigir then 'exigir_encender' else 'exigir_apagar' end,
          jsonb_build_object('antes', v_antes));

  return jsonb_build_object('exigir', p_exigir, 'cambiado_en', v_cambiado);
end;
$$;

revoke execute on function public.acceso_exigir(boolean) from public;
revoke execute on function public.acceso_exigir(boolean) from anon, authenticated;
grant execute on function public.acceso_exigir(boolean) to authenticated, service_role;

-- D6: bloquear corta en el acto aunque la exigencia esté apagada. Idempotente.
-- `is_active = false` (Seba deja de asignarle casos) y los chats abiertos de
-- esa persona se desasignan: el UPDATE dispara los triggers de `conversations`
-- (`handle_conversation_ownership_change` deja `desasignada_por_asesor` con
-- `to_kind = 'unassigned'` si la conversación espera respuesta o la IA está
-- apagada). NO toca `ai_enabled`. Desbloquear no devuelve ni los chats ni
-- `is_active`.
create or replace function public.acceso_bloquear_cuenta(p_agent_id uuid, p_bloquear boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rol text;
  v_nuevo int := 0;
  v_chats int := 0;
begin
  if not public.es_seguridad() then
    raise exception 'Solo la cuenta de seguridad, con su segundo factor vigente, puede bloquear cuentas.'
      using errcode = 'insufficient_privilege';
  end if;
  if p_bloquear is null then
    raise exception 'Indica si se bloquea o se desbloquea la cuenta.' using errcode = '22023';
  end if;

  select a.role into v_rol from public.agents a where a.id = p_agent_id;
  if v_rol is null then
    raise exception 'Esa cuenta no existe.' using errcode = 'P0002';
  end if;
  if v_rol = 'seguridad' then
    raise exception 'Una cuenta de seguridad no se bloquea desde el CRM.' using errcode = 'insufficient_privilege';
  end if;

  if p_bloquear then
    insert into public.acceso_cuentas_bloqueadas (agent_id, bloqueada_por)
    values (p_agent_id, auth.uid())
    on conflict (agent_id) do nothing;
    get diagnostics v_nuevo = row_count;

    update public.agents set is_active = false where id = p_agent_id and is_active;

    update public.conversations
       set assigned_agent_id = null
     where assigned_agent_id = p_agent_id and status <> 'closed';
    get diagnostics v_chats = row_count;

    if v_nuevo > 0 or v_chats > 0 then
      insert into public.acceso_eventos (actor, accion, agent_id, detalle)
      values (auth.uid(), 'bloquear_cuenta', p_agent_id, jsonb_build_object('chats_desasignados', v_chats));
    end if;
  else
    delete from public.acceso_cuentas_bloqueadas where agent_id = p_agent_id;
    get diagnostics v_nuevo = row_count;
    if v_nuevo > 0 then
      insert into public.acceso_eventos (actor, accion, agent_id)
      values (auth.uid(), 'desbloquear_cuenta', p_agent_id);
    end if;
  end if;

  return jsonb_build_object('agent_id', p_agent_id, 'bloqueada', p_bloquear, 'chats_desasignados', v_chats);
end;
$$;

revoke execute on function public.acceso_bloquear_cuenta(uuid, boolean) from public;
revoke execute on function public.acceso_bloquear_cuenta(uuid, boolean) from anon, authenticated;
grant execute on function public.acceso_bloquear_cuenta(uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12. Contraseñas (D15): permiso de 1 minuto y un solo uso
-- ---------------------------------------------------------------------------
-- Lo llama `PATCH /api/acceso/cuentas/[id]` con la sesión de quien pide ANTES
-- de crear el cliente admin. Admite `es_seguridad()` o `service_role`; a los
-- demás, 42501. Una cuenta `seguridad` solo se autoriza a sí misma (D16), salvo
-- `service_role` (el script del VPS). Registra los NOMBRES de los campos, nunca
-- valores.
create or replace function public.acceso_autorizar_cuenta(p_agent_id uuid, p_nombre boolean, p_clave boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_es_service boolean := coalesce(current_setting('role', true), '') = 'service_role';
  v_rol text;
  v_vence timestamptz;
  v_campos text[] := '{}';
begin
  if not v_es_service and not public.es_seguridad() then
    raise exception 'Solo la cuenta de seguridad puede autorizar cambios de nombre o contraseña.'
      using errcode = 'insufficient_privilege';
  end if;

  select a.role into v_rol from public.agents a where a.id = p_agent_id;
  if v_rol is null then
    raise exception 'Esa cuenta no existe.' using errcode = 'P0002';
  end if;
  if v_rol = 'seguridad' and not v_es_service and p_agent_id is distinct from auth.uid() then
    raise exception 'Una cuenta de seguridad no se cambia desde el CRM: solo con el script del servidor.'
      using errcode = 'insufficient_privilege';
  end if;
  if not coalesce(p_nombre, false) and not coalesce(p_clave, false) then
    raise exception 'No hay nada que autorizar: indica el nombre, la contraseña o ambos.' using errcode = '22023';
  end if;

  if coalesce(p_nombre, false) then v_campos := array_append(v_campos, 'nombre'); end if;

  if coalesce(p_clave, false) then
    v_vence := now() + interval '1 minute';
    insert into public.acceso_permisos_clave (agent_id, vence_en)
    values (p_agent_id, v_vence)
    on conflict (agent_id) do update set vence_en = excluded.vence_en;
    v_campos := array_append(v_campos, 'clave');
  end if;

  insert into public.acceso_eventos (actor, accion, agent_id, detalle)
  values (auth.uid(), 'autorizar_cuenta', p_agent_id, jsonb_build_object('campos', to_jsonb(v_campos)));

  return jsonb_build_object('agent_id', p_agent_id, 'campos', to_jsonb(v_campos), 'vence_en', v_vence);
end;
$$;

revoke execute on function public.acceso_autorizar_cuenta(uuid, boolean, boolean) from public;
revoke execute on function public.acceso_autorizar_cuenta(uuid, boolean, boolean) from anon, authenticated;
grant execute on function public.acceso_autorizar_cuenta(uuid, boolean, boolean) to authenticated, service_role;

-- El trigger sobre auth.users. Pasa si el cambio lo hace una sesión de base de
-- datos de `postgres` o `supabase_admin` (migraciones, Studio, el VPS), o si
-- todavía no existe ninguna cuenta `seguridad` (para no dejar al negocio sin
-- quién cambie claves entre esta migración y el alta). Si no, consume un
-- permiso vigente de `new.id` o lanza 42501. GoTrue conecta como
-- `supabase_auth_admin`, así que alcanza al admin, a la persona misma y a la
-- recuperación por correo.
--
-- DEPENDENCIA DEL DESPLIEGUE (D15, a verificar en el VPS): el pase de
-- `postgres`/`supabase_admin` descansa en que GoTrue conecte a la base como
-- `supabase_auth_admin`. Si en algún servidor GoTrue conectara como `postgres`,
-- este trigger lo dejaría pasar siempre y NO frenaría nada: el VPS lo
-- comprueba (`select usename from pg_stat_activity where application_name ilike
-- '%gotrue%' or usename = 'supabase_auth_admin'`) antes de confiar en la guardia.
--
-- Gancho de prueba: `sbk.acceso_guardia_estricta = on` QUITA el pase de
-- postgres/supabase_admin (solo puede endurecer, jamás aflojar). Existe porque
-- `session_user` no se puede cambiar sin ser superusuario y el test SQL corre
-- como `postgres`: sin el gancho, la rama de rechazo no se podría probar.
create or replace function public.acceso_guardia_clave()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_borrados int;
begin
  if session_user in ('postgres', 'supabase_admin')
     and coalesce(current_setting('sbk.acceso_guardia_estricta', true), '') <> 'on' then
    return new;
  end if;

  if not exists (select 1 from public.agents where role = 'seguridad') then
    return new;
  end if;

  delete from public.acceso_permisos_clave where agent_id = new.id and vence_en > now();
  get diagnostics v_borrados = row_count;

  if v_borrados = 0 then
    raise exception 'La contraseña de una cuenta solo la cambia la cuenta de seguridad: pide la autorización en /seguridad y vuelve a intentarlo.'
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

comment on function public.acceso_guardia_clave() is
  'Trigger BEFORE UPDATE OF encrypted_password sobre auth.users (D15, 2/12/2026): rechaza (42501) todo cambio de contraseña sin un permiso vigente y de un solo uso de acceso_permisos_clave. Pasa para postgres/supabase_admin y mientras no exista ninguna cuenta seguridad. Sin grant a nadie.';

revoke execute on function public.acceso_guardia_clave() from public;
revoke execute on function public.acceso_guardia_clave() from anon, authenticated;

-- `create or replace trigger` (PG 14+) y no `drop` + `create`: ver el bloque de
-- `lock table` del inicio (el `drop` subiría el lock de `auth.users`).
create or replace trigger acceso_guardia_clave
  before update of encrypted_password on auth.users
  for each row
  when (old.encrypted_password is distinct from new.encrypted_password)
  execute function public.acceso_guardia_clave();

-- T8 (2/12/2026): la contraseña CAMBIÓ de verdad. Trigger AFTER aparte: solo
-- corre si el BEFORE de arriba NO rechazó el cambio (un rechazo aborta antes de
-- llegar aquí), y se dispara con cualquier autor, `postgres` incluido. Un INSERT
-- (alta de usuario) no cuenta, y reescribir el mismo valor tampoco (`when`).
-- Solo registra a quien tiene fila en `agents` (la tabla depende de ella).
-- `acceso_token_cerrado()` compara contra esta fecha el `iat` de cada token.
create or replace function public.acceso_registrar_clave_cambiada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.acceso_claves_cambiadas (agent_id, cambiada_en)
  select a.id, now() from public.agents a where a.id = new.id
  on conflict (agent_id) do update set cambiada_en = excluded.cambiada_en;
  return new;
end;
$$;

comment on function public.acceso_registrar_clave_cambiada() is
  'Trigger AFTER UPDATE OF encrypted_password sobre auth.users (T8, 2/12/2026): anota cuándo cambió la contraseña de una cuenta con fila en agents, para que acceso_token_cerrado() cierre los tokens ya emitidos. Sin grant a nadie.';

revoke execute on function public.acceso_registrar_clave_cambiada() from public;
revoke execute on function public.acceso_registrar_clave_cambiada() from anon, authenticated;

create or replace trigger acceso_registrar_clave_cambiada
  after update of encrypted_password on auth.users
  for each row
  when (old.encrypted_password is distinct from new.encrypted_password)
  execute function public.acceso_registrar_clave_cambiada();

-- ---------------------------------------------------------------------------
-- 13. Cinco políticas que dejaban a una sesión sin equipo tocar lo suyo (T8)
-- ---------------------------------------------------------------------------
-- Cada una tenía una rama «lo creé yo» (`agent_id = auth.uid()` o `created_by =
-- auth.uid()`) sin pasar por `is_agent()`: con la exigencia encendida y sin
-- equipo aprobado, una sesión editaba y borraba lo suyo. La condición de antes
-- queda tal cual, envuelta en `is_agent() and (...)`.
drop policy if exists "notes_update" on public.notes;
create policy "notes_update" on public.notes
  for update
  using (public.is_agent() and (agent_id = auth.uid() or public.is_supervisor_or_admin()))
  with check (public.is_agent() and (agent_id = auth.uid() or public.is_supervisor_or_admin()));

drop policy if exists "notes_delete" on public.notes;
create policy "notes_delete" on public.notes
  for delete
  using (public.is_agent() and (agent_id = auth.uid() or public.is_supervisor_or_admin()));

drop policy if exists "ai_lessons_update" on public.ai_lessons;
create policy "ai_lessons_update" on public.ai_lessons
  for update
  using (public.is_agent() and (public.is_supervisor_or_admin() or created_by = auth.uid()))
  with check (public.is_agent() and (public.is_supervisor_or_admin() or created_by = auth.uid()));

drop policy if exists "ai_lessons_delete" on public.ai_lessons;
create policy "ai_lessons_delete" on public.ai_lessons
  for delete
  using (public.is_agent() and (public.is_supervisor_or_admin() or created_by = auth.uid()));

drop policy if exists "stickers_delete" on public.stickers;
create policy "stickers_delete" on public.stickers
  for delete
  using (public.is_agent() and (created_by = auth.uid() or public.is_supervisor_or_admin()));

-- ---------------------------------------------------------------------------
-- Autoverificación contra el catálogo real
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  f text;
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.agents'::regclass and conname = 'agents_role_check'
       and pg_get_constraintdef(oid) like '%seguridad%'
  ) then
    raise exception '20261202010000: agents_role_check no admite ''seguridad''';
  end if;

  -- Las siete tablas: RLS activa, ninguna política, nada a anon/authenticated,
  -- todo a service_role.
  foreach t in array array['acceso_config', 'acceso_equipos', 'acceso_sesiones', 'acceso_cuentas_bloqueadas', 'acceso_permisos_clave', 'acceso_eventos', 'acceso_claves_cambiadas']
  loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception '20261202010000: public.% no tiene RLS activa', t;
    end if;
    if exists (select 1 from pg_policy where polrelid = ('public.' || t)::regclass) then
      raise exception '20261202010000: public.% no debe tener políticas', t;
    end if;
    if has_table_privilege('anon', 'public.' || t, 'SELECT')
       or has_table_privilege('authenticated', 'public.' || t, 'SELECT')
       or has_table_privilege('authenticated', 'public.' || t, 'INSERT')
       or has_table_privilege('authenticated', 'public.' || t, 'UPDATE')
       or has_table_privilege('authenticated', 'public.' || t, 'DELETE') then
      raise exception '20261202010000: anon/authenticated conservan privilegios sobre public.%', t;
    end if;
    if not has_table_privilege('service_role', 'public.' || t, 'SELECT')
       or not has_table_privilege('service_role', 'public.' || t, 'INSERT') then
      raise exception '20261202010000: service_role perdió privilegios sobre public.%', t;
    end if;
  end loop;

  -- Solo exige la fila única: la migración se puede reaplicar con la exigencia
  -- ya encendida. Que NACE apagada lo fija supabase/tests/acceso_por_equipo.sql.
  if not exists (select 1 from public.acceso_config where id = 1) then
    raise exception '20261202010000: acceso_config debe tener su fila única';
  end if;

  -- Toda función nueva `security definer`: los dos revokes (anon sin EXECUTE,
  -- salvo acceso_ok, que se lo pide agents_update_self) y el grant.
  foreach f in array array[
    'public.acceso_ok()', 'public.acceso_rol()', 'public.es_seguridad()', 'public.estado_de_acceso()',
    'public.acceso_estado_de(uuid, uuid)',
    'public.vincular_equipo(uuid, uuid, text, jsonb, text, text, text, text)',
    'public.acceso_panel()', 'public.acceso_aprobar_equipo(uuid, text)',
    'public.acceso_renombrar_equipo(uuid, text)', 'public.acceso_revocar_equipo(uuid)',
    'public.acceso_exigir(boolean)', 'public.acceso_bloquear_cuenta(uuid, boolean)',
    'public.acceso_autorizar_cuenta(uuid, boolean, boolean)', 'public.acceso_guardia_clave()',
    'public.acceso_bloqueada_no_reparto()', 'public.acceso_token_cerrado()',
    'public.acceso_registrar_clave_cambiada()'
  ]
  loop
    if not (select prosecdef from pg_proc where oid = f::regprocedure) then
      raise exception '20261202010000: % debía ser security definer', f;
    end if;
    if f not in ('public.acceso_ok()', 'public.acceso_rol()') and has_function_privilege('anon', f::regprocedure, 'EXECUTE') then
      raise exception '20261202010000: anon puede ejecutar %', f;
    end if;
  end loop;
  if not has_function_privilege('anon', 'public.acceso_ok()'::regprocedure, 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.acceso_ok()'::regprocedure, 'EXECUTE')
     or not has_function_privilege('anon', 'public.acceso_rol()'::regprocedure, 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.acceso_rol()'::regprocedure, 'EXECUTE') then
    raise exception '20261202010000: acceso_ok() y acceso_rol() deben poder ejecutarse por anon y authenticated';
  end if;
  if has_function_privilege('authenticated', 'public.vincular_equipo(uuid, uuid, text, jsonb, text, text, text, text)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.acceso_estado_de(uuid, uuid)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.acceso_guardia_clave()'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.acceso_bloqueada_no_reparto()'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.acceso_registrar_clave_cambiada()'::regprocedure, 'EXECUTE') then
    raise exception '20261202010000: authenticated no debe ejecutar vincular_equipo, acceso_estado_de ni acceso_guardia_clave';
  end if;
  if not has_function_privilege('authenticated', 'public.acceso_panel()'::regprocedure, 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.estado_de_acceso()'::regprocedure, 'EXECUTE') then
    raise exception '20261202010000: authenticated debe poder ejecutar acceso_panel() y estado_de_acceso()';
  end if;

  -- Las tres funciones de acceso NO se revocan a nadie (49 políticas TO public).
  foreach f in array array['public.is_agent()', 'public.is_supervisor_or_admin()']
  loop
    if not has_function_privilege('anon', f::regprocedure, 'EXECUTE')
       or not has_function_privilege('authenticated', f::regprocedure, 'EXECUTE') then
      raise exception '20261202010000: % perdió EXECUTE para anon/authenticated', f;
    end if;
  end loop;
  if not has_function_privilege('authenticated', 'public.can_read_inventory()'::regprocedure, 'EXECUTE') then
    raise exception '20261202010000: can_read_inventory() perdió EXECUTE para authenticated';
  end if;
  if not exists (select 1 from pg_proc where oid = 'public.is_agent()'::regprocedure and prosecdef and prosrc like '%acceso_rol%')
     or not exists (select 1 from pg_proc where oid = 'public.is_supervisor_or_admin()'::regprocedure and prosecdef and prosrc like '%acceso_rol%')
     or not exists (select 1 from pg_proc where oid = 'public.can_read_inventory()'::regprocedure and prosecdef and prosrc like '%acceso_rol%')
  then
    raise exception '20261202010000: is_agent/is_supervisor_or_admin/can_read_inventory debían comparar acceso_rol() y seguir siendo security definer';
  end if;

  if not exists (
    select 1 from pg_policy
     where polrelid = 'public.agents'::regclass and polname = 'agents_select_self'
       and pg_get_expr(polqual, polrelid) like '%acceso_ok%'
       and pg_get_expr(polqual, polrelid) like '%seguridad%'
       and pg_get_expr(polqual, polrelid) like '%acceso_token_cerrado%'
  ) then
    raise exception '20261202010000: agents_select_self debía llevar acceso_ok(), la excepción de seguridad y acceso_token_cerrado()';
  end if;
  if not exists (
    select 1 from pg_policy
     where polrelid = 'public.agents'::regclass and polname = 'agents_update_self'
       and pg_get_expr(polqual, polrelid) like '%acceso_ok%'
       and pg_get_expr(polwithcheck, polrelid) like '%acceso_ok%'
       and pg_get_expr(polqual, polrelid) like '%seguridad%'
       and pg_get_expr(polwithcheck, polrelid) like '%seguridad%'
       and pg_get_expr(polqual, polrelid) like '%caja%'
  ) then
    raise exception '20261202010000: agents_update_self debía llevar acceso_ok() y excluir a seguridad y caja en using y with check';
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.agents'::regclass and tgname = 'agents_role_guard' and not tgisinternal
       and pg_get_triggerdef(oid) not like '%UPDATE OF%'
  ) then
    raise exception '20261202010000: agents_role_guard debía quedar como BEFORE UPDATE de toda la fila';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.enforce_agents_role_guard()'::regprocedure) then
    raise exception '20261202010000: enforce_agents_role_guard debe seguir siendo security invoker';
  end if;
  if not exists (
    select 1 from pg_proc where oid = 'public.handle_new_agent()'::regprocedure and prosecdef and prosrc like '%seguridad%'
  ) then
    raise exception '20261202010000: handle_new_agent() no conoce el rol seguridad';
  end if;
  if has_function_privilege('anon', 'public.handle_new_agent()'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.handle_new_agent()'::regprocedure, 'EXECUTE') then
    raise exception '20261202010000: handle_new_agent() quedó ejecutable por anon/authenticated';
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.agents'::regclass and tgname = 'acceso_bloqueada_no_reparto' and not tgisinternal
  ) then
    raise exception '20261202010000: falta el trigger acceso_bloqueada_no_reparto sobre agents';
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'auth.users'::regclass and tgname = 'acceso_guardia_clave' and not tgisinternal
  ) then
    raise exception '20261202010000: falta el trigger acceso_guardia_clave sobre auth.users';
  end if;
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'auth.users'::regclass and tgname = 'acceso_registrar_clave_cambiada' and not tgisinternal
  ) then
    raise exception '20261202010000: falta el trigger acceso_registrar_clave_cambiada sobre auth.users';
  end if;

  -- Las cinco políticas de T8 exigen is_agent() en el using (y en el with check si lo tienen).
  foreach f in array array['notes.notes_update', 'notes.notes_delete', 'ai_lessons.ai_lessons_update', 'ai_lessons.ai_lessons_delete', 'stickers.stickers_delete']
  loop
    if not exists (
      select 1 from pg_policy
       where polrelid = ('public.' || split_part(f, '.', 1))::regclass and polname = split_part(f, '.', 2)
         and pg_get_expr(polqual, polrelid) like '%is_agent%'
         and (polwithcheck is null or pg_get_expr(polwithcheck, polrelid) like '%is_agent%')
    ) then
      raise exception '20261202010000: la política % debía exigir is_agent()', f;
    end if;
  end loop;

  raise notice '20261202010000: autoverificación del acceso por equipo correcta.';
end
$$;

-- Sin esto PostgREST puede seguir sirviendo el esquema cacheado hasta que
-- alguien lo recargue a mano (hallazgo M1, 19/9/2026).
notify pgrst, 'reload schema';

-- Cierra el `begin;` de la cabecera (ver el bloque de `lock table`).
commit;
