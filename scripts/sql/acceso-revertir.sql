-- ============================================================================
-- Revertir el mecanismo de acceso por equipo (2/12/2026, plan "El CRM solo abre
-- en las computadoras del negocio", revisión F1: la salida de emergencia cuando
-- falla el PROPIO mecanismo, no solo cuando la exigencia estorba).
--
-- CUÁNDO: si `acceso-apagar.sql` no alcanza porque el error está en el
-- mecanismo mismo -- `acceso_ok()`, `acceso_rol()` o `acceso_token_cerrado()`
-- lanzan una excepción o tardan de más, y por eso el CRM entero da error aunque
-- `acceso_config.exigir` esté en false --, o los triggers de `auth.users` rompen
-- el inicio de sesión o el cambio de contraseña. Para solo "no puedo entrar
-- porque se perdió el equipo aprobado", usa `acceso-apagar.sql`: es más chico y
-- no toca funciones ni políticas.
--
-- CÓMO: lo corre el Claude del VPS como `postgres`, a mano:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 \
--     -f - < scripts/sql/acceso-revertir.sql
-- Idempotente: se puede correr dos veces. Lleva su propio `begin;`/`commit;`
-- (el `lock table` exige un bloque de transacción real); con `psql -1` salen
-- dos WARNING inofensivos ("already a transaction in progress" y "no
-- transaction in progress").
--
-- QUÉ HACE, en una transacción:
--   1. Toma los mismos bloqueos que la migración, en el MISMO orden (auth.users
--      y después agents) -- ver el interbloqueo de `20261202010000`.
--   2. Pone `acceso_config.exigir = false` y deja la fila `exigir_apagar` en
--      `acceso_eventos` con `via = 'script_revertir'`.
--   3. Devuelve `is_agent()`, `is_supervisor_or_admin()`, `can_read_inventory()`,
--      `agents_select_self` y `agents_update_self` a su forma ANTERIOR a la
--      migración (20261013010000, rol caja), ADAPTADA en dos cosas: la cuenta
--      `seguridad` sigue sin entrar nunca al CRM (el rol existe desde la
--      migración y las formas viejas no lo conocen: sin esta adaptación sería
--      un asesor más), y una cuenta BLOQUEADA sigue bloqueada (las formas viejas
--      no tenían bloqueo: sin esto, reintegrar a alguien que se despidió).
--      Las cinco políticas de notes/ai_lessons/stickers no se tocan: ya llaman
--      a `is_agent()` y heredan lo de arriba.
--   4. Quita los dos triggers de `auth.users` (`acceso_guardia_clave` y
--      `acceso_registrar_clave_cambiada`): cambiar una contraseña vuelve a ser
--      libre, como antes.
--   5. Imprime el estado resultante.
--
-- QUÉ PROTECCIÓN SE PIERDE mientras esté revertido:
--   · Ya no se exige un equipo aprobado (tampoco se podría: la exigencia está
--     apagada y las puertas ni la consultan).
--   · Cambiar la contraseña de una cuenta ya no pasa por la cuenta de
--     seguridad.
--   · Cambiar una contraseña ya no cierra los tokens emitidos antes (los
--     tokens viejos siguen leyendo hasta que venzan).
--   · Una cuenta `seguridad` o una caja siguen cerradas al CRM, y las cuentas
--     bloqueadas siguen bloqueadas (esto NO se pierde a propósito).
-- NO desbloquea cuentas bloqueadas: para eso, el bloque opcional de abajo
-- (viene comentado) o /seguridad. No borra equipos, sesiones, historial ni
-- las funciones: `/seguridad` y las RPC `acceso_*` siguen existiendo.
--
-- CÓMO VOLVER: reaplicar la migración tal cual
--   docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 \
--     -f - < supabase/migrations/20261202010000_acceso_por_equipo.sql
-- Es idempotente: recrea las tres puertas, las dos políticas y los dos
-- triggers. La exigencia queda APAGADA hasta que se encienda desde /seguridad
-- (`acceso_exigir(true)`). Comprobado en local: revertir + reaplicar +
-- `supabase/tests/acceso_por_equipo.sql` en verde.
--
-- Prueba: `supabase/tests/acceso_revertir.sql` (define `sin_commit` para que
-- este archivo no cierre la transacción del test; con `-v sin_commit=1` o
-- `\set sin_commit 1` antes de `\i`, el `commit;` del final se omite).
-- ============================================================================
begin;

set local lock_timeout = '5s';

-- Mismo no-op silencioso que cuida la migración: sin transacción, `set local`
-- no vale. Con el `begin;` de arriba no debería pasar; cierra el caso de un
-- `lock_timeout` heredado en 0 por otro camino.
do $$
begin
  if current_setting('lock_timeout') in ('0', '0ms') then
    raise exception 'acceso-revertir: lock_timeout quedó en 0; correr con psql -1 -v ON_ERROR_STOP=1.';
  end if;
  if to_regclass('public.acceso_config') is null or to_regclass('public.acceso_cuentas_bloqueadas') is null then
    raise exception 'acceso-revertir: no existen las tablas acceso_*: ¿se aplicó la migración 20261202010000?';
  end if;
end $$;

-- Mismo orden que la migración (auth.users, luego agents): quien tome estos
-- locks en otro orden se interbloquea con una consulta en vuelo. ACCESS
-- EXCLUSIVE en los dos porque `drop trigger` y `drop policy` suben a ese modo
-- solos; pedirlo débil primero y subirlo después es el mismo ciclo.
lock table auth.users in access exclusive mode;
lock table public.agents in access exclusive mode;

-- (2) Exigencia apagada y rastro.
do $$
declare
  v_antes boolean;
begin
  select exigir into v_antes from public.acceso_config where id = 1;
  if v_antes is null then
    raise exception 'public.acceso_config no tiene su fila única: ¿se aplicó la migración 20261202010000?';
  end if;

  update public.acceso_config
     set exigir = false, cambiado_en = now(), cambiado_por = null
   where id = 1;

  insert into public.acceso_eventos (actor, accion, detalle)
  values (null, 'exigir_apagar', jsonb_build_object('antes', v_antes, 'via', 'script_revertir'));

  raise notice 'Exigencia de equipo autorizado APAGADA (antes: %).', v_antes;
end $$;

-- (3) Las tres puertas, como eran (20261013010000) y sin acceso_rol()/acceso_ok().
-- `create or replace` conserva el ACL: no se revoca ni se concede nada.
-- El bloqueo se lee DENTRO de la función (security definer): una política no
-- puede leer `acceso_cuentas_bloqueadas` con los privilegios de `authenticated`.
create or replace function public.is_agent()
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.agents a
    where a.id = auth.uid()
      and a.role not in ('caja', 'seguridad')
      and not exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = a.id)
  );
$$;

create or replace function public.is_supervisor_or_admin()
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.agents a
    where a.id = auth.uid()
      and a.role in ('supervisor', 'admin')
      and not exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = a.id)
  );
$$;

create or replace function public.can_read_inventory()
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from public.agents a
    where a.id = auth.uid()
      and a.role <> 'seguridad'
      and not exists (select 1 from public.acceso_cuentas_bloqueadas b where b.agent_id = a.id)
  );
$$;

-- Las dos políticas de la fila propia. `agents_select_self`: la cuenta
-- `seguridad` lee su fila (la necesita para entrar a /seguridad, igual que con
-- la migración) y los demás mientras no estén bloqueados (can_read_inventory
-- incluye a la caja, que la necesita para saber quién es). `agents_update_self`
-- conserva `role <> 'caja'` y el `with check` de 20260928050000.
drop policy if exists "agents_select_self" on public.agents;
create policy "agents_select_self" on public.agents
  for select to authenticated
  using (id = auth.uid() and (role = 'seguridad' or public.can_read_inventory()));

drop policy if exists "agents_update_self" on public.agents;
create policy "agents_update_self" on public.agents
  for update
  using (id = auth.uid() and role <> 'caja' and role <> 'seguridad' and public.is_agent())
  with check (id = auth.uid() and role <> 'caja' and role <> 'seguridad' and public.is_agent());

-- (4) Los dos triggers de auth.users.
drop trigger if exists acceso_guardia_clave on auth.users;
drop trigger if exists acceso_registrar_clave_cambiada on auth.users;

-- ---------------------------------------------------------------------------
-- OPCIONAL -- desbloquear cuentas bloqueadas. NO corre sola: descomenta UNA de
-- las dos líneas solo si el operador lo pidió. Sin esto, una cuenta bloqueada
-- sigue sin entrar aunque todo lo demás esté revertido (D6).
--   delete from public.acceso_cuentas_bloqueadas;                                  -- todas
--   delete from public.acceso_cuentas_bloqueadas where agent_id = '<uuid de la cuenta>';
-- (Una cuenta bloqueada quedó con `agents.is_active = false` y sin chats:
-- reactivarla es aparte, desde la cartilla de agentes.)
-- ---------------------------------------------------------------------------

-- Autoverificación contra el catálogo real.
do $$
begin
  if exists (
    select 1 from pg_proc
     where oid in ('public.is_agent()'::regprocedure, 'public.is_supervisor_or_admin()'::regprocedure, 'public.can_read_inventory()'::regprocedure)
       and (prosrc like '%acceso_rol%' or prosrc like '%acceso_ok%' or prosrc like '%acceso_token_cerrado%')
  ) then
    raise exception 'acceso-revertir: una de las tres puertas sigue consultando el mecanismo de acceso';
  end if;
  if exists (
    select 1 from pg_policy
     where polrelid = 'public.agents'::regclass and polname in ('agents_select_self', 'agents_update_self')
       and (pg_get_expr(polqual, polrelid) like '%acceso_ok%' or pg_get_expr(polqual, polrelid) like '%acceso_token_cerrado%'
            or coalesce(pg_get_expr(polwithcheck, polrelid), '') like '%acceso_ok%')
  ) then
    raise exception 'acceso-revertir: una política de agents sigue consultando acceso_ok()/acceso_token_cerrado()';
  end if;
  if exists (
    select 1 from pg_trigger
     where tgrelid = 'auth.users'::regclass and tgname in ('acceso_guardia_clave', 'acceso_registrar_clave_cambiada') and not tgisinternal
  ) then
    raise exception 'acceso-revertir: quedó un trigger acceso_* en auth.users';
  end if;
  raise notice 'acceso-revertir: puertas, políticas y triggers devueltos a su forma anterior.';
end $$;

-- Sin esto PostgREST puede seguir sirviendo el esquema cacheado.
notify pgrst, 'reload schema';

-- Estado resultante.
select exigir, cambiado_en, cambiado_por from public.acceso_config where id = 1;
select count(*) as cuentas_bloqueadas from public.acceso_cuentas_bloqueadas;
select en, accion, detalle from public.acceso_eventos order by id desc limit 3;

-- La prueba (supabase/tests/acceso_revertir.sql) define `sin_commit` para no
-- cerrar su propia transacción; en un uso normal esta rama no se toma.
\if :{?sin_commit}
\else
commit;
\endif
