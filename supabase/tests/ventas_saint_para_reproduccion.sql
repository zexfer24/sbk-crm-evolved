-- ===========================================================================
-- Ventas reales para el generador de casos de reproducción (T6b de «Seba v2
-- entrena 48 h en la sombra», 30/11/2026, migración
-- 20261130010000_ventas_saint_para_reproduccion.sql)
--
-- Qué fija:
--   * `public.ventas_saint_para_reproduccion(p_desde)` la ejecuta SOLO
--     `service_role`: anon y authenticated no tienen EXECUTE (los dos revokes) y
--     al llamarla reciben 42501.
--   * Devuelve solo los borradores en estado `creado` (no pendiente, no error,
--     no procesando), con `created_at >= greatest(p_desde, now() - 90 días)`;
--     `p_desde` null = 90 días; un `p_desde` de hace un año NO lee más allá de
--     90 días.
--   * Mapeo: carrito -> conversation_id = origen_id y contact_id de la
--     conversación (conversación borrada: contact_id null); presupuesto ->
--     ambos del presupuesto (con conversación, sin conversación pero con
--     contacto, presupuesto borrado: ambos null).
--   * `items` llega intacto (sin precio) y el orden es created_at desc, id desc.
--
-- Todo dentro de una transacción que termina en `rollback`: borra primero los
-- borradores y presupuestos reales para que los conteos sean exactos, y nada de
-- eso sobrevive.
-- ===========================================================================

begin;

create temporary table _errores (msg text) on commit drop;
grant insert on _errores to anon, authenticated, service_role;

create temporary table _res (k text primary key, v jsonb) on commit drop;
grant insert, select on _res to service_role;

create or replace function pg_temp.probar(q text) returns text
language plpgsql as $$
begin
  execute q;
  return 'ok';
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

-- ---------------------------------------------------------------------------
-- Preparación como postgres (sin RLS)
-- ---------------------------------------------------------------------------
delete from liminal.saint_borradores;
delete from public.presupuestos;

insert into public.whatsapp_channels (id, label, phone_number) values
  ('5e5e0000-1000-0000-0000-000000000b01', 'Canal ventas repro', '+580000009800');
insert into public.contacts (id, phone_number) values
  ('5e5e0000-2000-0000-0000-000000000b01', '+580000009801'),   -- dueño de la conversación del carrito
  ('5e5e0000-2000-0000-0000-000000000b02', '+580000009802'),   -- contacto del presupuesto con conversación
  ('5e5e0000-2000-0000-0000-000000000b03', '+580000009803');   -- contacto del presupuesto sin conversación
insert into public.conversations (id, contact_id, whatsapp_channel_id) values
  ('5e5e0000-3000-0000-0000-000000000b01', '5e5e0000-2000-0000-0000-000000000b01', '5e5e0000-1000-0000-0000-000000000b01'),
  ('5e5e0000-3000-0000-0000-000000000b02', '5e5e0000-2000-0000-0000-000000000b02', '5e5e0000-1000-0000-0000-000000000b01');

-- Presupuestos: p1 con conversación y contacto; p2 sin conversación pero con
-- contacto. El borrador b04 apunta a un presupuesto que NO existe (borrado).
insert into public.presupuestos (id, cliente_nombre, cliente_apellido, contact_id, conversation_id) values
  ('5e5e0000-4000-0000-0000-000000000b01', 'Ana', 'Prueba', '5e5e0000-2000-0000-0000-000000000b02', '5e5e0000-3000-0000-0000-000000000b02'),
  ('5e5e0000-4000-0000-0000-000000000b02', 'Beto', 'Prueba', '5e5e0000-2000-0000-0000-000000000b03', null);

-- Borradores. Cada uno con su origen_id distinto (el índice único parcial solo
-- deja un envío en curso por origen_id).
--   b01 carrito, creado, hace 1 día                          -> entra
--   b02 presupuesto p1 (con conversación), creado, hace 2 h  -> entra
--   b03 presupuesto p2 (sin conversación), creado, hace 3 h  -> entra
--   b04 presupuesto inexistente, creado, hace 4 h            -> entra (ambos null)
--   b05 carrito cuya conversación ya no existe, creado, 5 h  -> entra (contact null)
--   b06 carrito, pendiente, hace 1 h                         -> NO (estado)
--   b07 carrito, error, hace 1 h                             -> NO (estado)
--   b08 carrito, procesando, hace 1 h                        -> NO (estado)
--   b09 carrito, creado, hace 100 días                       -> NO (tope de 90 días)
--   b10 carrito, creado, hace 10 días                        -> entra solo con p_desde viejo o null
insert into liminal.saint_borradores
  (id, origen, origen_id, creado_por, cedula_tipo, cedula_numero, nombre, apellido, telefono, items, estado, created_at)
select
  v.id, v.origen, v.origen_id, '5e5e0000-0000-0000-0000-0000000000b0', 'V', '12345678', 'Ana', 'Prueba', '04120000000',
  v.items, v.estado, now() - v.hace
from (values
  ('5e5e0000-5000-0000-0000-000000000b01'::uuid, 'carrito',     '5e5e0000-3000-0000-0000-000000000b01'::uuid,
    '[{"codprod":"A-001","cantidad":2}]'::jsonb, 'creado',    interval '1 day'),
  ('5e5e0000-5000-0000-0000-000000000b02'::uuid, 'presupuesto', '5e5e0000-4000-0000-0000-000000000b01'::uuid,
    '[{"codprod":"B-002","cantidad":1},{"codprod":"B-003","cantidad":4}]'::jsonb, 'creado', interval '2 hours'),
  ('5e5e0000-5000-0000-0000-000000000b03'::uuid, 'presupuesto', '5e5e0000-4000-0000-0000-000000000b02'::uuid,
    '[{"codprod":"C-004","cantidad":3}]'::jsonb, 'creado',    interval '3 hours'),
  ('5e5e0000-5000-0000-0000-000000000b04'::uuid, 'presupuesto', '5e5e0000-4000-0000-0000-000000000b99'::uuid,
    '[{"codprod":"D-005","cantidad":1}]'::jsonb, 'creado',    interval '4 hours'),
  ('5e5e0000-5000-0000-0000-000000000b05'::uuid, 'carrito',     '5e5e0000-3000-0000-0000-000000000b99'::uuid,
    '[{"codprod":"E-006","cantidad":5}]'::jsonb, 'creado',    interval '5 hours'),
  ('5e5e0000-5000-0000-0000-000000000b06'::uuid, 'carrito',     '5e5e0000-3000-0000-0000-000000000b06'::uuid,
    '[{"codprod":"F-007","cantidad":1}]'::jsonb, 'pendiente', interval '1 hour'),
  ('5e5e0000-5000-0000-0000-000000000b07'::uuid, 'carrito',     '5e5e0000-3000-0000-0000-000000000b07'::uuid,
    '[{"codprod":"G-008","cantidad":1}]'::jsonb, 'error',     interval '1 hour'),
  ('5e5e0000-5000-0000-0000-000000000b08'::uuid, 'carrito',     '5e5e0000-3000-0000-0000-000000000b08'::uuid,
    '[{"codprod":"H-009","cantidad":1}]'::jsonb, 'procesando', interval '1 hour'),
  ('5e5e0000-5000-0000-0000-000000000b09'::uuid, 'carrito',     '5e5e0000-3000-0000-0000-000000000b09'::uuid,
    '[{"codprod":"I-010","cantidad":1}]'::jsonb, 'creado',    interval '100 days'),
  ('5e5e0000-5000-0000-0000-000000000b10'::uuid, 'carrito',     '5e5e0000-3000-0000-0000-000000000b10'::uuid,
    '[{"codprod":"J-011","cantidad":7}]'::jsonb, 'creado',    interval '10 days')
) as v(id, origen, origen_id, items, estado, hace);

-- ---------------------------------------------------------------------------
-- Caso a · quién la puede ejecutar (privilegio y llamada real)
-- ---------------------------------------------------------------------------
do $$
declare
  f constant text := 'public.ventas_saint_para_reproduccion(timestamptz)';
begin
  if has_function_privilege('anon', f, 'execute') then
    insert into _errores(msg) values ('a: anon tiene EXECUTE sobre ventas_saint_para_reproduccion.');
  end if;
  if has_function_privilege('authenticated', f, 'execute') then
    insert into _errores(msg) values ('a: authenticated tiene EXECUTE sobre ventas_saint_para_reproduccion.');
  end if;
  if not has_function_privilege('service_role', f, 'execute') then
    insert into _errores(msg) values ('a: service_role no tiene EXECUTE sobre ventas_saint_para_reproduccion.');
  end if;
end $$;

set local role anon;
select pg_temp.esperar('a: anon llamándola',
  $q$select * from public.ventas_saint_para_reproduccion(now() - interval '1 day')$q$,
  '^error 42501');
reset role;

set local role authenticated;
select pg_temp.esperar('a: authenticated llamándola',
  $q$select * from public.ventas_saint_para_reproduccion(now() - interval '1 day')$q$,
  '^error 42501');
reset role;

-- ---------------------------------------------------------------------------
-- Llamadas como service_role
-- ---------------------------------------------------------------------------
set local role service_role;
-- 'rango': p_desde de hace 3 días (b10, de hace 10 días, queda fuera).
insert into _res select 'rango', coalesce(jsonb_agg(to_jsonb(r) order by r.creado_en desc, r.id desc), '[]'::jsonb)
  from public.ventas_saint_para_reproduccion(now() - interval '3 days') r;
-- 'nulo': p_desde null = últimos 90 días (entra b10, no b09).
insert into _res select 'nulo', coalesce(jsonb_agg(to_jsonb(r) order by r.creado_en desc, r.id desc), '[]'::jsonb)
  from public.ventas_saint_para_reproduccion(null) r;
-- 'viejo': p_desde de hace un año; el tope de 90 días manda (no entra b09).
insert into _res select 'viejo', coalesce(jsonb_agg(to_jsonb(r) order by r.creado_en desc, r.id desc), '[]'::jsonb)
  from public.ventas_saint_para_reproduccion(now() - interval '365 days') r;
-- 'orden': los ids en el orden TAL CUAL los devuelve la función (sin reordenar).
insert into _res select 'orden', coalesce(jsonb_agg(o.id order by o.n), '[]'::jsonb)
  from (select r.id, row_number() over () as n
          from public.ventas_saint_para_reproduccion(null) r) o;
reset role;

-- ---------------------------------------------------------------------------
-- Caso b · filas dentro del rango y solo `creado`
-- ---------------------------------------------------------------------------
do $$
declare
  rango jsonb := (select v from _res where k = 'rango');
  nulo  jsonb := (select v from _res where k = 'nulo');
  viejo jsonb := (select v from _res where k = 'viejo');
  ids text;
begin
  select string_agg(e ->> 'id', ',' order by e ->> 'id') into ids from jsonb_array_elements(rango) e;
  if ids is distinct from '5e5e0000-5000-0000-0000-000000000b01,5e5e0000-5000-0000-0000-000000000b02,5e5e0000-5000-0000-0000-000000000b03,5e5e0000-5000-0000-0000-000000000b04,5e5e0000-5000-0000-0000-000000000b05' then
    insert into _errores(msg) values ('b: con p_desde de hace 3 días deben salir solo b01..b05 (creado, en rango); salió ' || coalesce(ids, 'nada'));
  end if;

  if jsonb_array_length(nulo) <> 6 then
    insert into _errores(msg) values ('b: con p_desde null deben salir 6 (b01..b05 + b10); salieron ' || jsonb_array_length(nulo));
  end if;
  if not exists (select 1 from jsonb_array_elements(nulo) e where e ->> 'id' = '5e5e0000-5000-0000-0000-000000000b10') then
    insert into _errores(msg) values ('b: p_desde null debe incluir b10 (hace 10 días).');
  end if;

  if exists (select 1 from jsonb_array_elements(viejo) e where e ->> 'id' = '5e5e0000-5000-0000-0000-000000000b09') then
    insert into _errores(msg) values ('b: el tope de 90 días no se respetó: salió b09 (hace 100 días).');
  end if;
  if jsonb_array_length(viejo) <> 6 then
    insert into _errores(msg) values ('b: con p_desde de hace un año deben salir 6; salieron ' || jsonb_array_length(viejo));
  end if;

  -- Ningún borrador que no sea `creado` (b06 pendiente, b07 error, b08 procesando).
  if exists (select 1 from jsonb_array_elements(viejo) e
              where e ->> 'id' in ('5e5e0000-5000-0000-0000-000000000b06','5e5e0000-5000-0000-0000-000000000b07','5e5e0000-5000-0000-0000-000000000b08')) then
    insert into _errores(msg) values ('b: salió un borrador que no está en estado creado.');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Caso c · mapeo de carrito y presupuesto, e items intactos
-- ---------------------------------------------------------------------------
do $$
declare
  nulo jsonb := (select v from _res where k = 'nulo');
  fila jsonb;
begin
  -- b01: carrito -> conversación = origen_id, contacto de la conversación.
  select e into fila from jsonb_array_elements(nulo) e where e ->> 'id' = '5e5e0000-5000-0000-0000-000000000b01';
  if fila ->> 'origen' <> 'carrito'
     or fila ->> 'conversation_id' <> '5e5e0000-3000-0000-0000-000000000b01'
     or fila ->> 'contact_id' <> '5e5e0000-2000-0000-0000-000000000b01'
     or fila -> 'items' <> '[{"codprod":"A-001","cantidad":2}]'::jsonb then
    insert into _errores(msg) values ('c: mapeo del carrito b01 incorrecto: ' || fila::text);
  end if;
  if (fila ->> 'creado_en') is null then
    insert into _errores(msg) values ('c: creado_en vacío en b01.');
  end if;

  -- b02: presupuesto con conversación -> ambos del presupuesto; dos renglones intactos.
  select e into fila from jsonb_array_elements(nulo) e where e ->> 'id' = '5e5e0000-5000-0000-0000-000000000b02';
  if fila ->> 'origen' <> 'presupuesto'
     or fila ->> 'conversation_id' <> '5e5e0000-3000-0000-0000-000000000b02'
     or fila ->> 'contact_id' <> '5e5e0000-2000-0000-0000-000000000b02'
     or fila -> 'items' <> '[{"codprod":"B-002","cantidad":1},{"codprod":"B-003","cantidad":4}]'::jsonb then
    insert into _errores(msg) values ('c: mapeo del presupuesto con conversación b02 incorrecto: ' || fila::text);
  end if;

  -- b03: presupuesto sin conversación pero con contacto.
  select e into fila from jsonb_array_elements(nulo) e where e ->> 'id' = '5e5e0000-5000-0000-0000-000000000b03';
  if fila -> 'conversation_id' <> 'null'::jsonb
     or fila ->> 'contact_id' <> '5e5e0000-2000-0000-0000-000000000b03' then
    insert into _errores(msg) values ('c: presupuesto sin conversación b03 debe traer conversation_id null y su contacto: ' || fila::text);
  end if;

  -- b04: presupuesto borrado -> ambos null.
  select e into fila from jsonb_array_elements(nulo) e where e ->> 'id' = '5e5e0000-5000-0000-0000-000000000b04';
  if fila -> 'conversation_id' <> 'null'::jsonb or fila -> 'contact_id' <> 'null'::jsonb then
    insert into _errores(msg) values ('c: presupuesto borrado b04 debe traer ambos null: ' || fila::text);
  end if;

  -- b05: carrito cuya conversación ya no existe -> conversation_id = origen_id, contact_id null.
  select e into fila from jsonb_array_elements(nulo) e where e ->> 'id' = '5e5e0000-5000-0000-0000-000000000b05';
  if fila ->> 'conversation_id' <> '5e5e0000-3000-0000-0000-000000000b99' or fila -> 'contact_id' <> 'null'::jsonb then
    insert into _errores(msg) values ('c: carrito de conversación borrada b05 debe traer conversation_id=origen_id y contact_id null: ' || fila::text);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Caso d · orden: created_at desc (b02 2h, b03 3h, b04 4h, b05 5h, b01 1 día, b10 10 días)
-- ---------------------------------------------------------------------------
do $$
declare
  orden jsonb := (select v from _res where k = 'orden');
  esperado jsonb := '["5e5e0000-5000-0000-0000-000000000b02","5e5e0000-5000-0000-0000-000000000b03","5e5e0000-5000-0000-0000-000000000b04","5e5e0000-5000-0000-0000-000000000b05","5e5e0000-5000-0000-0000-000000000b01","5e5e0000-5000-0000-0000-000000000b10"]'::jsonb;
begin
  if orden <> esperado then
    insert into _errores(msg) values ('d: orden incorrecto; salió ' || orden::text);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Veredicto
-- ---------------------------------------------------------------------------
do $$
declare
  n integer;
  todos text;
begin
  select count(*), string_agg(msg, E'\n') into n, todos from _errores;
  if n > 0 then
    raise exception E'ventas_saint_para_reproduccion: % fallas:\n%', n, todos;
  end if;
end $$;

rollback;
