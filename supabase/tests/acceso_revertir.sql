-- ===========================================================================
-- La salida de emergencia del acceso por equipo (2/12/2026, plan "El CRM solo
-- abre en las computadoras del negocio", revisión F1; script
-- scripts/sql/acceso-revertir.sql, migración 20261202010000)
--
-- Lo que fija: con la exigencia ENCENDIDA y el mecanismo funcionando, un asesor
-- sin equipo no ve nada; DESPUÉS de correr el script de reversión (el MISMO
-- archivo que usa el VPS, vía `\i`), ese asesor vuelve a ver sus filas, la
-- cuenta `seguridad` y una cuenta bloqueada siguen en cero, y cambiar una
-- contraseña vuelve a ser libre (los triggers de auth.users se fueron). Correrlo
-- dos veces no rompe nada.
--
-- Corre como `authenticated` con claims de verdad: como `postgres` salta la RLS
-- y no mediría nada. Termina en rollback; el script de reversión lleva su
-- propio `commit;`, que aquí se salta con la variable `sin_commit` (ver su
-- última sección). La ruta del `\i` es relativa a la raíz del repo:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/acceso_revertir.sql
-- (en local, con `docker exec`, copiar el repo al contenedor y usar `-w`; ver
-- CLAUDE.md, "Un test de supabase/tests/ que hace \i de una migración").
-- ===========================================================================

begin;

create temporary table _errores (msg text) on commit drop;
grant insert on _errores to authenticated, anon, service_role;

create temporary table _base (tabla text primary key, n bigint) on commit drop;
grant select on _base to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Ayudantes (los mismos que acceso_por_equipo.sql, los que hacen falta)
-- ---------------------------------------------------------------------------
create or replace function pg_temp.probar(q text) returns text
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return 'filas=' || n;
exception when others then
  return 'error ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.escalar(q text) returns text
language plpgsql as $$
declare
  v text;
begin
  execute q into v;
  return coalesce(v, '(null)');
exception when others then
  return 'error ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.esperar(etiqueta text, q text, patron text) returns void
language plpgsql as $$
declare
  r text;
begin
  r := pg_temp.probar(q);
  if r !~ patron then
    insert into _errores(msg) values (format('%s: se esperaba /%s/ y salió "%s".', etiqueta, patron, r));
  end if;
end $$;

create or replace function pg_temp.esperar_escalar(etiqueta text, q text, patron text) returns void
language plpgsql as $$
declare
  r text;
begin
  r := pg_temp.escalar(q);
  if r !~ patron then
    insert into _errores(msg) values (format('%s: se esperaba /%s/ y salió "%s".', etiqueta, patron, r));
  end if;
end $$;

create or replace function pg_temp.olvidar() returns void
language plpgsql as $$
begin
  perform set_config('sbk.acceso_clave', '', true);
  perform set_config('sbk.acceso_valor', '', true);
end $$;

-- Pasa a `authenticated` con los claims de una sesión (sin `session_id`: estas
-- cuentas no tienen ningún equipo).
create or replace function pg_temp.como(p_sub uuid) returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'aal', 'aal1',
                       'iat', floor(extract(epoch from now()))::bigint)::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform pg_temp.olvidar();
  execute 'set local role authenticated';
end $$;

create or replace function pg_temp.como_postgres() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform pg_temp.olvidar();
end $$;

-- Cuántas filas ve el rol actual en messages, contacts y products (y agents,
-- salvo que `con_agents` sea false: la cuenta seguridad lee su propia fila).
create or replace function pg_temp.ver(etiqueta text, esperado text, con_agents boolean default true) returns void
language plpgsql as $$
declare
  t text;
  v bigint;
  e bigint;
begin
  foreach t in array case when con_agents then array['messages', 'contacts', 'products', 'agents']
                          else array['messages', 'contacts', 'products'] end loop
    begin
      execute format('select count(*) from public.%I', t) into v;
    exception when others then
      insert into _errores(msg) values (format('%s: select count(*) from %s lanzó %s: %s.', etiqueta, t, sqlstate, sqlerrm));
      continue;
    end;
    if esperado = 'todo' then
      select n into e from _base where tabla = t;
    else
      e := 0;
    end if;
    if v is distinct from e then
      insert into _errores(msg) values (format('%s: %s devolvió %s fila(s), se esperaban %s.', etiqueta, t, v, e));
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Fixtures (como postgres)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('ad000000-0000-0000-0000-00000000000a', 'rev-a@sbk.test',  jsonb_build_object('display_name', 'A (asesor)'),   '{}'::jsonb),
  ('ad000000-0000-0000-0000-0000000000b1', 'rev-bl@sbk.test', jsonb_build_object('display_name', 'BL (se va)'),   '{}'::jsonb),
  ('ad000000-0000-0000-0000-0000000000c0', 'rev-c@sbk.test',  jsonb_build_object('display_name', 'C (caja)'),     '{"role":"caja"}'::jsonb),
  ('ad000000-0000-0000-0000-000000000051', 'rev-s@sbk.test',  jsonb_build_object('display_name', 'S (supervisor)'), '{"role":"supervisor"}'::jsonb),
  ('ad000000-0000-0000-0000-00000000005e', 'rev-sg@sbk.test', jsonb_build_object('display_name', 'SG (seguridad)'), '{"role":"seguridad"}'::jsonb);

insert into public.whatsapp_channels (id, label, phone_number) values
  ('ad0c0000-0000-0000-0000-000000000000', 'Canal de prueba revertir acceso', '+580000008000');
insert into public.contacts (id, phone_number) values
  ('ad0b0000-0000-0000-0000-000000000001', '+580000008001');
insert into public.conversations (id, contact_id, whatsapp_channel_id)
values ('ad0d0000-0000-0000-0000-000000000001', 'ad0b0000-0000-0000-0000-000000000001', 'ad0c0000-0000-0000-0000-000000000000');
insert into public.messages (conversation_id, direction, sender_type, message_type, content)
values ('ad0d0000-0000-0000-0000-000000000001', 'inbound', 'customer', 'text', 'hola, ¿tienen pastillas de freno?');
insert into public.products (id, name, price, currency, stock_quantity)
values ('ad0f0000-0000-0000-0000-000000000001', 'PASTILLA DE FRENO PRUEBA REVERTIR', 5, 'USD', 3);

-- Línea base: lo que ve postgres (sin RLS), cuentas de arriba incluidas.
insert into _base (tabla, n)
select 'messages', count(*) from public.messages
union all select 'contacts', count(*) from public.contacts
union all select 'products', count(*) from public.products
union all select 'agents', count(*) from public.agents;

do $$
begin
  if exists (select 1 from _base where tabla in ('messages', 'contacts', 'products') and n = 0) then
    insert into _errores(msg) values ('La base de pruebas no tiene mensajes, contactos o productos: el test no mediría nada.');
  end if;
  if to_regclass('public.acceso_config') is null then
    insert into _errores(msg) values ('Falta la migración 20261202010000: el test no tiene qué revertir.');
  end if;
end $$;

-- BL está bloqueada desde el principio (la reversión no la toca).
insert into public.acceso_cuentas_bloqueadas (agent_id) values ('ad000000-0000-0000-0000-0000000000b1');

-- ---------------------------------------------------------------------------
-- 1. ANTES: el mecanismo encendido encierra a quien no tiene equipo
-- ---------------------------------------------------------------------------
-- Eventos de reversión que la base ya traía (una corrida real o manual previa):
-- el test cuenta solo los que deja él.
insert into _base (tabla, n)
select 'eventos_rev', count(*) from public.acceso_eventos where accion = 'exigir_apagar' and detalle ->> 'via' = 'script_revertir';

update public.acceso_config set exigir = true where id = 1;
select set_config('sbk.acceso_guardia_estricta', 'on', true);

select pg_temp.como('ad000000-0000-0000-0000-00000000000a');
select pg_temp.ver('(1) antes: A sin equipo y con la exigencia encendida no ve nada', 'nada');
select pg_temp.como('ad000000-0000-0000-0000-00000000005e');
select pg_temp.ver('(1) antes: seguridad no ve nada', 'nada', false);

select pg_temp.como_postgres();
select pg_temp.esperar('(1) antes: con una cuenta seguridad, cambiar una contraseña = 42501 del trigger',
  $q$update auth.users set encrypted_password = 'nueva-1' where id = 'ad000000-0000-0000-0000-00000000000a'$q$,
  '^error 42501: La contraseña de una cuenta solo la cambia la cuenta de seguridad');
select pg_temp.esperar_escalar('(1) antes: los dos triggers existen',
  $q$select count(*)::text from pg_trigger where tgrelid = 'auth.users'::regclass and tgname in ('acceso_guardia_clave', 'acceso_registrar_clave_cambiada') and not tgisinternal$q$,
  '^2$');

-- ---------------------------------------------------------------------------
-- 2. El script de reversión, el MISMO archivo que usa el VPS
-- ---------------------------------------------------------------------------
\set sin_commit 1
\i scripts/sql/acceso-revertir.sql

-- ---------------------------------------------------------------------------
-- 3. DESPUÉS
-- ---------------------------------------------------------------------------
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(3) la exigencia quedó apagada',
  'select exigir::text from public.acceso_config where id = 1', '^false$');
select pg_temp.esperar_escalar('(3) dejó su rastro con via = script_revertir',
  $q$select (count(*) - (select n from _base where tabla = 'eventos_rev'))::text from public.acceso_eventos where accion = 'exigir_apagar' and detalle ->> 'via' = 'script_revertir'$q$, '^1$');
select pg_temp.esperar_escalar('(3) conserva las tablas, los datos y la cuenta bloqueada',
  $q$select count(*)::text from public.acceso_cuentas_bloqueadas where agent_id = 'ad000000-0000-0000-0000-0000000000b1'$q$, '^1$');
select pg_temp.esperar_escalar('(3) los dos triggers de auth.users se fueron',
  $q$select count(*)::text from pg_trigger where tgrelid = 'auth.users'::regclass and tgname in ('acceso_guardia_clave', 'acceso_registrar_clave_cambiada') and not tgisinternal$q$,
  '^0$');
select pg_temp.esperar_escalar('(3) conserva las funciones acceso_* (no se borra el mecanismo)',
  $q$select count(*)::text from pg_proc where pronamespace = 'public'::regnamespace and proname in ('acceso_ok', 'acceso_rol', 'estado_de_acceso', 'acceso_exigir')$q$, '^4$');

-- El asesor sin equipo vuelve a ver sus filas.
select pg_temp.como('ad000000-0000-0000-0000-00000000000a');
select pg_temp.ver('(3) después: A sin equipo ve todo', 'todo');
select pg_temp.esperar_escalar('(3) después: is_agent() de A', 'select public.is_agent()::text', '^true$');
select pg_temp.esperar_escalar('(3) después: is_supervisor_or_admin() de A', 'select public.is_supervisor_or_admin()::text', '^false$');

select pg_temp.como('ad000000-0000-0000-0000-000000000051');
select pg_temp.ver('(3) después: el supervisor sin equipo ve todo', 'todo');
select pg_temp.esperar_escalar('(3) después: is_supervisor_or_admin() del supervisor', 'select public.is_supervisor_or_admin()::text', '^true$');

-- La caja: inventario sí, mensajes no.
select pg_temp.como('ad000000-0000-0000-0000-0000000000c0');
select pg_temp.esperar_escalar('(3) después: la caja ve los productos',
  'select (count(*) = (select n from _base where tabla = ''products''))::text from public.products', '^true$');
select pg_temp.esperar_escalar('(3) después: la caja no ve mensajes', 'select count(*)::text from public.messages', '^0$');
select pg_temp.esperar_escalar('(3) después: is_agent() de la caja', 'select public.is_agent()::text', '^false$');

-- seguridad sigue sin entrar al CRM (lee solo su propia fila de agents).
select pg_temp.como('ad000000-0000-0000-0000-00000000005e');
select pg_temp.ver('(3) después: seguridad sigue en cero', 'nada', false);
select pg_temp.esperar_escalar('(3) después: seguridad lee solo su fila de agents',
  'select count(*)::text from public.agents', '^1$');
select pg_temp.esperar_escalar('(3) después: is_agent() de seguridad', 'select public.is_agent()::text', '^false$');
select pg_temp.esperar_escalar('(3) después: can_read_inventory() de seguridad', 'select public.can_read_inventory()::text', '^false$');
select pg_temp.esperar_escalar('(3) después: is_supervisor_or_admin() de seguridad', 'select public.is_supervisor_or_admin()::text', '^false$');
select pg_temp.esperar('(3) después: seguridad no edita su fila de agents',
  $q$update public.agents set is_active = true where id = 'ad000000-0000-0000-0000-00000000005e'$q$, '^filas=0$');

-- La cuenta bloqueada sigue en cero, con la exigencia apagada y sin equipo.
select pg_temp.como('ad000000-0000-0000-0000-0000000000b1');
select pg_temp.ver('(3) después: la cuenta bloqueada sigue en cero', 'nada');
select pg_temp.esperar_escalar('(3) después: is_agent() de la bloqueada', 'select public.is_agent()::text', '^false$');
select pg_temp.esperar_escalar('(3) después: can_read_inventory() de la bloqueada', 'select public.can_read_inventory()::text', '^false$');

-- Cambiar una clave vuelve a funcionar (el gancho estricto sigue encendido:
-- si el trigger existiera, rechazaría) y ya no deja registro.
select pg_temp.como_postgres();
select pg_temp.esperar('(3) después: cambiar una contraseña vuelve a pasar',
  $q$update auth.users set encrypted_password = 'nueva-2' where id = 'ad000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');
select pg_temp.esperar_escalar('(3) después: y no queda fila en acceso_claves_cambiadas',
  $q$select count(*)::text from public.acceso_claves_cambiadas where agent_id = 'ad000000-0000-0000-0000-00000000000a'$q$, '^0$');

-- Desbloquear NO ocurre solo, y el bloque opcional (comentado) tampoco corre.
select pg_temp.esperar_escalar('(3) la cuenta bloqueada sigue en la tabla',
  $q$select count(*)::text from public.acceso_cuentas_bloqueadas$q$, '^1$');

-- ---------------------------------------------------------------------------
-- 4. Idempotente: una segunda corrida no cambia nada
-- ---------------------------------------------------------------------------
\i scripts/sql/acceso-revertir.sql

select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(4) la segunda corrida deja su segundo rastro',
  $q$select (count(*) - (select n from _base where tabla = 'eventos_rev'))::text from public.acceso_eventos where accion = 'exigir_apagar' and detalle ->> 'via' = 'script_revertir'$q$, '^2$');
select pg_temp.como('ad000000-0000-0000-0000-00000000000a');
select pg_temp.ver('(4) después de dos corridas: A sigue viendo todo', 'todo');
select pg_temp.como('ad000000-0000-0000-0000-0000000000b1');
select pg_temp.ver('(4) después de dos corridas: la bloqueada sigue en cero', 'nada');
select pg_temp.como('ad000000-0000-0000-0000-00000000005e');
select pg_temp.ver('(4) después de dos corridas: seguridad sigue en cero', 'nada', false);

-- ---------------------------------------------------------------------------
-- Resultado
-- ---------------------------------------------------------------------------
select pg_temp.como_postgres();
do $$
declare
  fallas text;
begin
  select string_agg('  - ' || msg, E'\n' order by msg) into fallas from _errores;
  if fallas is not null then
    raise exception E'acceso_revertir.sql roto (% error(es)):\n%', (select count(*) from _errores), fallas;
  end if;
end $$;

\echo 'acceso_revertir.sql: todas las aserciones pasaron.'

rollback;
