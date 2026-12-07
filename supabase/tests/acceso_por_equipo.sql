-- ===========================================================================
-- El CRM solo abre en las computadoras del negocio (2/12/2026, plan
-- docs/planes/2026-12-02-acceso-por-equipo.md, T1; migración
-- 20261202010000_acceso_por_equipo.sql)
--
-- La regla que fija: con la exigencia encendida, una persona con correo y
-- contraseña válidos que no tenga una sesión vinculada a un equipo APROBADO y
-- vigente no obtiene ni un mensaje, ni un cliente, ni un precio, ni su propia
-- fila de `agents`: hablándole directo a la base. Con la exigencia apagada
-- (como nace) el acceso de las cuentas actuales no cambia.
--
-- Corre como `authenticated` con claims de verdad (`sub`, `session_id`, `aal`,
-- `amr`) -- como `postgres` se salta la RLS y no mediría nada. En cada rechazo
-- exige el SQLSTATE Y el mensaje de la función o el trigger correcto, no el de
-- otra barrera (un permiso de tabla que rechaza antes taparía una función rota).
--
-- La memoria de `acceso_ok()` (sbk.acceso_clave / sbk.acceso_valor) vive lo que
-- la transacción: dentro de ESTE test, que es una sola, un cambio de estado del
-- equipo hecho entre dos pasos con las MISMAS claims no se vería. Por eso
-- `pg_temp.como()` reinicia las dos variables al cambiar de sesión, salvo en la
-- sección 4, que mide justo lo contrario: que cambiar de `session_id` SIN
-- reiniciarlas dé el resultado de la sesión nueva (lo que hace Realtime con cada
-- suscriptor).
--
-- Transacción con rollback: no deja nada en la base. Se corre con
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/acceso_por_equipo.sql
-- ===========================================================================

begin;

create temporary table _errores (msg text) on commit drop;
grant insert on _errores to authenticated, anon, service_role;

create temporary table _base (tabla text primary key, n bigint) on commit drop;
grant select on _base to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Ayudantes
-- ---------------------------------------------------------------------------
-- Ejecuta una sentencia con los privilegios del rol actual y devuelve
-- "filas=N" o "error <sqlstate>: <mensaje>".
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

-- Ejecuta un `select` de una sola columna y devuelve el valor como texto.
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

create or replace function pg_temp.fallar(msg text) returns void
language plpgsql as $$
begin
  insert into _errores(msg) values (msg);
end $$;

-- Reinicia la memoria de acceso_ok() (ver la cabecera).
create or replace function pg_temp.olvidar() returns void
language plpgsql as $$
begin
  perform set_config('sbk.acceso_clave', '', true);
  perform set_config('sbk.acceso_valor', '', true);
end $$;

-- Pasa a `authenticated` con los claims de una sesión.
create or replace function pg_temp.como(
  p_sub uuid,
  p_sid text default null,
  p_aal text default 'aal1',
  p_amr jsonb default null,
  p_olvidar boolean default true,
  -- 2/12/2026: el `iat` del token. 'ahora' = el segundo de esta transacción (un
  -- token recién emitido); 'ninguno' = sin la clave; un número de segundos
  -- desde 1970; cualquier otro texto viaja como texto (un iat ilegible).
  p_iat text default 'ahora'
) returns void
language plpgsql as $$
declare
  v_claims jsonb;
begin
  execute 'reset role';
  v_claims := jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal);
  if p_iat = 'ahora' then
    v_claims := v_claims || jsonb_build_object('iat', floor(extract(epoch from now()))::bigint);
  elsif p_iat ~ '^[0-9]+$' then
    v_claims := v_claims || jsonb_build_object('iat', p_iat::bigint);
  elsif p_iat <> 'ninguno' then
    v_claims := v_claims || jsonb_build_object('iat', p_iat);
  end if;
  if p_sid is not null then v_claims := v_claims || jsonb_build_object('session_id', p_sid); end if;
  if p_amr is not null then v_claims := v_claims || jsonb_build_object('amr', p_amr); end if;
  perform set_config('request.jwt.claims', v_claims::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  if p_olvidar then perform pg_temp.olvidar(); end if;
  execute 'set local role authenticated';
end $$;

-- Sesión de seguridad: aal2 y un `totp` en `amr` de hace `p_horas` horas.
create or replace function pg_temp.como_seg(p_sub uuid, p_horas numeric default 1, p_iat text default 'ahora') returns void
language plpgsql as $$
begin
  perform pg_temp.como(
    p_sub, 'ac5e0000-0000-0000-0000-0000000000a1', 'aal2',
    jsonb_build_array(
      jsonb_build_object('method', 'password', 'timestamp', (extract(epoch from now()) - 7200)::bigint),
      jsonb_build_object('method', 'totp', 'timestamp', (extract(epoch from now()) - p_horas * 3600)::bigint)
    ),
    p_iat => p_iat
  );
end $$;

create or replace function pg_temp.como_anon() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform pg_temp.olvidar();
  execute 'set local role anon';
end $$;

create or replace function pg_temp.como_service() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform pg_temp.olvidar();
  execute 'set local role service_role';
end $$;

create or replace function pg_temp.como_postgres() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform pg_temp.olvidar();
end $$;

-- Cuántas filas ve el rol actual en cada una de las cuatro tablas de la regla.
create or replace function pg_temp.ver(etiqueta text, esperado text) returns void
language plpgsql as $$
declare
  t text;
  v bigint;
  e bigint;
begin
  foreach t in array array['messages', 'contacts', 'products', 'agents'] loop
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
  ('ac000000-0000-0000-0000-00000000000a', 'acc-a@sbk.test',  jsonb_build_object('display_name', 'A (asesor)'),     '{}'::jsonb),
  ('ac000000-0000-0000-0000-00000000000b', 'acc-b@sbk.test',  jsonb_build_object('display_name', 'B (asesor)'),     '{}'::jsonb),
  ('ac000000-0000-0000-0000-000000000051', 'acc-s@sbk.test',  jsonb_build_object('display_name', 'S (supervisor)'), '{"role":"supervisor"}'::jsonb),
  ('ac000000-0000-0000-0000-0000000000ad', 'acc-ad@sbk.test', jsonb_build_object('display_name', 'AD (admin)'),     '{"role":"admin"}'::jsonb),
  ('ac000000-0000-0000-0000-0000000000c0', 'acc-c@sbk.test',  jsonb_build_object('display_name', 'C (caja)'),       '{"role":"caja"}'::jsonb),
  ('ac000000-0000-0000-0000-0000000000b1', 'acc-bl@sbk.test', jsonb_build_object('display_name', 'BL (se va)'),     '{}'::jsonb),
  ('ac000000-0000-0000-0000-00000000000f', 'acc-v@sbk.test',  jsonb_build_object('display_name', 'V (equipos)'),    '{}'::jsonb);

-- Canal, contactos y conversaciones de los fixtures (la sección 8 los usa).
insert into public.whatsapp_channels (id, label, phone_number) values
  ('ac0c0000-0000-0000-0000-000000000000', 'Canal de prueba acceso por equipo', '+580000007000');
insert into public.contacts (id, phone_number) values
  ('ac0b0000-0000-0000-0000-000000000001', '+580000007001'),
  ('ac0b0000-0000-0000-0000-000000000002', '+580000007002'),
  ('ac0b0000-0000-0000-0000-000000000003', '+580000007003'),
  ('ac0b0000-0000-0000-0000-000000000004', '+580000007004'),
  ('ac0b0000-0000-0000-0000-000000000005', '+580000007005');
insert into public.conversations (id, contact_id, whatsapp_channel_id) values
  ('ac0d0000-0000-0000-0000-000000000001', 'ac0b0000-0000-0000-0000-000000000001', 'ac0c0000-0000-0000-0000-000000000000'),
  ('ac0d0000-0000-0000-0000-000000000002', 'ac0b0000-0000-0000-0000-000000000002', 'ac0c0000-0000-0000-0000-000000000000'),
  ('ac0d0000-0000-0000-0000-000000000003', 'ac0b0000-0000-0000-0000-000000000003', 'ac0c0000-0000-0000-0000-000000000000'),
  ('ac0d0000-0000-0000-0000-000000000004', 'ac0b0000-0000-0000-0000-000000000004', 'ac0c0000-0000-0000-0000-000000000000'),
  ('ac0d0000-0000-0000-0000-000000000005', 'ac0b0000-0000-0000-0000-000000000005', 'ac0c0000-0000-0000-0000-000000000000');

-- Una conversación con un mensaje entrante y un producto: el test no depende de
-- que la base traiga datos de seed (el CI reconstruye desde las migraciones).
insert into public.contacts (id, phone_number) values ('ac0b0000-0000-0000-0000-000000000006', '+580000007006');
insert into public.conversations (id, contact_id, whatsapp_channel_id)
values ('ac0d0000-0000-0000-0000-000000000006', 'ac0b0000-0000-0000-0000-000000000006', 'ac0c0000-0000-0000-0000-000000000000');
insert into public.messages (conversation_id, direction, sender_type, message_type, content)
values ('ac0d0000-0000-0000-0000-000000000006', 'inbound', 'customer', 'text', 'hola, ¿tienen pastillas de freno?');
insert into public.products (id, name, price, currency, stock_quantity)
values ('ac0f0000-0000-0000-0000-000000000001', 'PASTILLA DE FRENO PRUEBA ACCESO', 5, 'USD', 3);

-- Baseline: lo que ve postgres (sin RLS) en las cuatro tablas de la regla,
-- incluidas las cuentas de arriba.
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
end $$;

-- Equipos: aprobado, pendiente, revocado y un móvil pendiente.
insert into public.acceso_equipos (id, huella, llave_publica, codigo, estado, tipo, nombre, aprobado_en) values
  ('ac0e0000-0000-0000-0000-000000000001', 'h-ok',   '{}'::jsonb, 'AAAAAA', 'aprobado',  'computadora', 'PC Mostrador', now()),
  ('ac0e0000-0000-0000-0000-000000000002', 'h-pend', '{}'::jsonb, 'BBBBBB', 'pendiente', 'computadora', null, null),
  ('ac0e0000-0000-0000-0000-000000000003', 'h-rev',  '{}'::jsonb, 'CCCCCC', 'revocado',  'computadora', 'PC vieja', now()),
  ('ac0e0000-0000-0000-0000-000000000004', 'h-mov',  '{}'::jsonb, 'DDDDDD', 'pendiente', 'movil', null, null);

-- Sesiones.
insert into public.acceso_sesiones (session_id, equipo_id, agent_id, valido_hasta) values
  ('ac5e0000-0000-0000-0000-000000000001', 'ac0e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000a', now() + interval '1 hour'),   -- A, equipo aprobado
  ('ac5e0000-0000-0000-0000-000000000002', 'ac0e0000-0000-0000-0000-000000000003', 'ac000000-0000-0000-0000-00000000000a', now() + interval '1 hour'),   -- A, equipo revocado
  ('ac5e0000-0000-0000-0000-000000000003', 'ac0e0000-0000-0000-0000-000000000002', 'ac000000-0000-0000-0000-00000000000a', now() + interval '1 hour'),   -- A, equipo pendiente
  ('ac5e0000-0000-0000-0000-000000000004', 'ac0e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000a', now() - interval '1 hour'),   -- A, vencida
  ('ac5e0000-0000-0000-0000-000000000005', 'ac0e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000b', now() + interval '1 hour'),   -- B
  ('ac5e0000-0000-0000-0000-000000000006', 'ac0e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-0000000000c0', now() + interval '1 hour'),   -- C (caja)
  ('ac5e0000-0000-0000-0000-000000000007', 'ac0e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000051', now() + interval '1 hour'),   -- S
  ('ac5e0000-0000-0000-0000-000000000008', 'ac0e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-0000000000ad', now() + interval '1 hour'),   -- AD
  ('ac5e0000-0000-0000-0000-000000000009', 'ac0e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-0000000000b1', now() + interval '1 hour');   -- BL

-- ===========================================================================
-- 1. Exigencia APAGADA (como nace): nada cambia para las cuentas de hoy
-- ===========================================================================
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(1) acceso_config nace apagada y con su fila única',
  $q$select exigir::text || ',' || (select count(*) from public.acceso_config) from public.acceso_config where id = 1$q$,
  '^false,1$');

-- A, sin ninguna sesión vinculada, ve todo lo de siempre.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a');
select pg_temp.ver('(1) exigencia apagada: A sin equipo ve todo', 'todo');
select pg_temp.esperar('(1) A: agents_update_self sigue funcionando (is_active propio)',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');
select pg_temp.esperar_escalar('(1) A sin equipo: estado permitido pero dice la verdad (sin_equipo)',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo')$q$,
  '^true,sin_equipo$');

-- Con la sesión pendiente: permitido, motivo y código reales.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000003');
select pg_temp.esperar_escalar('(1) A en equipo pendiente: permitido, motivo pendiente y su código',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo') || ',' || (public.estado_de_acceso() ->> 'codigo')$q$,
  '^true,pendiente,BBBBBB$');
select pg_temp.ver('(1) exigencia apagada: A en equipo pendiente ve todo', 'todo');

-- La caja conserva lo suyo: inventario sí, mensajes no.
select pg_temp.como('ac000000-0000-0000-0000-0000000000c0');
select pg_temp.esperar_escalar('(1) caja: ve los productos', 'select (count(*) = (select n from _base where tabla = ''products''))::text from public.products', '^true$');
select pg_temp.esperar_escalar('(1) caja: no ve mensajes', 'select count(*)::text from public.messages', '^0$');

-- El rol seguridad no es nada del CRM, apagada o no, y estado_de_acceso del que
-- no existe en agents no lo deja pasar.
select pg_temp.como('ac000000-0000-0000-0000-0000000000ff');
select pg_temp.esperar_escalar('(1) persona sin fila en agents: permitido false y sin_equipo',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo')$q$,
  '^false,sin_equipo$');

-- ===========================================================================
-- 2. Contraseñas sin ninguna cuenta `seguridad`: el trigger deja pasar
-- ===========================================================================
-- `session_user` no se puede cambiar sin ser superusuario, y este test corre
-- como `postgres`: el gancho `sbk.acceso_guardia_estricta` le quita a postgres
-- el pase (solo puede endurecer, nunca aflojar) para poder probar el rechazo.
select pg_temp.como_postgres();
select set_config('sbk.acceso_guardia_estricta', 'on', true);

select pg_temp.esperar('(2) sin cuentas seguridad: cambiar una contraseña pasa',
  $q$update auth.users set encrypted_password = 'nueva-1' where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');

-- Las dos cuentas de seguridad nacen con is_active = false y rol seguridad.
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('ac000000-0000-0000-0000-00000000005e', 'acc-sg@sbk.test',  jsonb_build_object('display_name', 'SG (seguridad)'),  '{"role":"seguridad"}'::jsonb),
  ('ac000000-0000-0000-0000-00000000005f', 'acc-sg2@sbk.test', jsonb_build_object('display_name', 'SG2 (seguridad)'), '{"role":"seguridad"}'::jsonb);

select pg_temp.esperar_escalar('(2) handle_new_agent: las dos cuentas de seguridad nacen role seguridad e is_active false',
  $q$select count(*)::text from public.agents where id in ('ac000000-0000-0000-0000-00000000005e', 'ac000000-0000-0000-0000-00000000005f') and role = 'seguridad' and not is_active$q$,
  '^2$');
-- La base de comparación de `agents` ya incluye a las dos cuentas de seguridad.
update _base set n = (select count(*) from public.agents) where tabla = 'agents';
select pg_temp.esperar('(2) agents_role_check rechaza un rol inventado',
  $q$update public.agents set role = 'jefe' where id = 'ac000000-0000-0000-0000-00000000000f'$q$, '^error 23514');

-- A partir de acá hay cuentas seguridad: el trigger se activa.
select pg_temp.esperar('(2) con cuentas seguridad y sin permiso: cambiar una contraseña = 42501 del trigger',
  $q$update auth.users set encrypted_password = 'nueva-2' where id = 'ac000000-0000-0000-0000-00000000000a'$q$,
  '^error 42501: La contraseña de una cuenta solo la cambia la cuenta de seguridad');
select pg_temp.esperar('(2) pero escribir la MISMA contraseña no es un cambio',
  $q$update auth.users set encrypted_password = encrypted_password where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');

-- Una baja de estado `agents` sirve de línea base de las cuentas.
select pg_temp.esperar_escalar('(2) acceso_config sigue apagada tras crear las cuentas', 'select exigir::text from public.acceso_config where id = 1', '^false$');

-- ===========================================================================
-- 3. Exigencia ENCENDIDA: sin equipo aprobado vigente no hay nada
-- ===========================================================================
select pg_temp.como_postgres();
update public.acceso_config set exigir = true where id = 1;

-- Sin sesión (ni siquiera un session_id en el token).
select pg_temp.como('ac000000-0000-0000-0000-00000000000a');
select pg_temp.ver('(3) A sin session_id', 'nada');
select pg_temp.esperar_escalar('(3) A sin session_id: no lee ni su propia fila (agents_select_self)',
  $q$select count(*)::text from public.agents where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^0$');
select pg_temp.esperar('(3) A sin equipo: agents_update_self afecta 0 filas',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=0$');
select pg_temp.esperar_escalar('(3) A sin equipo: estado_de_acceso dice permitido false',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo') || ',' || (public.estado_de_acceso() ->> 'exigir')$q$,
  '^false,sin_equipo,true$');

-- Un session_id que no es un uuid: 0 filas y NUNCA una excepción.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'esto-no-es-un-uuid');
select pg_temp.ver('(3) A con session_id mal formado', 'nada');

-- Una sesión que nadie vinculó.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-0000000000ff');
select pg_temp.ver('(3) A con una sesión no vinculada', 'nada');

-- Equipo APROBADO y vigente: ve todo.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.ver('(3) A en equipo aprobado', 'todo');
select pg_temp.esperar('(3) A aprobado: agents_update_self afecta 1 fila',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');
select pg_temp.esperar_escalar('(3) A aprobado: estado ok',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo') || ',' || coalesce(public.estado_de_acceso() ->> 'codigo', 'sin-codigo')$q$,
  '^true,ok,sin-codigo$');

-- Equipo revocado, pendiente, sesión vencida.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000002');
select pg_temp.ver('(3) A en equipo revocado', 'nada');
select pg_temp.esperar_escalar('(3) A revocado: estado revocado con el código del equipo',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo') || ',' || (public.estado_de_acceso() ->> 'codigo')$q$,
  '^false,revocado,CCCCCC$');

select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000003');
select pg_temp.ver('(3) A en equipo pendiente', 'nada');
select pg_temp.esperar_escalar('(3) A pendiente: estado pendiente con su código',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo') || ',' || (public.estado_de_acceso() ->> 'codigo')$q$,
  '^false,pendiente,BBBBBB$');

select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000004');
select pg_temp.ver('(3) A con la sesión vencida (valido_hasta pasado)', 'nada');
select pg_temp.esperar_escalar('(3) A vencida: estado vencido',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo')$q$, '^false,vencido$');

-- Sesión ajena (la de B presentada por A) y otro `sub` (la de A presentada por B).
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000005');
select pg_temp.ver('(3) A presentando la sesión de B', 'nada');
select pg_temp.como('ac000000-0000-0000-0000-00000000000b', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.ver('(3) B presentando la sesión de A (otro sub)', 'nada');
select pg_temp.como('ac000000-0000-0000-0000-00000000000b', 'ac5e0000-0000-0000-0000-000000000005');
select pg_temp.ver('(3) B con su propia sesión aprobada', 'todo');

-- Un móvil nunca está aprobado: ni por la tabla.
select pg_temp.como_postgres();
select pg_temp.esperar('(3) la tabla rechaza un móvil aprobado (check de D9)',
  $q$update public.acceso_equipos set estado = 'aprobado', nombre = 'Teléfono' where id = 'ac0e0000-0000-0000-0000-000000000004'$q$,
  '^error 23514: .*acceso_equipos_movil_no_aprobado');

-- La caja, con su equipo aprobado: inventario sí, el resto no. Sin equipo, nada.
select pg_temp.como('ac000000-0000-0000-0000-0000000000c0', 'ac5e0000-0000-0000-0000-000000000006');
select pg_temp.esperar_escalar('(3) caja aprobada: ve los productos', 'select (count(*) = (select n from _base where tabla = ''products''))::text from public.products', '^true$');
select pg_temp.esperar_escalar('(3) caja aprobada: sigue sin ver mensajes', 'select count(*)::text from public.messages', '^0$');
select pg_temp.como('ac000000-0000-0000-0000-0000000000c0');
select pg_temp.esperar_escalar('(3) caja SIN equipo: no ve productos', 'select count(*)::text from public.products', '^0$');

-- anon nunca ve nada, con la exigencia encendida o no.
select pg_temp.como_anon();
select pg_temp.ver('(3) anon', 'nada');

-- ===========================================================================
-- 4. La memoria de acceso_ok() distingue sesiones dentro de la misma transacción
-- ===========================================================================
-- SIN reiniciar sbk.acceso_clave/sbk.acceso_valor entre pasos (p_olvidar =>
-- false): cambiar de `session_id` (o de `sub`) tiene que dar el resultado de la
-- sesión nueva, no el que quedó recordado de la anterior.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.ver('(4) memoria: A aprobado', 'todo');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000003', p_olvidar => false);
select pg_temp.ver('(4) memoria: A cambia a su sesión pendiente (mismo sub, otro session_id)', 'nada');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_olvidar => false);
select pg_temp.ver('(4) memoria: A vuelve a la aprobada', 'todo');
select pg_temp.como('ac000000-0000-0000-0000-00000000000b', 'ac5e0000-0000-0000-0000-000000000001', p_olvidar => false);
select pg_temp.ver('(4) memoria: B con la sesión de A (otro sub, misma sesión)', 'nada');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_olvidar => false);
select pg_temp.ver('(4) memoria: A otra vez', 'todo');

-- La memoria no sobrevive a la transacción: lo comprueba la autoverificación de
-- más abajo con set_config (tercer argumento true). Aquí solo se fija que
-- reiniciarla fuerza a recalcular con el estado nuevo.
select pg_temp.como_postgres();
update public.acceso_equipos set estado = 'revocado' where id = 'ac0e0000-0000-0000-0000-000000000001';
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_olvidar => false);
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.ver('(4) revocar el equipo corta a A (tras reiniciar la memoria)', 'nada');
select pg_temp.como_postgres();
update public.acceso_equipos set estado = 'aprobado' where id = 'ac0e0000-0000-0000-0000-000000000001';

-- acceso_rol(): el rol con acceso, o '' (jamás null) sin fila o sin acceso.
select pg_temp.como_anon();
select pg_temp.esperar_escalar('(4) acceso_rol() de anon es la cadena vacía, no null', 'select ''[''||public.acceso_rol()||'']''', '^\[\]$');
select pg_temp.como('ac000000-0000-0000-0000-0000000000ff');
select pg_temp.esperar_escalar('(4) acceso_rol() de quien no tiene fila en agents es la cadena vacía', 'select ''[''||public.acceso_rol()||'']''', '^\[\]$');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000003');
select pg_temp.esperar_escalar('(4) acceso_rol() de A sin equipo aprobado es la cadena vacía', 'select ''[''||public.acceso_rol()||'']''', '^\[\]$');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.esperar_escalar('(4) acceso_rol() de A aprobado es su rol', 'select public.acceso_rol()', '^agent$');
select pg_temp.como('ac000000-0000-0000-0000-0000000000c0', 'ac5e0000-0000-0000-0000-000000000006');
select pg_temp.esperar_escalar('(4) la caja aprobada: acceso_rol() = caja, is_agent() = false, can_read_inventory() = true',
  'select public.acceso_rol() || '','' || public.is_agent()::text || '','' || public.can_read_inventory()::text', '^caja,false,true$');
select pg_temp.como('ac000000-0000-0000-0000-00000000005e', null, 'aal1');
select pg_temp.esperar_escalar('(4) seguridad: ni is_agent() ni is_supervisor_or_admin() ni can_read_inventory()',
  'select public.is_agent()::text || '','' || public.is_supervisor_or_admin()::text || '','' || public.can_read_inventory()::text', '^false,false,false$');

-- ===========================================================================
-- 5. es_seguridad() y el panel
-- ===========================================================================
-- La cuenta seguridad lee SU fila sin equipo (la necesita para entrar a
-- /seguridad desde cualquier sitio) y nada más del CRM.
select pg_temp.como('ac000000-0000-0000-0000-00000000005e', null, 'aal1');
select pg_temp.esperar_escalar('(5) seguridad sin equipo: lee su propia fila',
  $q$select count(*)::text from public.agents$q$, '^1$');
select pg_temp.esperar_escalar('(5) seguridad: no ve mensajes', 'select count(*)::text from public.messages', '^0$');
select pg_temp.esperar_escalar('(5) seguridad: no ve productos (can_read_inventory la excluye)', 'select count(*)::text from public.products', '^0$');
select pg_temp.esperar_escalar('(5) seguridad: no ve contactos', 'select count(*)::text from public.contacts', '^0$');
select pg_temp.esperar('(5) seguridad no edita ni su propia fila (agents_update_self)',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-00000000005e'$q$, '^filas=0$');
select pg_temp.esperar_escalar('(5) estado_de_acceso de seguridad: ok sin equipo',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo') || ',' || (public.estado_de_acceso() ->> 'rol')$q$, '^true,ok,seguridad$');

-- Sin aal2: 42501.
select pg_temp.esperar_escalar('(5) seguridad aal1: es_seguridad() = false', 'select public.es_seguridad()::text', '^false$');
select pg_temp.esperar_escalar('(5) seguridad aal1: acceso_panel() = 42501 de la función',
  'select public.acceso_panel()::text', '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede ver este panel');

-- aal2 pero sin `totp` en `amr` (solo password).
select pg_temp.como('ac000000-0000-0000-0000-00000000005e', 'ac5e0000-0000-0000-0000-0000000000a1', 'aal2',
  jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', (extract(epoch from now()) - 60)::bigint)));
select pg_temp.esperar_escalar('(5) aal2 sin totp en amr: es_seguridad() = false', 'select public.es_seguridad()::text', '^false$');
-- amr mal formado: false, no una excepción.
select pg_temp.como('ac000000-0000-0000-0000-00000000005e', 'ac5e0000-0000-0000-0000-0000000000a1', 'aal2', '"basura"'::jsonb);
select pg_temp.esperar_escalar('(5) amr que no es un arreglo: false sin excepción', 'select public.es_seguridad()::text', '^false$');
select pg_temp.como('ac000000-0000-0000-0000-00000000005e', 'ac5e0000-0000-0000-0000-0000000000a1', 'aal2',
  jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', 'no-es-numero')));
select pg_temp.esperar_escalar('(5) timestamp que no es número: false sin excepción', 'select public.es_seguridad()::text', '^false$');

-- El código del segundo factor de hace 13 h ya no vale (D12); el de hace 1 h sí.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 13);
select pg_temp.esperar_escalar('(5) totp de hace 13 h: es_seguridad() = false', 'select public.es_seguridad()::text', '^false$');
select pg_temp.esperar_escalar('(5) totp de hace 13 h: acceso_panel() = 42501',
  'select public.acceso_panel()::text', '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede ver este panel');
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 11.5);
select pg_temp.esperar_escalar('(5) totp de hace 11,5 h: todavía vale', 'select public.es_seguridad()::text', '^true$');
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);

-- Un admin con aal2 y totp NO es seguridad.
select pg_temp.como('ac000000-0000-0000-0000-0000000000ad', 'ac5e0000-0000-0000-0000-000000000008', 'aal2',
  jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', (extract(epoch from now()) - 60)::bigint)));
select pg_temp.esperar_escalar('(5) admin con aal2: es_seguridad() = false', 'select public.es_seguridad()::text', '^false$');
select pg_temp.esperar_escalar('(5) admin con aal2: acceso_panel() = 42501',
  'select public.acceso_panel()::text', '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede ver este panel');

-- Asesor, supervisor y caja aprobados tampoco.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.esperar_escalar('(5) asesor: acceso_panel() = 42501',
  'select public.acceso_panel()::text', '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede ver este panel');
select pg_temp.como('ac000000-0000-0000-0000-000000000051', 'ac5e0000-0000-0000-0000-000000000007');
select pg_temp.esperar_escalar('(5) supervisor: acceso_panel() = 42501',
  'select public.acceso_panel()::text', '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede ver este panel');

-- El panel con sesión de seguridad vigente: forma exacta.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(5) acceso_panel(): las claves exactas',
  $q$select string_agg(k, ',' order by k) from jsonb_object_keys(public.acceso_panel()) k$q$,
  '^cuentas,equipos,eventos,exigir,exigir_cambiado_en,inactividad_minutos,pendientes,sin_equipo_7d$');
select pg_temp.esperar_escalar('(5) acceso_panel(): exigir refleja la config', $q$select (public.acceso_panel() ->> 'exigir')$q$, '^true$');
select pg_temp.esperar_escalar('(5) acceso_panel(): los pendientes traen el equipo pendiente con su código y sin llave pública',
  $q$select (p ->> 'codigo') || ',' || (p ? 'llave_publica')::text from jsonb_array_elements(public.acceso_panel() -> 'pendientes') p where p ->> 'id' = 'ac0e0000-0000-0000-0000-000000000002'$q$,
  '^BBBBBB,false$');
select pg_temp.esperar_escalar('(5) acceso_panel(): un pendiente móvil aparece con tipo movil',
  $q$select (p ->> 'tipo') from jsonb_array_elements(public.acceso_panel() -> 'pendientes') p where p ->> 'id' = 'ac0e0000-0000-0000-0000-000000000004'$q$, '^movil$');
select pg_temp.esperar_escalar('(5) acceso_panel(): equipos trae el aprobado y el revocado',
  $q$select count(*)::text from jsonb_array_elements(public.acceso_panel() -> 'equipos') e where e ->> 'id' in ('ac0e0000-0000-0000-0000-000000000001', 'ac0e0000-0000-0000-0000-000000000003')$q$, '^2$');
-- D11: A tiene sesión en un equipo pendiente y en uno revocado dentro de los 7 días; la de seguridad no cuenta.
select pg_temp.esperar_escalar('(5) sin_equipo_7d lista a A (entró desde un equipo no aprobado) y no a seguridad',
  $q$select (count(*) filter (where s ->> 'id' = 'ac000000-0000-0000-0000-00000000000a'))::text || ',' || (count(*) filter (where s ->> 'id' = 'ac000000-0000-0000-0000-00000000005e'))::text from jsonb_array_elements(public.acceso_panel() -> 'sin_equipo_7d') s$q$,
  '^1,0$');
select pg_temp.esperar_escalar('(5) sin_equipo_7d no lista a B (solo entró desde un equipo aprobado)',
  $q$select count(*)::text from jsonb_array_elements(public.acceso_panel() -> 'sin_equipo_7d') s where s ->> 'id' = 'ac000000-0000-0000-0000-00000000000b'$q$, '^0$');
select pg_temp.esperar_escalar('(5) cuentas trae las claves del plan',
  $q$select string_agg(k, ',' order by k) from (select distinct jsonb_object_keys(c) k from jsonb_array_elements(public.acceso_panel() -> 'cuentas') c) x$q$,
  '^bloqueada,chats_abiertos,en_reparto,id,nombre,rol$');

-- ===========================================================================
-- 6. Aprobar, renombrar, revocar y exigir (solo seguridad)
-- ===========================================================================
-- Quien no es seguridad: 42501 de la FUNCIÓN, con su mensaje.
select pg_temp.como('ac000000-0000-0000-0000-0000000000ad', 'ac5e0000-0000-0000-0000-000000000008');
select pg_temp.esperar_escalar('(6) admin no aprueba equipos',
  $q$select public.acceso_aprobar_equipo('ac0e0000-0000-0000-0000-000000000002', 'PC robada')::text$q$, '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede aprobar equipos');
select pg_temp.esperar_escalar('(6) admin no renombra equipos',
  $q$select public.acceso_renombrar_equipo('ac0e0000-0000-0000-0000-000000000001', 'otro')::text$q$, '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede renombrar equipos');
select pg_temp.esperar_escalar('(6) admin no revoca equipos',
  $q$select public.acceso_revocar_equipo('ac0e0000-0000-0000-0000-000000000001')::text$q$, '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede revocar equipos');
select pg_temp.esperar_escalar('(6) admin no cambia la exigencia',
  $q$select public.acceso_exigir(false)::text$q$, '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede cambiar la exigencia de equipo');
select pg_temp.esperar_escalar('(6) admin no bloquea cuentas',
  $q$select public.acceso_bloquear_cuenta('ac000000-0000-0000-0000-00000000000a', true)::text$q$, '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede bloquear cuentas');
select pg_temp.esperar_escalar('(6) admin no autoriza cambios de contraseña',
  $q$select public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000000a', false, true)::text$q$, '^error 42501: Solo la cuenta de seguridad puede autorizar cambios de nombre o contraseña');

-- La cuenta de seguridad.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(6) aprobar sin nombre = 22023',
  $q$select public.acceso_aprobar_equipo('ac0e0000-0000-0000-0000-000000000002', '   ')::text$q$, '^error 22023: Ponle un nombre a la computadora');
select pg_temp.esperar_escalar('(6) aprobar un móvil = 22023 de la función',
  $q$select public.acceso_aprobar_equipo('ac0e0000-0000-0000-0000-000000000004', 'Mi teléfono')::text$q$, '^error 22023: Un teléfono o tableta no se puede aprobar');
select pg_temp.esperar_escalar('(6) aprobar un equipo que no existe = P0002',
  $q$select public.acceso_aprobar_equipo('ac0e0000-0000-0000-0000-0000000000ff', 'X')::text$q$, '^error P0002: Ese equipo no existe');

select pg_temp.esperar_escalar('(6) aprobar el pendiente con un nombre con espacios',
  $q$select (public.acceso_aprobar_equipo('ac0e0000-0000-0000-0000-000000000002', '  PC Taller  ') ->> 'estado') || ',' || (public.acceso_aprobar_equipo('ac0e0000-0000-0000-0000-000000000002', '  PC Taller  ') ->> 'nombre')$q$,
  '^aprobado,PC Taller$');
-- Aprobado: A entra con su sesión de ese equipo (memoria reiniciada por `como`).
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000003');
select pg_temp.ver('(6) A entra al aprobar su equipo pendiente', 'todo');

-- Renombrar y revocar.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(6) renombrar', $q$select public.acceso_renombrar_equipo('ac0e0000-0000-0000-0000-000000000002', 'PC Caja 2') ->> 'nombre'$q$, '^PC Caja 2$');
select pg_temp.esperar_escalar('(6) renombrar con nombre vacío = 22023', $q$select public.acceso_renombrar_equipo('ac0e0000-0000-0000-0000-000000000002', '')::text$q$, '^error 22023: El nombre del equipo no puede quedar vacío');
select pg_temp.esperar_escalar('(6) revocar', $q$select public.acceso_revocar_equipo('ac0e0000-0000-0000-0000-000000000002') ->> 'estado'$q$, '^revocado$');
select pg_temp.esperar_escalar('(6) revocar otra vez es idempotente', $q$select public.acceso_revocar_equipo('ac0e0000-0000-0000-0000-000000000002') ->> 'estado'$q$, '^revocado$');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000003');
select pg_temp.ver('(6) revocar corta a A en el acto', 'nada');
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(6) un revocado se puede volver a aprobar',
  $q$select public.acceso_aprobar_equipo('ac0e0000-0000-0000-0000-000000000002', 'PC Caja 2') ->> 'estado'$q$, '^aprobado$');
select pg_temp.esperar_escalar('(6) revocar un pendiente = 22023',
  $q$select public.acceso_revocar_equipo('ac0e0000-0000-0000-0000-000000000004')::text$q$, '^error 22023: Solo se puede revocar un equipo aprobado');

-- D11: no se enciende la exigencia sin al menos un equipo aprobado.
select pg_temp.como_postgres();
update public.acceso_equipos set estado = 'revocado' where estado = 'aprobado';
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(6) exigir sin ningún equipo aprobado = rechazo de la función (D11)',
  $q$select public.acceso_exigir(true)::text$q$, '^error P0001: No se puede exigir equipo autorizado sin al menos un equipo aprobado');
select pg_temp.esperar_escalar('(6) apagar la exigencia sí se puede', $q$select public.acceso_exigir(false) ->> 'exigir'$q$, '^false$');
select pg_temp.como_postgres();
update public.acceso_equipos set estado = 'aprobado' where id = 'ac0e0000-0000-0000-0000-000000000001';
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(6) con un equipo aprobado se puede encender', $q$select public.acceso_exigir(true) ->> 'exigir'$q$, '^true$');

-- Cada acción dejó su fila (como postgres: la tabla no se lee de otro modo).
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(6) el historial registró aprobar, renombrar, revocar y exigir',
  $q$select string_agg(distinct accion, ',' order by accion) from public.acceso_eventos where accion in ('aprobar_equipo', 'renombrar_equipo', 'revocar_equipo', 'exigir_apagar', 'exigir_encender')$q$,
  '^aprobar_equipo,exigir_apagar,exigir_encender,renombrar_equipo,revocar_equipo$');
select pg_temp.esperar_escalar('(6) el evento de aprobar nombra al actor',
  $q$select actor::text from public.acceso_eventos where accion = 'aprobar_equipo' order by id desc limit 1$q$, '^ac000000-0000-0000-0000-00000000005e$');

-- ===========================================================================
-- 7. vincular_equipo: solo service_role
-- ===========================================================================
select pg_temp.como('ac000000-0000-0000-0000-00000000000f', 'ac5e0000-0000-0000-0000-0000000000b0');
select pg_temp.esperar_escalar('(7) authenticated no puede vincular',
  $q$select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000b0', 'ac000000-0000-0000-0000-00000000000f', 'hx', '{}'::jsonb, 'computadora', null, null, null)::text$q$,
  '^error 42501: permission denied for function vincular_equipo');
select pg_temp.como_anon();
select pg_temp.esperar_escalar('(7) anon no puede vincular',
  $q$select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000b0', 'ac000000-0000-0000-0000-00000000000f', 'hx', '{}'::jsonb, 'computadora', null, null, null)::text$q$,
  '^error 42501: permission denied for function vincular_equipo');

select pg_temp.como_service();
-- Equipo nuevo para V: queda pendiente, con código de 6 caracteres y su sesión.
select pg_temp.esperar_escalar('(7) vincular crea el equipo: pendiente (no permitido con la exigencia encendida), con su código',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido') || ',' || ((r ->> 'codigo') ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$')::text
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000b1', 'ac000000-0000-0000-0000-00000000000f', 'hv-1', '{"kty":"EC"}'::jsonb, 'computadora', 'Chrome', 'Windows', '10.0.0.1') r) x$q$,
  '^pendiente,false,true$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) la sesión quedó atada al equipo, 12 h',
  $q$select (e.huella = 'hv-1' and s.valido_hasta > now() + interval '11 hours' and s.valido_hasta <= now() + interval '12 hours')::text
       from public.acceso_sesiones s join public.acceso_equipos e on e.id = s.equipo_id where s.session_id = 'ac5e0000-0000-0000-0000-0000000000b1'$q$, '^true$');
select pg_temp.esperar_escalar('(7) el equipo guarda navegador, sistema, IP y quién lo pidió',
  $q$select (navegador = 'Chrome' and sistema = 'Windows' and ultima_ip = '10.0.0.1' and pedido_por = 'ac000000-0000-0000-0000-00000000000f' and ultimo_agente = 'ac000000-0000-0000-0000-00000000000f')::text from public.acceso_equipos where huella = 'hv-1'$q$, '^true$');
select pg_temp.esperar_escalar('(7) equipo_nuevo quedó en el historial', $q$select count(*)::text from public.acceso_eventos where accion = 'equipo_nuevo' and agent_id = 'ac000000-0000-0000-0000-00000000000f'$q$, '^1$');

-- Renovar: la misma sesión y el mismo equipo extienden valido_hasta.
update public.acceso_sesiones set valido_hasta = now() + interval '1 minute' where session_id = 'ac5e0000-0000-0000-0000-0000000000b1';
select pg_temp.como_service();
select pg_temp.esperar_escalar('(7) renovar extiende valido_hasta (12 h)',
  $q$select (public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000b1', 'ac000000-0000-0000-0000-00000000000f', 'hv-1', '{"kty":"EC"}'::jsonb, 'computadora', 'Chrome', 'Windows', '10.0.0.2') ->> 'motivo')$q$, '^pendiente$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) valido_hasta quedó a 12 h y la IP se refrescó',
  $q$select (s.valido_hasta > now() + interval '11 hours' and e.ultima_ip = '10.0.0.2')::text from public.acceso_sesiones s join public.acceso_equipos e on e.id = s.equipo_id where s.session_id = 'ac5e0000-0000-0000-0000-0000000000b1'$q$, '^true$');

-- D8: una sesión nunca cambia de equipo. Otra huella con la MISMA sesión.
select pg_temp.como_service();
select pg_temp.esperar_escalar('(7) otra huella con la misma sesión = sesion_de_otro_equipo, no permitido',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido') || ',' || coalesce(r ->> 'codigo', 'sin-codigo')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000b1', 'ac000000-0000-0000-0000-00000000000f', 'hv-otra', '{"kty":"EC"}'::jsonb, 'computadora', 'Edge', 'Windows', '10.0.0.9') r) x$q$,
  '^sesion_de_otro_equipo,false,sin-codigo$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) la sesión sigue en el equipo original y no se creó el equipo de la otra huella',
  $q$select ((select e.huella from public.acceso_sesiones s join public.acceso_equipos e on e.id = s.equipo_id where s.session_id = 'ac5e0000-0000-0000-0000-0000000000b1') = 'hv-1'
             and not exists (select 1 from public.acceso_equipos where huella = 'hv-otra'))::text$q$, '^true$');
select pg_temp.esperar('(7) ni siquiera postgres cambia el equipo de una sesión (trigger)',
  $q$update public.acceso_sesiones set equipo_id = 'ac0e0000-0000-0000-0000-000000000001' where session_id = 'ac5e0000-0000-0000-0000-0000000000b1'$q$,
  '^error 42501: Una sesión no cambia de equipo');
select pg_temp.esperar_escalar('(7) sesion_de_otro_equipo quedó en el historial',
  $q$select count(*)::text from public.acceso_eventos where accion = 'sesion_de_otro_equipo' and agent_id = 'ac000000-0000-0000-0000-00000000000f'$q$, '^1$');

-- Tope de 5 pendientes: el sexto ELIMINA el más viejo y nunca hereda otro equipo.
select pg_temp.como_service();
select public.vincular_equipo(format('ac5e0000-0000-0000-0000-0000000000c%s', i)::uuid, 'ac000000-0000-0000-0000-00000000000f', 'hv-t' || i, '{"kty":"EC"}'::jsonb, 'computadora', null, null, null)
  from generate_series(1, 4) i;
select pg_temp.como_postgres();
-- V ya tenía hv-1 (pendiente) + 4 = 5. Se fijan fechas distintas para que "el más viejo" sea hv-1.
update public.acceso_equipos set creado_en = now() - interval '10 days' where huella = 'hv-1';
update public.acceso_equipos set creado_en = now() - (10 - substr(huella, 5)::int) * interval '1 day' where huella like 'hv-t%';
select pg_temp.esperar_escalar('(7) V tiene 5 pendientes', $q$select count(*)::text from public.acceso_equipos where pedido_por = 'ac000000-0000-0000-0000-00000000000f' and estado = 'pendiente'$q$, '^5$');
select pg_temp.como_service();
create temporary table _sexto (r jsonb) on commit drop;
grant insert on _sexto to service_role;
insert into _sexto
  select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000d6', 'ac000000-0000-0000-0000-00000000000f', 'hv-6', '{"kty":"EC"}'::jsonb, 'computadora', null, null, null);
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) el sexto equipo recibe SU código, no el de otro',
  $q$select ((select r ->> 'codigo' from _sexto) = (select codigo from public.acceso_equipos where huella = 'hv-6')
             and (select r ->> 'codigo' from _sexto) not in (select codigo from public.acceso_equipos where huella <> 'hv-6'))::text$q$, '^true$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) sigue habiendo 5 pendientes: se eliminó el más viejo (hv-1) y nada más',
  $q$select (count(*) = 5 and not bool_or(huella = 'hv-1') and bool_or(huella = 'hv-6') and bool_and(huella in ('hv-t1', 'hv-t2', 'hv-t3', 'hv-t4', 'hv-6')))::text
       from public.acceso_equipos where pedido_por = 'ac000000-0000-0000-0000-00000000000f' and estado = 'pendiente'$q$, '^true$');
select pg_temp.esperar_escalar('(7) al eliminar el equipo viejo cayó su sesión (cascada)', $q$select count(*)::text from public.acceso_sesiones where session_id = 'ac5e0000-0000-0000-0000-0000000000b1'$q$, '^0$');

-- D9: un móvil queda móvil y no se aprueba; un equipo aprobado que se presenta
-- como móvil deja de estar aprobado.
select pg_temp.como_service();
select pg_temp.esperar_escalar('(7) un móvil: motivo movil con su código',
  $q$select (r ->> 'motivo') || ',' || ((r ->> 'codigo') is not null)::text
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000e1', 'ac000000-0000-0000-0000-00000000000b', 'hv-movil', '{"kty":"EC"}'::jsonb, 'movil', 'Chrome', 'Android', null) r) x$q$, '^movil,true$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) el equipo quedó tipo movil', $q$select tipo from public.acceso_equipos where huella = 'hv-movil'$q$, '^movil$');
select set_config('t.movil', (select id::text from public.acceso_equipos where huella = 'hv-movil'), true);
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(7) aprobarlo = 22023',
  $q$select public.acceso_aprobar_equipo(current_setting('t.movil')::uuid, 'Mi teléfono')::text$q$, '^error 22023: Un teléfono o tableta no se puede aprobar');
select pg_temp.como_postgres();
-- hv-ok está aprobado (la computadora del equipo 1 es 'h-ok'); se presenta como móvil.
-- 2/12/2026 (T8, hueco 9): ya NO deja de estar aprobado. Una PC aprobada que un
-- navegador declara móvil un rato (DevTools en modo teléfono, «ver como móvil»)
-- dejaba a todo el negocio sin su computadora; ahora no cambia ni tipo ni estado,
-- solo corta esa sesión (sección 14).
select pg_temp.como_service();
select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000e2', 'ac000000-0000-0000-0000-00000000000b', 'h-ok', '{"kty":"EC"}'::jsonb, 'movil', null, null, null);
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) un aprobado que se presenta como móvil NO cambia de tipo ni de estado',
  $q$select tipo || ',' || estado from public.acceso_equipos where huella = 'h-ok'$q$, '^computadora,aprobado$');
-- Se restaura para lo que sigue (por si algo lo cambiara).
update public.acceso_equipos set tipo = 'computadora', estado = 'aprobado' where huella = 'h-ok';

-- Entradas inválidas.
select pg_temp.como_service();
select pg_temp.esperar_escalar('(7) tipo inválido = 22023',
  $q$select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000e3', 'ac000000-0000-0000-0000-00000000000f', 'hx', '{}'::jsonb, 'tableta', null, null, null)::text$q$, '^error 22023');
select pg_temp.esperar_escalar('(7) huella vacía = 22023',
  $q$select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000e3', 'ac000000-0000-0000-0000-00000000000f', '  ', '{}'::jsonb, 'computadora', null, null, null)::text$q$, '^error 22023');
-- Una persona sin fila en agents: sin_equipo y no se crea nada.
select pg_temp.esperar_escalar('(7) persona sin fila en agents: sin_equipo, permitido false',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido') from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000e4', 'ac000000-0000-0000-0000-0000000000fe', 'hv-fantasma', '{}'::jsonb, 'computadora', null, null, null) r) x$q$, '^sin_equipo,false$');
-- La cuenta de seguridad no se registra: ok sin equipo.
select pg_temp.esperar_escalar('(7) seguridad vincula = ok sin registrar nada',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido') from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000e5', 'ac000000-0000-0000-0000-00000000005e', 'hv-seguridad', '{}'::jsonb, 'computadora', null, null, null) r) x$q$, '^ok,true$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) no se creó ningún equipo para el fantasma ni para seguridad',
  $q$select count(*)::text from public.acceso_equipos where huella in ('hv-fantasma', 'hv-seguridad')$q$, '^0$');

-- Purga: sesiones vencidas hace más de 7 días y pendientes que nadie vio en 30.
insert into public.acceso_equipos (id, huella, llave_publica, codigo, estado, tipo, creado_en, visto_en) values
  ('ac0e0000-0000-0000-0000-0000000000a0', 'h-vieja', '{}'::jsonb, 'EEEEEE', 'pendiente', 'computadora', now() - interval '40 days', now() - interval '31 days');
insert into public.acceso_sesiones (session_id, equipo_id, agent_id, valido_hasta) values
  ('ac5e0000-0000-0000-0000-0000000000a0', 'ac0e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000b', now() - interval '8 days');
select pg_temp.como_service();
select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000e6', 'ac000000-0000-0000-0000-00000000000b', 'h-ok', '{}'::jsonb, 'computadora', null, null, null);
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(7) vincular purga la sesión vencida hace 8 días y el pendiente de 31 días',
  $q$select ((select count(*) from public.acceso_sesiones where session_id = 'ac5e0000-0000-0000-0000-0000000000a0')
            + (select count(*) from public.acceso_equipos where huella = 'h-vieja'))::text$q$, '^0$');

-- ===========================================================================
-- 8. Bloquear cuenta (D6)
-- ===========================================================================
-- c1: IA apagada (escalada) y el cliente espera. c2: IA encendida, el cliente
-- espera. c3: IA encendida, nadie espera. c4: cerrada. c5: de OTRO asesor.
update public.conversations set ai_enabled = false, assigned_agent_id = 'ac000000-0000-0000-0000-0000000000b1',
       last_customer_message_at = now() - interval '2 hours' where id = 'ac0d0000-0000-0000-0000-000000000001';
update public.conversations set assigned_agent_id = 'ac000000-0000-0000-0000-0000000000b1',
       last_customer_message_at = now() - interval '2 hours' where id = 'ac0d0000-0000-0000-0000-000000000002';
update public.conversations set assigned_agent_id = 'ac000000-0000-0000-0000-0000000000b1' where id = 'ac0d0000-0000-0000-0000-000000000003';
update public.conversations set status = 'closed', assigned_agent_id = 'ac000000-0000-0000-0000-0000000000b1' where id = 'ac0d0000-0000-0000-0000-000000000004';
update public.conversations set assigned_agent_id = 'ac000000-0000-0000-0000-00000000000b' where id = 'ac0d0000-0000-0000-0000-000000000005';
-- Los traspasos de este armado no cuentan: se miden los que deje bloquear.
delete from public.conversation_handoffs where conversation_id in (select id from public.conversations where whatsapp_channel_id = 'ac0c0000-0000-0000-0000-000000000000');

select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(8) bloquear una cuenta seguridad = 42501',
  $q$select public.acceso_bloquear_cuenta('ac000000-0000-0000-0000-00000000005f', true)::text$q$, '^error 42501: Una cuenta de seguridad no se bloquea desde el CRM');
select pg_temp.esperar_escalar('(8) bloquear una cuenta que no existe = P0002',
  $q$select public.acceso_bloquear_cuenta('ac000000-0000-0000-0000-0000000000fe', true)::text$q$, '^error P0002: Esa cuenta no existe');
select pg_temp.esperar_escalar('(8) el panel cuenta los chats abiertos de BL antes de bloquear (3: c4 está cerrado)',
  $q$select (c ->> 'chats_abiertos') from jsonb_array_elements(public.acceso_panel() -> 'cuentas') c where c ->> 'id' = 'ac000000-0000-0000-0000-0000000000b1'$q$, '^3$');

select pg_temp.esperar_escalar('(8) bloquear: desasigna 3 chats abiertos',
  $q$select (r ->> 'chats_desasignados') || ',' || (r ->> 'bloqueada') from (select public.acceso_bloquear_cuenta('ac000000-0000-0000-0000-0000000000b1', true) r) x$q$, '^3,true$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(8) is_active = false, bloqueada, y los chats abiertos sin asesor (el cerrado y el de B no se tocan)',
  $q$select (not (select is_active from public.agents where id = 'ac000000-0000-0000-0000-0000000000b1'))::text
        || ',' || exists (select 1 from public.acceso_cuentas_bloqueadas where agent_id = 'ac000000-0000-0000-0000-0000000000b1')::text
        || ',' || (select count(*) from public.conversations where assigned_agent_id = 'ac000000-0000-0000-0000-0000000000b1')::text
        || ',' || (select assigned_agent_id::text from public.conversations where id = 'ac0d0000-0000-0000-0000-000000000004')
        || ',' || (select assigned_agent_id::text from public.conversations where id = 'ac0d0000-0000-0000-0000-000000000005')$q$,
  '^true,true,1,ac000000-0000-0000-0000-0000000000b1,ac000000-0000-0000-0000-00000000000b$');
-- ai_enabled no se toca.
select pg_temp.esperar_escalar('(8) bloquear no toca ai_enabled (c1 apagada, c2 y c3 encendidas)',
  $q$select (select ai_enabled from public.conversations where id = 'ac0d0000-0000-0000-0000-000000000001')::text
        || ',' || (select ai_enabled from public.conversations where id = 'ac0d0000-0000-0000-0000-000000000002')::text
        || ',' || (select ai_enabled from public.conversations where id = 'ac0d0000-0000-0000-0000-000000000003')::text$q$, '^false,true,true$');
-- La invariante «ningún lead invisible»: cada chat dejó su traspaso; el que espera, a 'unassigned'.
select pg_temp.esperar_escalar('(8) c1 (espera, IA apagada): traspaso desasignada_por_asesor a unassigned, de BL, created_by user',
  $q$select reason || ',' || to_kind || ',' || from_id::text || ',' || created_by from public.conversation_handoffs where conversation_id = 'ac0d0000-0000-0000-0000-000000000001' and reason = 'desasignada_por_asesor'$q$,
  '^desasignada_por_asesor,unassigned,ac000000-0000-0000-0000-0000000000b1,user$');
select pg_temp.esperar_escalar('(8) c2 (espera, IA encendida): traspaso a unassigned',
  $q$select to_kind from public.conversation_handoffs where conversation_id = 'ac0d0000-0000-0000-0000-000000000002' and reason = 'desasignada_por_asesor'$q$, '^unassigned$');
select pg_temp.esperar_escalar('(8) c3 (nadie espera, IA encendida): traspaso a ai',
  $q$select to_kind from public.conversation_handoffs where conversation_id = 'ac0d0000-0000-0000-0000-000000000003' and reason = 'desasignada_por_asesor'$q$, '^ai$');
select pg_temp.esperar_escalar('(8) un traspaso por chat desasignado y ninguno más (la cerrada y la de B no dejan nada)',
  $q$select count(*)::text from public.conversation_handoffs where conversation_id in (select id from public.conversations where whatsapp_channel_id = 'ac0c0000-0000-0000-0000-000000000000')$q$, '^3$');

-- Idempotente: otra vez no duplica nada.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(8) bloquear otra vez: 0 chats más',
  $q$select (r ->> 'chats_desasignados') from (select public.acceso_bloquear_cuenta('ac000000-0000-0000-0000-0000000000b1', true) r) x$q$, '^0$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(8) sigue habiendo 3 traspasos y una sola fila de bloqueo',
  $q$select (select count(*) from public.conversation_handoffs where conversation_id in (select id from public.conversations where whatsapp_channel_id = 'ac0c0000-0000-0000-0000-000000000000'))::text
        || ',' || (select count(*) from public.acceso_cuentas_bloqueadas where agent_id = 'ac000000-0000-0000-0000-0000000000b1')::text
        || ',' || (select count(*) from public.acceso_eventos where accion = 'bloquear_cuenta' and agent_id = 'ac000000-0000-0000-0000-0000000000b1')::text$q$, '^3,1,1$');

-- Bloqueada: 0 filas con la exigencia encendida Y apagada, aunque su sesión sea válida.
select pg_temp.como('ac000000-0000-0000-0000-0000000000b1', 'ac5e0000-0000-0000-0000-000000000009');
select pg_temp.ver('(8) cuenta bloqueada con equipo aprobado y exigencia encendida', 'nada');
select pg_temp.esperar_escalar('(8) bloqueada: estado cuenta_bloqueada, permitido false',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo')$q$, '^false,cuenta_bloqueada$');
select pg_temp.como_postgres();
update public.acceso_config set exigir = false where id = 1;
select pg_temp.como('ac000000-0000-0000-0000-0000000000b1', 'ac5e0000-0000-0000-0000-000000000009');
select pg_temp.ver('(8) cuenta bloqueada con la exigencia APAGADA (D6 rige igual)', 'nada');
select pg_temp.esperar_escalar('(8) bloqueada con exigencia apagada: sigue permitido false',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'exigir')$q$, '^false,false$');
select pg_temp.como('ac000000-0000-0000-0000-00000000000b', 'ac5e0000-0000-0000-0000-000000000005');
select pg_temp.ver('(8) con la exigencia apagada, B (no bloqueado) sigue viendo todo', 'todo');
select pg_temp.como_postgres();
update public.acceso_config set exigir = true where id = 1;

-- Una cuenta bloqueada no vuelve al reparto (trigger de agents): ni un
-- supervisor desde el roster, ni service_role, ni postgres.
select pg_temp.como('ac000000-0000-0000-0000-000000000051', 'ac5e0000-0000-0000-0000-000000000007');
select pg_temp.esperar('(8) S no enciende is_active de una cuenta bloqueada (42501 del trigger)',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-0000000000b1'$q$,
  '^error 42501: Esa cuenta está bloqueada: desbloquéala en /seguridad antes de devolverla al reparto');
select pg_temp.como_service();
select pg_temp.esperar('(8) service_role tampoco',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-0000000000b1'$q$,
  '^error 42501: Esa cuenta está bloqueada');
select pg_temp.como_postgres();
select pg_temp.esperar('(8) postgres tampoco',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-0000000000b1'$q$,
  '^error 42501: Esa cuenta está bloqueada');
select pg_temp.esperar('(8) apagar is_active o tocar otra columna de una bloqueada sí se puede',
  $q$update public.agents set avatar_url = 'https://x.test/b.png' where id = 'ac000000-0000-0000-0000-0000000000b1'$q$, '^filas=1$');
select pg_temp.esperar('(8) una cuenta NO bloqueada sí vuelve al reparto',
  $q$update public.agents set is_active = false where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');
select pg_temp.esperar('(8) ... y se enciende otra vez',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');

-- Desbloquear: no devuelve los chats ni is_active.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(8) desbloquear', $q$select (public.acceso_bloquear_cuenta('ac000000-0000-0000-0000-0000000000b1', false) ->> 'bloqueada')$q$, '^false$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(8) desbloquear no devuelve is_active ni los chats',
  $q$select (select is_active from public.agents where id = 'ac000000-0000-0000-0000-0000000000b1')::text
        || ',' || (select count(*) from public.conversations where assigned_agent_id = 'ac000000-0000-0000-0000-0000000000b1' and status <> 'closed')::text$q$, '^false,0$');
select pg_temp.como('ac000000-0000-0000-0000-0000000000b1', 'ac5e0000-0000-0000-0000-000000000009');
select pg_temp.ver('(8) desbloqueada, con su equipo aprobado, vuelve a entrar', 'todo');

-- ===========================================================================
-- 9. Contraseñas (D15): permiso de 1 minuto y un solo uso
-- ===========================================================================
-- El trigger se prueba con sbk.acceso_guardia_estricta = on (ver sección 2).
select pg_temp.como_service();
select pg_temp.esperar_escalar('(9) service_role autoriza la clave de una cuenta normal',
  $q$select (public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000000b', false, true) ->> 'campos')$q$, '^\["clave"\]$');
select pg_temp.como_postgres();
select pg_temp.esperar('(9) con el permiso vigente el cambio pasa',
  $q$update auth.users set encrypted_password = 'clave-b-1' where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');
select pg_temp.esperar('(9) el permiso era de UN solo uso: el segundo cambio = 42501 del trigger',
  $q$update auth.users set encrypted_password = 'clave-b-2' where id = 'ac000000-0000-0000-0000-00000000000b'$q$,
  '^error 42501: La contraseña de una cuenta solo la cambia la cuenta de seguridad');
select pg_temp.esperar_escalar('(9) el permiso se consumió', $q$select count(*)::text from public.acceso_permisos_clave where agent_id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^0$');

-- Vencido (1 minuto): 42501.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(9) seguridad autoriza la clave de B; vence en 1 minuto',
  $q$select ((r ->> 'vence_en')::timestamptz > now() and (r ->> 'vence_en')::timestamptz <= now() + interval '1 minute')::text from (select public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000000b', false, true) r) x$q$, '^true$');
select pg_temp.como_postgres();
update public.acceso_permisos_clave set vence_en = now() - interval '1 second' where agent_id = 'ac000000-0000-0000-0000-00000000000b';
select pg_temp.esperar('(9) permiso vencido = 42501 del trigger',
  $q$update auth.users set encrypted_password = 'clave-b-3' where id = 'ac000000-0000-0000-0000-00000000000b'$q$,
  '^error 42501: La contraseña de una cuenta solo la cambia la cuenta de seguridad');

-- El permiso es de UNA cuenta: el de A no sirve para B.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(9) autorizar la clave de A', $q$select (public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000000a', false, true) ->> 'campos')$q$, '^\["clave"\]$');
select pg_temp.como_postgres();
select pg_temp.esperar('(9) el permiso de A no sirve para B',
  $q$update auth.users set encrypted_password = 'clave-b-4' where id = 'ac000000-0000-0000-0000-00000000000b'$q$,
  '^error 42501: La contraseña de una cuenta solo la cambia la cuenta de seguridad');
select pg_temp.esperar('(9) y sí sirve para A',
  $q$update auth.users set encrypted_password = 'clave-a-3' where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');

-- Otras columnas de auth.users no piden permiso.
select pg_temp.esperar('(9) cambiar otra columna de auth.users no pide permiso',
  $q$update auth.users set raw_user_meta_data = raw_user_meta_data || '{"x":1}'::jsonb where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');

-- D16: la cuenta de seguridad cambia su propia clave, nunca la de la otra (salvo service_role).
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(9) seguridad no autoriza la clave de la OTRA cuenta de seguridad',
  $q$select public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000005f', false, true)::text$q$,
  '^error 42501: Una cuenta de seguridad no se cambia desde el CRM');
select pg_temp.esperar_escalar('(9) seguridad sí autoriza la suya',
  $q$select (public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000005e', false, true) ->> 'campos')$q$, '^\["clave"\]$');
select pg_temp.como_service();
select pg_temp.esperar_escalar('(9) service_role sí autoriza la de otra cuenta de seguridad',
  $q$select (public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000005f', false, true) ->> 'campos')$q$, '^\["clave"\]$');

-- Destino inexistente, entrada vacía, nombre solo.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(9) destino inexistente = P0002',
  $q$select public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-0000000000fe', false, true)::text$q$, '^error P0002: Esa cuenta no existe');
select pg_temp.esperar_escalar('(9) sin nada que autorizar = 22023',
  $q$select public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000000a', false, false)::text$q$, '^error 22023: No hay nada que autorizar');
select pg_temp.esperar_escalar('(9) autorizar solo el nombre',
  $q$select (public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000000f', true, false) ->> 'campos')$q$, '^\["nombre"\]$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(9) el evento guarda los NOMBRES de los campos, nunca valores',
  $q$select (detalle ->> 'campos') || ',' || (select count(*) from jsonb_object_keys(detalle))::text from public.acceso_eventos where accion = 'autorizar_cuenta' and agent_id = 'ac000000-0000-0000-0000-00000000000f' order by id desc limit 1$q$, '^\["nombre"\],1$');
select pg_temp.esperar_escalar('(9) autorizar solo el nombre no dejó permiso de clave',
  $q$select count(*)::text from public.acceso_permisos_clave where agent_id = 'ac000000-0000-0000-0000-00000000000f'$q$, '^0$');

-- Asesor y caja tampoco autorizan.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.esperar_escalar('(9) asesor no autoriza',
  $q$select public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000000a', false, true)::text$q$, '^error 42501: Solo la cuenta de seguridad puede autorizar');

-- ===========================================================================
-- 10. La fila de una cuenta `seguridad` es intocable desde el CRM; nadie
--     cambia un display_name (D17)
-- ===========================================================================
-- Con la exigencia encendida: admin y supervisor pasan la RLS con su equipo
-- aprobado, así el rechazo que se mide es el del TRIGGER.
select pg_temp.como('ac000000-0000-0000-0000-0000000000ad', 'ac5e0000-0000-0000-0000-000000000008');
do $$
declare
  col text;
  q text;
  vals jsonb := jsonb_build_object(
    'display_name', '''Otro nombre''', 'full_name', '''Otro''', 'avatar_url', '''https://x.test/a.png''',
    'is_active', 'true', 'areas', '''{pagos}''::text[]', 'last_assigned_at', 'now()');
  quien record;
begin
  for quien in
    select * from (values
      ('AD', 'ac000000-0000-0000-0000-0000000000ad', 'ac5e0000-0000-0000-0000-000000000008'),
      ('S',  'ac000000-0000-0000-0000-000000000051', 'ac5e0000-0000-0000-0000-000000000007')
    ) v(nombre, sub, sid)
  loop
    perform pg_temp.como(quien.sub::uuid, quien.sid);
    for col in select jsonb_object_keys(vals) loop
      q := format('update public.agents set %I = %s where id = %L', col, vals ->> col, 'ac000000-0000-0000-0000-00000000005e');
      perform pg_temp.esperar(format('(10) %s: editar %s de una cuenta seguridad', quien.nombre, col), q,
        '^error 42501: Las cuentas de seguridad no se editan desde el CRM');
    end loop;
    perform pg_temp.esperar(format('(10) %s: quitarle el rol seguridad', quien.nombre),
      $q$update public.agents set role = 'agent' where id = 'ac000000-0000-0000-0000-00000000005e'$q$,
      '^error 42501: Nadie desde el CRM puede otorgar ni quitar el rol seguridad');
    perform pg_temp.esperar(format('(10) %s: otorgar el rol seguridad a un asesor', quien.nombre),
      $q$update public.agents set role = 'seguridad' where id = 'ac000000-0000-0000-0000-00000000000b'$q$,
      '^error 42501: Nadie desde el CRM puede otorgar ni quitar el rol seguridad');
  end loop;
end $$;

-- D17: nadie desde el CRM cambia un display_name, ni el propio ni el ajeno.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.esperar('(10) A: su propio display_name = 42501 del trigger',
  $q$update public.agents set display_name = 'A editado' where id = 'ac000000-0000-0000-0000-00000000000a'$q$,
  '^error 42501: El nombre visible de una cuenta no se cambia desde el CRM');
select pg_temp.esperar('(10) A: re-escribir el MISMO nombre no es un cambio',
  $q$update public.agents set display_name = display_name where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');
select pg_temp.como('ac000000-0000-0000-0000-0000000000ad', 'ac5e0000-0000-0000-0000-000000000008');
select pg_temp.esperar('(10) AD: el display_name de B = 42501 del trigger',
  $q$update public.agents set display_name = 'B editado' where id = 'ac000000-0000-0000-0000-00000000000b'$q$,
  '^error 42501: El nombre visible de una cuenta no se cambia desde el CRM');
select pg_temp.como('ac000000-0000-0000-0000-000000000051', 'ac5e0000-0000-0000-0000-000000000007');
select pg_temp.esperar('(10) S: el display_name de B = 42501 del trigger',
  $q$update public.agents set display_name = 'B editado' where id = 'ac000000-0000-0000-0000-00000000000b'$q$,
  '^error 42501: El nombre visible de una cuenta no se cambia desde el CRM');

-- Lo que el cliente del CRM sí hace hoy desde el roster sigue funcionando.
select pg_temp.esperar('(10) S: is_active de B (roster) sigue funcionando',
  $q$update public.agents set is_active = false where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');
select pg_temp.esperar('(10) S: áreas de B (roster) siguen funcionando',
  $q$update public.agents set areas = '{pagos,ventas}' where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.esperar('(10) A: sus propias áreas siguen prohibidas (regla de 16/11, mensaje de su rama)',
  $q$update public.agents set areas = '{pagos}' where id = 'ac000000-0000-0000-0000-00000000000a'$q$,
  '^error 42501: Solo un supervisor o admin puede cambiar las áreas');
select pg_temp.esperar('(10) A: avatar_url propio sigue funcionando',
  $q$update public.agents set avatar_url = 'https://x.test/a.png' where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');

-- La cuenta seguridad no edita ni su fila (RLS: 0 filas).
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar('(10) seguridad: su propio display_name afecta 0 filas (agents_update_self la excluye)',
  $q$update public.agents set display_name = 'Yo' where id = 'ac000000-0000-0000-0000-00000000005e'$q$, '^filas=0$');

-- service_role y postgres (la ruta de /seguridad, los scripts) sí pueden.
select pg_temp.como_service();
select pg_temp.esperar('(10) service_role cambia un display_name', $q$update public.agents set display_name = 'B desde seguridad' where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');
select pg_temp.esperar('(10) service_role edita una cuenta seguridad', $q$update public.agents set avatar_url = 'https://x.test/sg.png' where id = 'ac000000-0000-0000-0000-00000000005e'$q$, '^filas=1$');
select pg_temp.como_postgres();
select pg_temp.esperar('(10) postgres cambia un display_name', $q$update public.agents set display_name = 'B' where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');

-- ===========================================================================
-- 11. Permisos: las tablas y las funciones
-- ===========================================================================
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
do $$
declare
  t text;
begin
  foreach t in array array['acceso_config', 'acceso_equipos', 'acceso_sesiones', 'acceso_cuentas_bloqueadas', 'acceso_permisos_clave', 'acceso_eventos', 'acceso_claves_cambiadas'] loop
    perform pg_temp.esperar('(11) authenticated no lee public.' || t, format('select 1 from public.%I', t), '^error 42501: permission denied for table');
    perform pg_temp.esperar('(11) authenticated no escribe public.' || t, format('delete from public.%I', t), '^error 42501: permission denied for table');
  end loop;
end $$;
select pg_temp.como_anon();
select pg_temp.esperar('(11) anon no lee public.acceso_equipos', 'select 1 from public.acceso_equipos', '^error 42501: permission denied for table');
select pg_temp.como_postgres();

do $$
declare
  t text;
begin
  foreach t in array array['acceso_config', 'acceso_equipos', 'acceso_sesiones', 'acceso_cuentas_bloqueadas', 'acceso_permisos_clave', 'acceso_eventos', 'acceso_claves_cambiadas'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      insert into _errores(msg) values (format('(11) public.%s no tiene RLS activa.', t));
    end if;
    if exists (select 1 from pg_policy where polrelid = ('public.' || t)::regclass) then
      insert into _errores(msg) values (format('(11) public.%s tiene políticas: debe tener ninguna.', t));
    end if;
    if not has_table_privilege('service_role', 'public.' || t, 'SELECT') then
      insert into _errores(msg) values (format('(11) service_role no puede leer public.%s.', t));
    end if;
  end loop;
end $$;

do $$
declare
  f text;
  rol text;
  -- (función, quién la puede ejecutar)
  matriz text[][] := array[
    ['public.acceso_ok()', 'anon,authenticated,service_role'],
    ['public.acceso_rol()', 'anon,authenticated,service_role'],
    ['public.acceso_bloqueada_no_reparto()', 'service_role'],  -- trigger: solo conserva el EXECUTE de fábrica de service_role
    ['public.acceso_registrar_clave_cambiada()', 'service_role'],  -- trigger sobre auth.users, igual
    -- La evalúa `agents_select_self` (TO authenticated) con los privilegios de quien consulta; anon no la necesita.
    ['public.acceso_token_cerrado()', 'authenticated,service_role'],
    ['public.es_seguridad()', 'authenticated,service_role'],
    ['public.estado_de_acceso()', 'authenticated,service_role'],
    ['public.acceso_estado_de(uuid, uuid)', 'service_role'],
    ['public.vincular_equipo(uuid, uuid, text, jsonb, text, text, text, text)', 'service_role'],
    ['public.acceso_panel()', 'authenticated,service_role'],
    ['public.acceso_aprobar_equipo(uuid, text)', 'authenticated,service_role'],
    ['public.acceso_renombrar_equipo(uuid, text)', 'authenticated,service_role'],
    ['public.acceso_revocar_equipo(uuid)', 'authenticated,service_role'],
    ['public.acceso_exigir(boolean)', 'authenticated,service_role'],
    ['public.acceso_bloquear_cuenta(uuid, boolean)', 'authenticated,service_role'],
    ['public.acceso_autorizar_cuenta(uuid, boolean, boolean)', 'authenticated,service_role'],
    -- Las tres funciones de acceso NO se revocan a nadie (49 políticas TO public).
    ['public.is_agent()', 'anon,authenticated,service_role'],
    ['public.is_supervisor_or_admin()', 'anon,authenticated,service_role'],
    ['public.can_read_inventory()', 'authenticated,service_role']
  ];
  i int;
begin
  for i in 1 .. array_length(matriz, 1) loop
    f := matriz[i][1];
    foreach rol in array array['anon', 'authenticated', 'service_role'] loop
      if (rol = any (string_to_array(matriz[i][2], ','))) is distinct from has_function_privilege(rol, f::regprocedure, 'EXECUTE') then
        insert into _errores(msg) values (format('(11) %s: %s %s poder ejecutarla.', f, rol,
          case when rol = any (string_to_array(matriz[i][2], ',')) then 'debería' else 'NO debería' end));
      end if;
    end loop;
  end loop;

  -- acceso_guardia_clave() es de trigger: nadie necesita EXECUTE.
  if has_function_privilege('anon', 'public.acceso_guardia_clave()'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.acceso_guardia_clave()'::regprocedure, 'EXECUTE') then
    insert into _errores(msg) values ('(11) acceso_guardia_clave() es ejecutable por anon/authenticated.');
  end if;
end $$;

-- Ninguna función de los esquemas que expone PostgREST, ejecutable por anon o
-- authenticated, deja fijar un ajuste arbitrario de la sesión: la memoria de
-- acceso_ok() solo es fiable si nadie desde la API puede escribir en
-- sbk.acceso_clave/sbk.acceso_valor. Solo acceso_rol() llama a set_config, con
-- nombres literales.
do $$
declare
  r record;
begin
  for r in
    select n.nspname || '.' || p.proname as f, p.prosrc
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'graphql_public')
       and p.prosrc ~* 'set_config'
       and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  loop
    if r.f <> 'public.acceso_rol' then
      insert into _errores(msg) values (format('(11) %s llama a set_config y la puede ejecutar anon/authenticated: ¿deja fijar un ajuste arbitrario?', r.f));
    elsif r.prosrc ~* 'set_config\(\s*[^'']' then
      insert into _errores(msg) values ('(11) acceso_rol() llama a set_config con un nombre que no es literal.');
    end if;
  end loop;
end $$;

-- La memoria de acceso_rol() no sobrevive a la transacción: set_config con el
-- tercer argumento `true` (local). Un `false` la volvería de SESIÓN y se
-- filtraría a la siguiente petición que reuse la conexión del pool. Dentro de una
-- sola transacción (y este test lo es) no se puede observar, así que se fija el
-- texto de la función. acceso_ok() NO recuerda nada (UNA sola memoria).
do $$
declare
  rol text := (select prosrc from pg_proc where oid = 'public.acceso_rol()'::regprocedure);
  ok text := (select prosrc from pg_proc where oid = 'public.acceso_ok()'::regprocedure);
begin
  if rol !~ 'set_config\(''sbk\.acceso_clave'', v_clave, true\)'
     or rol !~ 'set_config\(''sbk\.acceso_valor'', v_rol, true\)' then
    insert into _errores(msg) values ('(11) acceso_rol() debe recordar con set_config(..., true) (local a la transacción).');
  end if;
  if (select count(*) from regexp_matches(rol, 'set_config\(', 'g')) <> 2 then
    insert into _errores(msg) values ('(11) acceso_rol() debe llamar a set_config exactamente dos veces (clave y valor).');
  end if;
  if ok ~* 'set_config' then
    insert into _errores(msg) values ('(11) acceso_ok() no debe recordar nada: la única memoria es la de acceso_rol().');
  end if;
end $$;

-- El historial y las sesiones sobreviven a lo que pasó: las FK de la bitácora
-- no existen (sobrevive al borrado de la cuenta); las de sesiones sí cascadean.
delete from auth.users where id = 'ac000000-0000-0000-0000-0000000000b1';
select pg_temp.esperar_escalar('(11) borrar una cuenta borra sus sesiones y deja el historial',
  $q$select ((select count(*) from public.acceso_sesiones where agent_id = 'ac000000-0000-0000-0000-0000000000b1')
           || ',' || (select count(*) from public.acceso_eventos where agent_id = 'ac000000-0000-0000-0000-0000000000b1'))::text$q$,
  '^0,[1-9]');

-- ===========================================================================
-- 12. Cambiar la clave corta las sesiones ya emitidas (T8, hueco 2, 2/12/2026)
-- ===========================================================================
-- Medido en navegador el 2/12/2026: tras cambiar la clave desde /seguridad,
-- GoTrue borra las sesiones, pero el access token ya emitido sigue valiendo
-- hasta vencer (1 h) y la pantalla abierta siguió leyendo 75 s: `acceso_ok()`
-- solo miraba `acceso_sesiones` y `vincular_equipo` la renueva. Ahora un
-- trigger anota cuándo cambió la clave y `acceso_token_cerrado()` compara el
-- `iat` del token contra esa fecha.
select pg_temp.como_postgres();
select set_config('sbk.acceso_guardia_estricta', 'on', true);

-- Las contraseñas de A y B que cambiaron (con permiso) en las secciones 2 y 9
-- dejaron su fila; V, que nunca cambió la suya, no tiene.
select pg_temp.esperar_escalar('(12) un cambio de contraseña autorizado deja su fila (A y B)',
  $q$select count(*)::text from public.acceso_claves_cambiadas where agent_id in ('ac000000-0000-0000-0000-00000000000a', 'ac000000-0000-0000-0000-00000000000b')$q$, '^2$');
select pg_temp.esperar_escalar('(12) quien no cambió su contraseña no tiene fila (V)',
  $q$select count(*)::text from public.acceso_claves_cambiadas where agent_id = 'ac000000-0000-0000-0000-00000000000f'$q$, '^0$');

-- Un cambio que la guardia RECHAZÓ no deja fila.
select pg_temp.esperar('(12) V sin permiso: cambiar la contraseña = 42501 del trigger',
  $q$update auth.users set encrypted_password = 'clave-v-rechazada' where id = 'ac000000-0000-0000-0000-00000000000f'$q$,
  '^error 42501: La contraseña de una cuenta solo la cambia la cuenta de seguridad');
select pg_temp.esperar_escalar('(12) el cambio rechazado por la guardia no registró nada',
  $q$select count(*)::text from public.acceso_claves_cambiadas where agent_id = 'ac000000-0000-0000-0000-00000000000f'$q$, '^0$');
-- Escribir la MISMA contraseña no es un cambio.
select pg_temp.esperar('(12) escribir la misma contraseña pasa',
  $q$update auth.users set encrypted_password = encrypted_password where id = 'ac000000-0000-0000-0000-00000000000f'$q$, '^filas=1$');
select pg_temp.esperar_escalar('(12) ... y tampoco registra nada',
  $q$select count(*)::text from public.acceso_claves_cambiadas where agent_id = 'ac000000-0000-0000-0000-00000000000f'$q$, '^0$');

-- Crear un usuario (INSERT) no registra nada. Estas cuentas las usan las
-- secciones 13 y 14.
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('ac000000-0000-0000-0000-0000000000e1', 'acc-e1@sbk.test', jsonb_build_object('display_name', 'E1 (bloqueada)'), '{}'::jsonb),
  ('ac000000-0000-0000-0000-0000000000e2', 'acc-e2@sbk.test', jsonb_build_object('display_name', 'E2 (tope)'),       '{}'::jsonb),
  ('ac000000-0000-0000-0000-0000000000e3', 'acc-e3@sbk.test', jsonb_build_object('display_name', 'E3 (móvil)'),      '{}'::jsonb);
select pg_temp.esperar_escalar('(12) crear un usuario no registra un cambio de clave',
  $q$select count(*)::text from public.acceso_claves_cambiadas where agent_id in ('ac000000-0000-0000-0000-0000000000e1', 'ac000000-0000-0000-0000-0000000000e2', 'ac000000-0000-0000-0000-0000000000e3')$q$, '^0$');
update _base set n = (select count(*) from public.agents) where tabla = 'agents';

-- Un usuario de auth sin fila en agents no puede registrarse (la fila depende
-- de agents): el cambio de su clave pasa igual y no deja nada.
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('ac000000-0000-0000-0000-0000000000e9', 'acc-e9@sbk.test', jsonb_build_object('display_name', 'E9 (sin perfil)'), '{}'::jsonb);
delete from public.agents where id = 'ac000000-0000-0000-0000-0000000000e9';
select pg_temp.esperar('(12) usuario sin fila en agents: cambiar su contraseña no falla',
  $q$update auth.users set encrypted_password = 'clave-e9' where id = 'ac000000-0000-0000-0000-0000000000e9'$q$,
  '^error 42501: La contraseña de una cuenta solo la cambia la cuenta de seguridad');
-- (Sin fila en agents no hay permiso que dar: la guardia lo rechaza. Con el
-- gancho apagado —como hace postgres en producción— pasa y no deja fila.)
select set_config('sbk.acceso_guardia_estricta', 'off', true);
select pg_temp.esperar('(12) ... y sin la guardia estricta pasa',
  $q$update auth.users set encrypted_password = 'clave-e9' where id = 'ac000000-0000-0000-0000-0000000000e9'$q$, '^filas=1$');
select pg_temp.esperar_escalar('(12) ... y no deja fila de clave cambiada (no hay agents a quien atarla)',
  $q$select count(*)::text from public.acceso_claves_cambiadas where agent_id = 'ac000000-0000-0000-0000-0000000000e9'$q$, '^0$');
select set_config('sbk.acceso_guardia_estricta', 'on', true);

-- La cuenta de seguridad cambia la suya (con su permiso) y queda registrada.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(12) seguridad autoriza su propia clave',
  $q$select (public.acceso_autorizar_cuenta('ac000000-0000-0000-0000-00000000005e', false, true) ->> 'campos')$q$, '^\["clave"\]$');
select pg_temp.como_postgres();
select pg_temp.esperar('(12) ... y la cambia',
  $q$update auth.users set encrypted_password = 'clave-sg-nueva' where id = 'ac000000-0000-0000-0000-00000000005e'$q$, '^filas=1$');
select pg_temp.esperar_escalar('(12) la cuenta de seguridad también queda registrada',
  $q$select count(*)::text from public.acceso_claves_cambiadas where agent_id = 'ac000000-0000-0000-0000-00000000005e'$q$, '^1$');

-- A: la fila de la clave de las secciones 2 y 9, con una fracción de segundo
-- exacta. El truncado a segundo existe para que un inicio de sesión hecho en el
-- MISMO segundo del cambio (el que hace la persona justo después) no nazca muerto.
update public.acceso_claves_cambiadas set cambiada_en = date_trunc('second', now()) + interval '500 milliseconds'
 where agent_id = 'ac000000-0000-0000-0000-00000000000a';
select pg_temp.esperar_escalar('(12) la exigencia sigue encendida para estas pruebas', 'select exigir::text from public.acceso_config where id = 1', '^true$');

create or replace function pg_temp.iat_hace(segundos int) returns text
language sql as $$ select (floor(extract(epoch from now()))::bigint - segundos)::text $$;

-- Token EMITIDO ANTES del cambio (hace 1 h), con exigencia encendida.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => pg_temp.iat_hace(3600));
select pg_temp.ver('(12) exigir on: A con el token viejo no lee nada aunque su equipo siga aprobado', 'nada');
select pg_temp.esperar_escalar('(12) acceso_token_cerrado() = true', 'select public.acceso_token_cerrado()::text', '^true$');
select pg_temp.esperar_escalar('(12) acceso_ok() = false', 'select public.acceso_ok()::text', '^false$');
select pg_temp.esperar_escalar('(12) estado_de_acceso(): sesion_cerrada, sin permiso ni código, con su rol y su sesión',
  $q$select (e ->> 'permitido') || ',' || (e ->> 'motivo') || ',' || coalesce(e ->> 'codigo', 'sin-codigo') || ',' || (e ->> 'rol') || ',' || (e ->> 'session_id') || ',' || (e ->> 'exigir')
       from (select public.estado_de_acceso() e) x$q$,
  '^false,sesion_cerrada,sin-codigo,agent,ac5e0000-0000-0000-0000-000000000001,true$');
select pg_temp.esperar('(12) agents_update_self afecta 0 filas con el token viejo',
  $q$update public.agents set is_active = true where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=0$');

-- Con la exigencia APAGADA el cierre rige igual (como el bloqueo).
select pg_temp.como_postgres();
update public.acceso_config set exigir = false where id = 1;
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => pg_temp.iat_hace(3600));
select pg_temp.ver('(12) exigir off: A con el token viejo tampoco lee nada', 'nada');
select pg_temp.esperar_escalar('(12) exigir off: estado sesion_cerrada, permitido false',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo') || ',' || (public.estado_de_acceso() ->> 'exigir')$q$,
  '^false,sesion_cerrada,false$');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.ver('(12) exigir off: el token nuevo entra', 'todo');
select pg_temp.como_postgres();
update public.acceso_config set exigir = true where id = 1;

-- El token NUEVO (de un inicio de sesión posterior) entra.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => pg_temp.iat_hace(0));
select pg_temp.ver('(12) un token emitido en el MISMO segundo del cambio entra (el truncado)', 'todo');
select pg_temp.esperar_escalar('(12) ... y no está cerrado', 'select public.acceso_token_cerrado()::text', '^false$');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => pg_temp.iat_hace(-5));
select pg_temp.ver('(12) un token posterior entra', 'todo');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => pg_temp.iat_hace(1));
select pg_temp.ver('(12) un token emitido UN segundo antes del cambio ya está cerrado', 'nada');

-- iat ausente o ilegible, CON fila: falla cerrado.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => 'ninguno');
select pg_temp.ver('(12) sin iat y con fila de cambio: cerrado', 'nada');
select pg_temp.esperar_escalar('(12) sin iat: acceso_token_cerrado() = true', 'select public.acceso_token_cerrado()::text', '^true$');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => 'no-es-un-numero');
select pg_temp.ver('(12) iat ilegible y con fila: cerrado (sin excepción)', 'nada');
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => '12abc');
select pg_temp.ver('(12) iat mezclado con letras y con fila: cerrado', 'nada');

-- SIN fila de cambio nada cambia, tenga el iat que tenga (o ninguno).
select pg_temp.como('ac000000-0000-0000-0000-000000000051', 'ac5e0000-0000-0000-0000-000000000007', p_iat => '1000');
select pg_temp.ver('(12) S sin fila de cambio y con un iat antiquísimo: entra', 'todo');
select pg_temp.como('ac000000-0000-0000-0000-000000000051', 'ac5e0000-0000-0000-0000-000000000007', p_iat => 'ninguno');
select pg_temp.ver('(12) S sin fila de cambio y sin iat: entra', 'todo');
select pg_temp.como_anon();
select pg_temp.esperar_escalar('(12) anon: acceso_ok() es false (sin excepción)', 'select public.acceso_ok()::text', '^false$');

-- La forma VIEJA de los ajustes (request.jwt.claim.*) se lee igual.
create or replace function pg_temp.como_viejo(p_sub uuid, p_sid text, p_iat text) returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim', '', true);
  perform set_config('request.jwt.claim.sub', p_sub::text, true);
  perform set_config('request.jwt.claim.session_id', p_sid, true);
  perform set_config('request.jwt.claim.iat', p_iat, true);
  perform pg_temp.olvidar();
  execute 'set local role authenticated';
end $$;
select pg_temp.como_viejo('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', pg_temp.iat_hace(3600));
select pg_temp.esperar_escalar('(12) ajustes viejos (request.jwt.claim.iat): token viejo cerrado', 'select public.acceso_token_cerrado()::text', '^true$');
select pg_temp.ver('(12) ajustes viejos: token viejo no lee nada', 'nada');
select pg_temp.como_viejo('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', pg_temp.iat_hace(0));
select pg_temp.esperar_escalar('(12) ajustes viejos: token nuevo abierto', 'select public.acceso_token_cerrado()::text', '^false$');
select pg_temp.ver('(12) ajustes viejos: token nuevo lee todo', 'todo');
select pg_temp.como_postgres();
select set_config('request.jwt.claim.session_id', '', true), set_config('request.jwt.claim.iat', '', true);

-- es_seguridad() y la excepción de agents_select_self.
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1, pg_temp.iat_hace(3600));
select pg_temp.esperar_escalar('(12) seguridad con el token viejo: es_seguridad() = false', 'select public.es_seguridad()::text', '^false$');
select pg_temp.esperar_escalar('(12) seguridad con el token viejo: acceso_panel() = 42501',
  'select public.acceso_panel()::text', '^error 42501: Solo la cuenta de seguridad, con su segundo factor vigente, puede ver este panel');
select pg_temp.esperar_escalar('(12) seguridad con el token viejo: ni su propia fila lee (la excepción de agents_select_self no vale)',
  'select count(*)::text from public.agents', '^0$');
select pg_temp.esperar_escalar('(12) seguridad con el token viejo: estado sesion_cerrada',
  $q$select (public.estado_de_acceso() ->> 'permitido') || ',' || (public.estado_de_acceso() ->> 'motivo') || ',' || (public.estado_de_acceso() ->> 'rol')$q$,
  '^false,sesion_cerrada,seguridad$');
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(12) seguridad con el token nuevo: es_seguridad() = true', 'select public.es_seguridad()::text', '^true$');
select pg_temp.esperar_escalar('(12) seguridad con el token nuevo: lee su propia fila', 'select count(*)::text from public.agents', '^1$');

-- ===========================================================================
-- 13. vincular_equipo: cuenta bloqueada, tope de pedidos y aprobado «móvil»
--     (T8, huecos 3, 4 y 9, 2/12/2026)
-- ===========================================================================
-- 13a. Una cuenta bloqueada no registra nada: ni equipo, ni sesión, ni evento.
select pg_temp.como_postgres();
insert into public.acceso_cuentas_bloqueadas (agent_id) values ('ac000000-0000-0000-0000-0000000000e1');
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) cuenta bloqueada: vincular devuelve cuenta_bloqueada, sin permiso ni código',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido') || ',' || coalesce(r ->> 'codigo', 'sin-codigo')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f1', 'ac000000-0000-0000-0000-0000000000e1', 'hb-1', '{"kty":"EC"}'::jsonb, 'computadora', 'Chrome', 'Windows', '10.0.0.5') r) x$q$,
  '^cuenta_bloqueada,false,sin-codigo$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(13) cuenta bloqueada: no se creó equipo, sesión ni evento',
  $q$select ((select count(*) from public.acceso_equipos where huella = 'hb-1')
           + (select count(*) from public.acceso_sesiones where session_id = 'ac5e0000-0000-0000-0000-0000000000f1')
           + (select count(*) from public.acceso_eventos where agent_id = 'ac000000-0000-0000-0000-0000000000e1'))::text$q$, '^0$');

-- 13b. Tope de 10 pedidos de equipo nuevo por persona en 24 h (con la exigencia ENCENDIDA).
select pg_temp.como_postgres();
insert into public.acceso_eventos (accion, agent_id, en)
select 'equipo_nuevo', 'ac000000-0000-0000-0000-0000000000e2', now() - interval '2 hours' from generate_series(1, 10);
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) tope: el equipo 11 en 24 h = demasiados_pendientes, sin código y sin permiso (exigir on)',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido') || ',' || coalesce(r ->> 'codigo', 'sin-codigo') || ',' || (r ->> 'exigir')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f2', 'ac000000-0000-0000-0000-0000000000e2', 'ht-1', '{"kty":"EC"}'::jsonb, 'computadora', null, null, null) r) x$q$,
  '^demasiados_pendientes,false,sin-codigo,true$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(13) tope: no creó equipo, sesión ni un evento más (siguen 10)',
  $q$select ((select count(*) from public.acceso_equipos where huella = 'ht-1')
           || ',' || (select count(*) from public.acceso_sesiones where session_id = 'ac5e0000-0000-0000-0000-0000000000f2')
           || ',' || (select count(*) from public.acceso_eventos where accion = 'equipo_nuevo' and agent_id = 'ac000000-0000-0000-0000-0000000000e2'))::text$q$,
  '^0,0,10$');

-- Con la exigencia APAGADA nadie se queda fuera: `permitido` se conserva.
update public.acceso_config set exigir = false where id = 1;
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) tope con la exigencia apagada: motivo demasiados_pendientes pero permitido true',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido') || ',' || coalesce(r ->> 'codigo', 'sin-codigo')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f2', 'ac000000-0000-0000-0000-0000000000e2', 'ht-1', '{"kty":"EC"}'::jsonb, 'computadora', null, null, null) r) x$q$,
  '^demasiados_pendientes,true,sin-codigo$');
select pg_temp.como_postgres();
update public.acceso_config set exigir = true where id = 1;

-- Con 9 pedidos todavía entra (queda en 10); el siguiente ya no.
delete from public.acceso_eventos where id = (select min(id) from public.acceso_eventos where accion = 'equipo_nuevo' and agent_id = 'ac000000-0000-0000-0000-0000000000e2');
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) con 9 pedidos en 24 h el décimo sí se crea',
  $q$select (r ->> 'motivo') || ',' || ((r ->> 'codigo') is not null)::text
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f3', 'ac000000-0000-0000-0000-0000000000e2', 'ht-2', '{"kty":"EC"}'::jsonb, 'computadora', null, null, null) r) x$q$,
  '^pendiente,true$');
select pg_temp.esperar_escalar('(13) ... y el siguiente ya no',
  $q$select (r ->> 'motivo')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f4', 'ac000000-0000-0000-0000-0000000000e2', 'ht-3', '{"kty":"EC"}'::jsonb, 'computadora', null, null, null) r) x$q$,
  '^demasiados_pendientes$');
-- Los pedidos de hace más de 24 h no cuentan.
select pg_temp.como_postgres();
update public.acceso_eventos set en = now() - interval '25 hours' where accion = 'equipo_nuevo' and agent_id = 'ac000000-0000-0000-0000-0000000000e2';
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) los pedidos de hace 25 h no cuentan',
  $q$select (r ->> 'motivo')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f4', 'ac000000-0000-0000-0000-0000000000e2', 'ht-3', '{"kty":"EC"}'::jsonb, 'computadora', null, null, null) r) x$q$,
  '^pendiente$');
-- Una huella que YA existe no es un pedido nuevo: pasa aunque el tope esté lleno.
select pg_temp.como_postgres();
insert into public.acceso_eventos (accion, agent_id, en)
select 'equipo_nuevo', 'ac000000-0000-0000-0000-0000000000e2', now() - interval '1 hour' from generate_series(1, 10);
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) un equipo que ya existe se sigue renovando con el tope lleno',
  $q$select (r ->> 'motivo')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f3', 'ac000000-0000-0000-0000-0000000000e2', 'ht-2', '{"kty":"EC"}'::jsonb, 'computadora', null, null, null) r) x$q$,
  '^pendiente$');

-- 13c. Un equipo APROBADO que se presenta como móvil: no cambia, y su sesión se corta.
select pg_temp.como_postgres();
insert into public.acceso_equipos (id, huella, llave_publica, codigo, estado, tipo, nombre, aprobado_en, pedido_por) values
  ('ac0e0000-0000-0000-0000-0000000000b3', 'hm-1', '{}'::jsonb, 'FFFFFF', 'aprobado', 'computadora', 'PC Taller 2', now(), 'ac000000-0000-0000-0000-0000000000e3');
insert into public.acceso_sesiones (session_id, equipo_id, agent_id, valido_hasta) values
  ('ac5e0000-0000-0000-0000-0000000000f5', 'ac0e0000-0000-0000-0000-0000000000b3', 'ac000000-0000-0000-0000-0000000000e3', now() + interval '12 hours');
select pg_temp.como('ac000000-0000-0000-0000-0000000000e3', 'ac5e0000-0000-0000-0000-0000000000f5');
select pg_temp.ver('(13) E3 con su equipo aprobado entra', 'todo');
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) aprobado que se presenta como móvil: motivo movil, sin código y sin permiso (exigir on)',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido') || ',' || coalesce(r ->> 'codigo', 'sin-codigo')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f5', 'ac000000-0000-0000-0000-0000000000e3', 'hm-1', '{"kty":"EC"}'::jsonb, 'movil', 'Chrome', 'Android', '10.0.0.7') r) x$q$,
  '^movil,false,sin-codigo$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(13) el equipo sigue computadora y aprobado',
  $q$select tipo || ',' || estado from public.acceso_equipos where huella = 'hm-1'$q$, '^computadora,aprobado$');
select pg_temp.esperar_escalar('(13) su sesión quedó cortada (valido_hasta no pasa de ahora)',
  $q$select (valido_hasta <= now())::text from public.acceso_sesiones where session_id = 'ac5e0000-0000-0000-0000-0000000000f5'$q$, '^true$');
select pg_temp.esperar_escalar('(13) y quedó UN evento equipo_movil_detectado',
  $q$select count(*)::text from public.acceso_eventos where accion = 'equipo_movil_detectado' and equipo_id = 'ac0e0000-0000-0000-0000-0000000000b3'$q$, '^1$');
select pg_temp.como('ac000000-0000-0000-0000-0000000000e3', 'ac5e0000-0000-0000-0000-0000000000f5');
select pg_temp.ver('(13) E3 ya no lee nada con esa sesión', 'nada');
-- Otra vez el mismo día: sigue habiendo UN evento.
select pg_temp.como_service();
select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f5', 'ac000000-0000-0000-0000-0000000000e3', 'hm-1', '{"kty":"EC"}'::jsonb, 'movil', null, null, null);
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(13) el mismo día no repite el evento',
  $q$select count(*)::text from public.acceso_eventos where accion = 'equipo_movil_detectado' and equipo_id = 'ac0e0000-0000-0000-0000-0000000000b3'$q$, '^1$');
-- Al día siguiente sí deja otro.
update public.acceso_eventos set en = now() - interval '2 days' where accion = 'equipo_movil_detectado' and equipo_id = 'ac0e0000-0000-0000-0000-0000000000b3';
select pg_temp.como_service();
select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f5', 'ac000000-0000-0000-0000-0000000000e3', 'hm-1', '{"kty":"EC"}'::jsonb, 'movil', null, null, null);
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(13) pasado un día deja otro evento',
  $q$select count(*)::text from public.acceso_eventos where accion = 'equipo_movil_detectado' and equipo_id = 'ac0e0000-0000-0000-0000-0000000000b3'$q$, '^2$');
-- Con la exigencia apagada, permitido.
update public.acceso_config set exigir = false where id = 1;
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) aprobado como móvil con la exigencia apagada: motivo movil, permitido true',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f5', 'ac000000-0000-0000-0000-0000000000e3', 'hm-1', '{"kty":"EC"}'::jsonb, 'movil', null, null, null) r) x$q$,
  '^movil,true$');
select pg_temp.como_postgres();
update public.acceso_config set exigir = true where id = 1;
-- Al volver a presentarse como computadora entra sin intervención.
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) vuelve a presentarse como computadora: ok y permitido',
  $q$select (r ->> 'motivo') || ',' || (r ->> 'permitido')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f5', 'ac000000-0000-0000-0000-0000000000e3', 'hm-1', '{"kty":"EC"}'::jsonb, 'computadora', null, null, null) r) x$q$,
  '^ok,true$');
select pg_temp.como('ac000000-0000-0000-0000-0000000000e3', 'ac5e0000-0000-0000-0000-0000000000f5');
select pg_temp.ver('(13) ... y E3 lee todo otra vez', 'todo');
-- Un equipo PENDIENTE que se presenta como móvil sigue quedando móvil (como hasta hoy).
select pg_temp.como_postgres();
insert into public.acceso_equipos (id, huella, llave_publica, codigo, estado, tipo, pedido_por) values
  ('ac0e0000-0000-0000-0000-0000000000b4', 'hm-2', '{}'::jsonb, 'GGGGGG', 'pendiente', 'computadora', 'ac000000-0000-0000-0000-0000000000e3');
select pg_temp.como_service();
select pg_temp.esperar_escalar('(13) un pendiente que se presenta como móvil: motivo movil con su código',
  $q$select (r ->> 'motivo') || ',' || coalesce(r ->> 'codigo', 'sin-codigo')
       from (select public.vincular_equipo('ac5e0000-0000-0000-0000-0000000000f6', 'ac000000-0000-0000-0000-0000000000e3', 'hm-2', '{"kty":"EC"}'::jsonb, 'movil', null, null, null) r) x$q$,
  '^movil,GGGGGG$');
select pg_temp.como_postgres();
select pg_temp.esperar_escalar('(13) ... y el equipo pendiente quedó tipo movil',
  $q$select tipo || ',' || estado from public.acceso_equipos where huella = 'hm-2'$q$, '^movil,pendiente$');

-- ===========================================================================
-- 14. El historial del panel: 100 eventos que no son equipo_nuevo + 20 que sí
--     (T8, hueco 10, 2/12/2026)
-- ===========================================================================
-- Un equipo nuevo por persona se puede repetir 10 veces al día: sin separarlos,
-- quien lo provoque empuja fuera de las 100 filas las acciones que importan
-- (aprobar, revocar, bloquear).
select pg_temp.como_postgres();
insert into public.acceso_eventos (accion, agent_id, en)
select 'prueba_historial', 'ac000000-0000-0000-0000-00000000000a', now() - (i * interval '1 second') from generate_series(1, 150) i;
-- Los equipo_nuevo, MÁS VIEJOS que todo lo demás: igual tienen que aparecer.
insert into public.acceso_eventos (accion, agent_id, en)
select 'equipo_nuevo', 'ac000000-0000-0000-0000-00000000000b', now() - interval '10 days' - (i * interval '1 minute') from generate_series(1, 40) i;
select pg_temp.como_seg('ac000000-0000-0000-0000-00000000005e', 1);
select pg_temp.esperar_escalar('(14) eventos: 120 en total (100 + 20)',
  $q$select jsonb_array_length(public.acceso_panel() -> 'eventos')::text$q$, '^120$');
select pg_temp.esperar_escalar('(14) eventos: 20 son equipo_nuevo y 100 no',
  $q$select (count(*) filter (where e ->> 'accion' = 'equipo_nuevo'))::text || ',' || (count(*) filter (where e ->> 'accion' <> 'equipo_nuevo'))::text
       from jsonb_array_elements(public.acceso_panel() -> 'eventos') e$q$,
  '^20,100$');
select pg_temp.esperar_escalar('(14) eventos: mezclados por fecha, el más nuevo primero',
  $q$select (string_agg(e ->> 'id', ',' order by o) = string_agg(e ->> 'id', ',' order by (e ->> 'en')::timestamptz desc, (e ->> 'id')::bigint desc))::text
       from jsonb_array_elements(public.acceso_panel() -> 'eventos') with ordinality t(e, o)$q$,
  '^true$');

-- ===========================================================================
-- 15. D17 también cubre agents.full_name (T8, hueco 6, 2/12/2026)
-- ===========================================================================
-- `presupuestos-data.ts` mostraba `full_name` antes que `display_name`: quien
-- pudiera cambiar su `full_name` (la RLS lo permitía) cambiaba cómo lo ve el
-- resto sin pasar por /seguridad.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.esperar('(15) A: su propio full_name = 42501 del trigger',
  $q$update public.agents set full_name = 'A editado' where id = 'ac000000-0000-0000-0000-00000000000a'$q$,
  '^error 42501: El nombre visible de una cuenta no se cambia desde el CRM');
select pg_temp.esperar('(15) A: re-escribir el MISMO full_name no es un cambio',
  $q$update public.agents set full_name = full_name where id = 'ac000000-0000-0000-0000-00000000000a'$q$, '^filas=1$');
select pg_temp.como('ac000000-0000-0000-0000-0000000000ad', 'ac5e0000-0000-0000-0000-000000000008');
select pg_temp.esperar('(15) AD: el full_name de B = 42501 del trigger',
  $q$update public.agents set full_name = 'B editado' where id = 'ac000000-0000-0000-0000-00000000000b'$q$,
  '^error 42501: El nombre visible de una cuenta no se cambia desde el CRM');
select pg_temp.como_service();
select pg_temp.esperar('(15) service_role cambia un full_name',
  $q$update public.agents set full_name = 'B desde seguridad' where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');
select pg_temp.como_postgres();
select pg_temp.esperar('(15) postgres cambia un full_name',
  $q$update public.agents set full_name = 'B' where id = 'ac000000-0000-0000-0000-00000000000b'$q$, '^filas=1$');

-- ===========================================================================
-- 16. Las cinco políticas que dejaban a una sesión sin equipo tocar lo suyo
--     (T8, hueco 11, 2/12/2026)
-- ===========================================================================
-- `notes_update/delete`, `ai_lessons_update/delete` y `stickers_delete` tenían
-- una rama `agent_id = auth.uid()` (o `created_by`) sin pasar por is_agent():
-- con la exigencia encendida y sin equipo, una sesión podía editar y borrar lo
-- que había creado. Ahora todas exigen is_agent().
select pg_temp.como_postgres();
insert into public.notes (id, contact_id, agent_id, content) values
  ('ac0a0000-0000-0000-0000-000000000001', 'ac0b0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000a', 'nota de A');
insert into public.ai_lessons (id, scope, kind, content, created_by) values
  ('ac0a0000-0000-0000-0000-000000000002', 'global', 'nota', 'lección de A', 'ac000000-0000-0000-0000-00000000000a');
insert into public.stickers (id, storage_path, created_by) values
  ('ac0a0000-0000-0000-0000-000000000003', 'stickers/acceso-por-equipo-prueba.webp', 'ac000000-0000-0000-0000-00000000000a');
-- A con una sesión SIN equipo aprobado (la del equipo pendiente): nada de lo suyo.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000003');
select pg_temp.esperar('(16) sin equipo: no edita sus notas (sin filtro de fila)', $q$update public.notes set content = 'editada' where id is not null$q$, '^filas=0$');
select pg_temp.esperar('(16) sin equipo: no borra sus notas', $q$delete from public.notes where id is not null$q$, '^filas=0$');
select pg_temp.esperar('(16) sin equipo: no edita sus lecciones', $q$update public.ai_lessons set content = 'editada' where id is not null$q$, '^filas=0$');
select pg_temp.esperar('(16) sin equipo: no borra sus lecciones', $q$delete from public.ai_lessons where id is not null$q$, '^filas=0$');
select pg_temp.esperar('(16) sin equipo: no borra sus stickers', $q$delete from public.stickers where id is not null$q$, '^filas=0$');
-- Con el token cerrado por un cambio de clave tampoco.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001', p_iat => pg_temp.iat_hace(3600));
select pg_temp.esperar('(16) token cerrado: no edita sus notas', $q$update public.notes set content = 'editada' where id is not null$q$, '^filas=0$');
select pg_temp.esperar('(16) token cerrado: no borra sus stickers', $q$delete from public.stickers where id is not null$q$, '^filas=0$');
-- Con su equipo aprobado sí toca lo SUYO.
select pg_temp.como('ac000000-0000-0000-0000-00000000000a', 'ac5e0000-0000-0000-0000-000000000001');
select pg_temp.esperar('(16) con equipo: edita su nota', $q$update public.notes set content = 'editada' where id = 'ac0a0000-0000-0000-0000-000000000001'$q$, '^filas=1$');
select pg_temp.esperar('(16) con equipo: edita su lección', $q$update public.ai_lessons set content = 'editada' where id = 'ac0a0000-0000-0000-0000-000000000002'$q$, '^filas=1$');
select pg_temp.esperar('(16) con equipo: borra su sticker', $q$delete from public.stickers where id = 'ac0a0000-0000-0000-0000-000000000003'$q$, '^filas=1$');
select pg_temp.esperar('(16) con equipo: borra su lección', $q$delete from public.ai_lessons where id = 'ac0a0000-0000-0000-0000-000000000002'$q$, '^filas=1$');
select pg_temp.esperar('(16) con equipo: borra su nota', $q$delete from public.notes where id = 'ac0a0000-0000-0000-0000-000000000001'$q$, '^filas=1$');
-- La rama de supervisor/admin sigue: S edita y borra lo ajeno.
select pg_temp.como_postgres();
insert into public.notes (id, contact_id, agent_id, content) values
  ('ac0a0000-0000-0000-0000-000000000004', 'ac0b0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-00000000000a', 'otra nota de A');
select pg_temp.como('ac000000-0000-0000-0000-000000000051', 'ac5e0000-0000-0000-0000-000000000007');
select pg_temp.esperar('(16) supervisor con equipo: edita la nota ajena', $q$update public.notes set content = 'de S' where id = 'ac0a0000-0000-0000-0000-000000000004'$q$, '^filas=1$');
select pg_temp.esperar('(16) supervisor con equipo: borra la nota ajena', $q$delete from public.notes where id = 'ac0a0000-0000-0000-0000-000000000004'$q$, '^filas=1$');

select pg_temp.como_postgres();

-- ---------------------------------------------------------------------------
-- Resultado
-- ---------------------------------------------------------------------------
do $$
declare
  fallas text;
begin
  select string_agg('  - ' || msg, E'\n' order by msg) into fallas from _errores;
  if fallas is not null then
    raise exception E'acceso_por_equipo.sql roto (% error(es)):\n%', (select count(*) from _errores), fallas;
  end if;
end $$;

\echo 'acceso_por_equipo.sql: todas las aserciones pasaron.'

rollback;
