-- ===========================================================================
-- Las siete funciones `facturado_*` de «Ventas SAINT» (3/12/2026), plan
-- «Ventas SAINT», V-T3 (migración 20261203010000_ventas_saint_facturado.sql;
-- contrato jsonb en src/lib/ventas-saint/parse.ts y tipos.ts).
--
-- Qué fija (los 17 casos del anexo de base §5, ajustados al brief de V-T3):
--    1. online + tienda + por_clasificar = venta_diaria por día (base, IVA,
--       total, divisa y facturas), con filas `otro`, `sin_clasificar` y nulos.
--    2. crm+caja -> Online; directa+asesor -> Online; directa+caja -> Tienda.
--    3. cuadre.diferencia != 0 si la vista diaria trae 1 Bs de más.
--    4. Un asesor no lee ventas ajenas: 42501 en las cuatro de gerencia;
--       facturado_pedidos sin filtro solo da lo suyo; p_creado_por = otro -> 0.
--    5. facturado_pedido_productos de un pedido ajeno o inexistente: P0002 con
--       el MISMO mensaje.
--    6. por_estado y facturado_alertas de un asesor no cuentan lo de otro.
--    7. caja, sin fila en agents y seguridad: 42501 en las siete; anon sin EXECUTE.
--    8. Un select directo a cada vista y tabla base como authenticated da error
--       de permiso, no 0 filas.
--    9. Un documento de las 23:30 de Caracas cae en su día y hora, y un pedido
--       de las 23:30 de Caracas (03:30 UTC) en su día, con la sesión en UTC.
--   10. La suma por hora = el total del día; p_corte excluye lo posterior (y lo
--       que cae justo en el corte).
--   11. Suma de por_asesor + crm_sin_asignar = CRM del detalle; una factura en
--       dos borradores cuenta una vez.
--   12. Lo directo nunca entra en la lista de asesores aunque el nombre coincida.
--   13. facturado_productos con módulo: SV002 sin la vista; con una
--       ventas_por_producto_modulo de prueba, un producto de una factura CRM
--       cobrada en caja sale en Online.
--   14. Un centinela (costo_neto = 987654321): ni el número ni «costo» salen en
--       ninguna de las siete.
--   15. Alertas: 23 h 59 no, 24 h 01 sí; facturada sin diferencias no; error
--       reintentado con éxito no.
--   16. Sin vistas -> SV001; sin SELECT de postgres -> SV001, nunca 42501; un
--       asesor recibe 42501 en ambos casos.
--   17. Rango nulo/invertido/de más de 400 días -> 22023; origen_comparable
--       falso si empieza el 2/12 y cierto el 3/12.
--   18. Divisa SIN IVA: `divisa * base / total` (un documento con IVA, uno sin IVA, total 0,
--       el corte sin aplicarla dos veces) y las sumas de divisa a 2 decimales (3/12/2026).
--   19. SV003: `facturado_productos` no muestra el ranking mientras `ventas_por_producto`
--       no cuadre con `venta_diaria` (sin y con módulo), SV002 antes que SV003, tolerancia
--       max(1, 0,1 %), y se cura sola con la vista corregida.
--   Y además: estado traducido de los cinco estados de la espera, cursor sin
--   repetidos ni saltos con creado_en empatado, serie completa de 24/N tramos,
--   producto de un pedido no facturado desde sus items, y las claves exactas del
--   jsonb que espera parse.ts.
--
-- NECESITA UNA BASE SIN las vistas de SAINT ni el rol `liminal_replicator` (los
-- crea y administra el agente externo LiminalReplicant, solo en producción): si
-- existen, aborta en vez de tocarlas. En su lugar arma una FIXTURE: una tabla de
-- documentos y otra de renglones, y las vistas se DERIVAN de ellas (si fueran
-- tablas sueltas, el cuadre sería circular). El dueño de las vistas es un rol
-- temporal (`vsf_owner`), para probar los grants de verdad: `postgres` NO hereda
-- sus privilegios (`with inherit false, set true`). OJO: `postgres` es miembro de
-- `pg_read_all_data` y lee TODAS las vistas igual (ver la sección 16): el test de
-- la guarda de SELECT usa un rol aparte (`vsf_probe`) que no tiene esa membresía.
--
-- La sesión corre en UTC a propósito: la zona de Caracas la tienen que poner las
-- funciones (`set timezone`), no el cliente.
--
-- Corre como `authenticated` con la `sub` de usuarios reales (como `postgres` se
-- salta la RLS y no mediría nada). Localmente, con la migración ya aplicada:
--   docker exec -i supabase_db_Liminal_CRM psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f - < supabase/tests/ventas_saint_facturado.sql
-- Termina en rollback: no deja datos ni el rol.
-- ===========================================================================

begin;

set local timezone = 'UTC';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'liminal_replicator') then
    raise exception 'ventas_saint_facturado.sql necesita una base SIN el rol liminal_replicator (es la base real de SAINT: no se toca). Córrelo contra la base local o la del CI.';
  end if;
  if exists (
    select 1 from pg_class
     where relnamespace = 'public'::regnamespace
       and relname in ('venta_diaria', 'venta_diaria_detalle', 'ventas_por_producto', 'ventas_por_producto_modulo',
                       'ventas_por_documento', 'pedidos_crm_estado', 'esperas_crm_productos',
                       'safact', 'saitemfac', 'ssusrs')
  ) then
    raise exception 'ventas_saint_facturado.sql necesita una base SIN las vistas de SAINT en public (ya existen: no se tocan). Córrelo contra la base local o la del CI.';
  end if;
  if exists (select 1 from pg_roles where rolname in ('vsf_owner', 'vsf_probe')) then
    raise exception 'ventas_saint_facturado.sql: los roles temporales vsf_owner o vsf_probe ya existen.';
  end if;
end $$;

create temporary table _errores (msg text) on commit drop;
grant insert on _errores to authenticated, anon, service_role;

-- Resultados de las funciones, guardados por clave para verificarlos después.
create temporary table _r (clave text primary key, j jsonb);
grant select, insert, update on _r to authenticated, anon, service_role;

-- Utilidades ---------------------------------------------------------------

-- Cambia de rol y de `sub` (null = vuelve a postgres).
create or replace function pg_temp.como(p_rol text, p_sub text default null) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', coalesce(p_sub, ''), true);
  if p_rol is not null then
    execute format('set local role %I', p_rol);
  end if;
end $$;

-- Ejecuta una consulta que devuelve un jsonb; lo guarda en _r (si hay clave) y
-- devuelve 'ok' o 'error <sqlstate>: <mensaje>'.
create or replace function pg_temp.llamar(p_clave text, q text) returns text
language plpgsql as $$
declare
  v jsonb;
begin
  execute q into v;
  if p_clave is not null then
    insert into _r (clave, j) values (p_clave, v)
    on conflict (clave) do update set j = excluded.j;
  end if;
  return 'ok';
exception when others then
  return 'error ' || sqlstate || ': ' || sqlerrm;
end $$;

-- Ejecuta una sentencia cualquiera; devuelve 'ok' o 'error <sqlstate>: <mensaje>'.
create or replace function pg_temp.probar(q text) returns text
language plpgsql as $$
begin
  execute q;
  return 'ok';
exception when others then
  return 'error ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.esperar(etiqueta text, r text, patron text) returns void
language plpgsql as $$
begin
  if r !~ patron then
    insert into _errores(msg) values (format('%s: se esperaba /%s/ y salió "%s".', etiqueta, patron, r));
  end if;
end $$;

-- Compara un valor del jsonb guardado (jsonpath) con lo esperado. jsonb compara
-- los números como números: 29.00 = 29.
create or replace function pg_temp.q(etiqueta text, p_clave text, ruta text, esperado jsonb) returns void
language plpgsql as $$
declare
  v_j jsonb;
  v_obt jsonb;
begin
  select j into v_j from _r where _r.clave = p_clave;
  if v_j is null then
    insert into _errores(msg) values (format('%s: no hay resultado guardado "%s".', etiqueta, p_clave));
    return;
  end if;
  v_obt := coalesce(jsonb_path_query_first(v_j, ruta::jsonpath), '"<ausente>"'::jsonb);
  if v_obt is distinct from esperado then
    insert into _errores(msg) values (format('%s: en %s se esperaba %s y salió %s.', etiqueta, ruta, esperado, v_obt));
  end if;
end $$;

create or replace function pg_temp.igual(etiqueta text, a text, b text) returns void
language plpgsql as $$
begin
  if a is distinct from b then
    insert into _errores(msg) values (format('%s: "%s" y "%s" no son iguales.', etiqueta, a, b));
  end if;
end $$;

create or replace function pg_temp.cmp(etiqueta text, obtenido numeric, esperado numeric) returns void
language plpgsql as $$
begin
  if obtenido is distinct from esperado then
    insert into _errores(msg) values (format('%s: se obtuvo %s, se esperaba %s.', etiqueta, obtenido, esperado));
  end if;
end $$;

-- Claves del objeto (o del primer elemento de un arreglo) en el jsonpath dado.
create or replace function pg_temp.claves(etiqueta text, p_clave text, ruta text, esperado text) returns void
language plpgsql as $$
declare
  v_j jsonb;
  v_obj jsonb;
  v_obt text;
begin
  select j into v_j from _r where _r.clave = p_clave;
  v_obj := jsonb_path_query_first(v_j, ruta::jsonpath);
  if v_obj is null or jsonb_typeof(v_obj) <> 'object' then
    insert into _errores(msg) values (format('%s: en %s no hay un objeto (%s).', etiqueta, ruta, coalesce(v_obj::text, 'ausente')));
    return;
  end if;
  select string_agg(k, ',' order by k) into v_obt from jsonb_object_keys(v_obj) k;
  if v_obt is distinct from esperado then
    insert into _errores(msg) values (format('%s: las claves de %s son "%s" y se esperaban "%s".', etiqueta, ruta, v_obt, esperado));
  end if;
end $$;

-- ids de pedidos de la prueba
create or replace function pg_temp.pid(n int) returns uuid language sql immutable as
$$ select ('f7000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- Un borrador de SAINT de la prueba (cedula_numero 'FXT…' es la marca que usa la
-- vista de la fixture para no mezclar borradores reales de la base local).
create or replace function pg_temp.b(n int, por uuid, creado timestamptz, p_estado text,
                                     p_error text default null, nombre text default 'Juan', apellido text default 'Pérez',
                                     p_items jsonb default '[{"codprod":"FXT-P1","cantidad":1}]',
                                     p_origen_id uuid default gen_random_uuid(),
                                     p_origen text default 'carrito') returns void
language plpgsql as $$
begin
  insert into liminal.saint_borradores (id, origen, origen_id, creado_por, cedula_tipo, cedula_numero, nombre, apellido,
                                        telefono, items, estado, error, created_at)
  values (pg_temp.pid(n), p_origen, p_origen_id, por, 'V', 'FXT' || n::text, nombre, apellido, '', p_items, p_estado, p_error, creado);
end $$;

-- ---------------------------------------------------------------------------
-- Usuarios: S supervisor; A y B asesores; C caja; N sin fila en agents;
-- G seguridad (solo si agents_role_check lo admite en esta base).
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('f7a00000-0000-0000-0000-0000000000b1', 'super-facturado@sbk.test',  jsonb_build_object('display_name', 'Super Facturado'), '{"role":"supervisor"}'::jsonb),
  ('f7a00000-0000-0000-0000-0000000000a1', 'asesor1-facturado@sbk.test', jsonb_build_object('display_name', 'Ana Asesora SAINT'), '{}'::jsonb),
  ('f7a00000-0000-0000-0000-0000000000a2', 'asesor2-facturado@sbk.test', jsonb_build_object('display_name', 'Beto Asesor'), '{}'::jsonb),
  ('f7a00000-0000-0000-0000-0000000000c1', 'caja-facturado@sbk.test',   jsonb_build_object('display_name', 'Caja Facturado'), '{"role":"caja"}'::jsonb),
  ('f7a00000-0000-0000-0000-0000000000a5', 'sin-fila-facturado@sbk.test', jsonb_build_object('display_name', 'Sin Fila'), '{}'::jsonb),
  ('f7a00000-0000-0000-0000-0000000000a6', 'seguridad-facturado@sbk.test', jsonb_build_object('display_name', 'Seguridad Facturado'), '{}'::jsonb);
delete from public.agents where id = 'f7a00000-0000-0000-0000-0000000000a5';

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'agents_role_check' and pg_get_constraintdef(oid) like '%seguridad%') then
    update public.agents set role = 'seguridad' where id = 'f7a00000-0000-0000-0000-0000000000a6';
  else
    -- Esta base no conoce el rol seguridad: el usuario G se quita (su caso no corre).
    delete from public.agents where id = 'f7a00000-0000-0000-0000-0000000000a6';
  end if;
end $$;

-- Productos con código SAINT (para la descripción de un pedido no facturado).
insert into public.products (id, name, price, currency, stock_quantity, saint_code, is_active) values
  ('f7a00000-0000-0000-0000-00000000f001', 'Catalogo uno', 1, 'USD', 1, 'FXT-P1', true);

-- ---------------------------------------------------------------------------
-- 16a. Sin vistas: SV001 (nunca ceros ni «no autorizado» disfrazado). El rol se
--      mira ANTES que las vistas: quien no puede leer recibe 42501 igual.
-- ---------------------------------------------------------------------------
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('16a S totales sin vistas', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error SV001');
select pg_temp.esperar('16a S online sin vistas', pg_temp.llamar(null, $q$select public.facturado_online('2026-12-03', '2026-12-04')$q$), '^error SV001');
select pg_temp.esperar('16a S tienda sin vistas', pg_temp.llamar(null, $q$select public.facturado_tienda('2026-12-03', '2026-12-04')$q$), '^error SV001');
select pg_temp.esperar('16a S productos sin vistas', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error SV001');
select pg_temp.esperar('16a S pedidos sin vistas', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-12-03', '2026-12-04')$q$), '^error SV001');
select pg_temp.esperar('16a S pedido_productos sin vistas', pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000001')$q$), '^error SV001');
select pg_temp.esperar('16a S alertas sin vistas', pg_temp.llamar(null, $q$select public.facturado_alertas()$q$), '^error SV001');

select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a1');
select pg_temp.esperar('16a A totales sin vistas: 42501, no SV001', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('16a A online sin vistas: 42501', pg_temp.llamar(null, $q$select public.facturado_online('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('16a A tienda sin vistas: 42501', pg_temp.llamar(null, $q$select public.facturado_tienda('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('16a A productos sin vistas: 42501', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('16a A pedidos sin vistas: SV001 (alcance propio)', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-12-03', '2026-12-04')$q$), '^error SV001');

select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000c1');
select pg_temp.esperar('16a caja pedidos sin vistas: 42501', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.como(null);

-- ---------------------------------------------------------------------------
-- La fixture: rol dueño, tablas, vistas, grants (lo que haría el script de
-- permisos del VPS) y funciones de mentira de `liminal`.
-- ---------------------------------------------------------------------------
create role vsf_owner nologin;
grant vsf_owner to postgres with inherit false, set true;
grant create on schema public to vsf_owner;
grant usage, create on schema liminal to vsf_owner;
grant select on liminal.saint_borradores to vsf_owner;
-- La vista de pedidos lee `liminal.saint_borradores` como su dueño: RLS le aplica.
create policy fx_vsf_owner_select on liminal.saint_borradores for select to vsf_owner using (true);

set local role vsf_owner;

create table public.fx_usuarios (codusua text primary key, nombre text);
-- `divisa` es lo que trae SAINT en `divisa_neto` (3/12/2026): `total / tasa`, es decir CON IVA y a la
-- tasa interna de SAINT (1200 en la realidad; aquí 12 por defecto para que las cifras se lean, y 1200
-- en los documentos 20 a 23). `sin_divisa` deja la divisa en null (un documento sin ese dato).
create table public.fx_documentos (
  numdoc int primary key, fechae timestamp not null, tipofac text not null, origen text, tipo_facturacion text,
  codesta text, codusua text, base numeric, iva numeric, total numeric,
  tasa numeric not null default 12, sin_divisa boolean not null default false,
  divisa numeric generated always as (case when sin_divisa then null else total / tasa end) stored
);
create table public.fx_renglones (
  numdoc int not null, coditem text not null, descrip text, cantidad numeric, venta_neta numeric, costo numeric
);
create table public.fx_ajuste_diaria (dia date, canal text, venta_base numeric);
-- Días que `venta_diaria` NO trae aunque el detalle sí (C4: la vista diaria vacía con detalle).
create table public.fx_oculta_diaria (dia date primary key);
create table public.fx_esperas (
  borrador_id uuid primary key, numero_espera int, estado_espera text, factura_numero text, facturada_en timestamp,
  facturada_por text, nombre_facturador text, codesta_factura text, tipo_facturacion text,
  monto_espera numeric, factura_monto numeric, factura_mtototal numeric, productos_con_diferencia int
);
create table public.fx_espera_renglones (
  codsucu text, numero_espera int, factura_numero text, facturada_por text, facturada_en timestamp,
  coditem text, descripcion text, cantidad_pedida numeric, cantidad_facturada numeric,
  precio_facturado numeric, total_facturado numeric, resultado text
);

-- Los nombres y tipos de la vista REAL de producción (confirmados por el VPS el 3/12/2026): los montos
-- ya vienen NETOS (`monto_neto`, `iva_neto`, `total_neto`, `divisa_neto`) y el origen y el tipo de
-- facturación ya vienen resueltos. NO trae `venta_base/iva/venta_total/venta_divisa` (esos son de
-- `venta_diaria` y `venta_diaria_detalle`).
create view public.ventas_por_documento as
  select '00'::text as codsucu, d.tipofac, d.numdoc::text as numerod, d.fechae, d.fechae::date as dia, d.codusua, d.codesta,
         null::text as codclie,
         case when d.origen = 'crm' or d.tipo_facturacion = 'asesor' then 'online' else 'tienda' end as canal,
         null::text as numero_espera, d.codusua as facturada_por,
         d.base as monto_neto, d.iva as iva_neto, d.total as total_neto, d.divisa as divisa_neto,
         0::numeric as contado_neto, d.total as credito_neto,
         d.origen, d.tipo_facturacion, u.nombre as nombre_usuario
    from public.fx_documentos d
    left join public.fx_usuarios u on u.codusua = d.codusua;

create view public.venta_diaria_detalle as
  select d.fechae::date as dia, d.origen, d.tipo_facturacion, d.codesta, d.codusua, u.nombre as nombre_usuario,
         count(*) filter (where d.tipofac = 'A') as facturas,
         count(*) filter (where d.tipofac = 'B') as devoluciones,
         sum(d.base) as venta_base, sum(d.iva) as iva, sum(d.total) as venta_total, sum(d.divisa) as venta_divisa,
         0::numeric as contado, 0::numeric as credito
    from public.fx_documentos d
    left join public.fx_usuarios u on u.codusua = d.codusua
   group by d.fechae::date, d.origen, d.tipo_facturacion, d.codesta, d.codusua, u.nombre;

create view public.venta_diaria as
  select x.dia, x.canal,
         sum(x.facturas) as facturas, sum(x.devoluciones) as devoluciones,
         sum(x.venta_base) as venta_base, sum(x.iva) as iva, sum(x.venta_total) as venta_total, sum(x.venta_divisa) as venta_divisa,
         0::numeric as contado, 0::numeric as credito
    from (
      select d.fechae::date as dia,
             case when d.origen = 'crm' or d.tipo_facturacion = 'asesor' then 'online' else 'tienda' end as canal,
             case when d.tipofac = 'A' then 1 else 0 end as facturas,
             case when d.tipofac = 'B' then 1 else 0 end as devoluciones,
             d.base as venta_base, d.iva, d.total as venta_total, d.divisa as venta_divisa
        from public.fx_documentos d
      union all
      select a.dia, a.canal, 0, 0, a.venta_base, 0, 0, 0 from public.fx_ajuste_diaria a
    ) x
   where not exists (select 1 from public.fx_oculta_diaria o where o.dia = x.dia)
   group by x.dia, x.canal;

create view public.ventas_por_producto as
  select d.fechae::date as dia,
         case when d.origen = 'crm' or d.tipo_facturacion = 'asesor' then 'online' else 'tienda' end as canal,
         r.coditem, max(r.descrip) as descripcion, count(*) as lineas,
         sum(r.cantidad) as cantidad_neta, sum(r.venta_neta) as venta_neta, sum(r.costo) as costo_neto
    from public.fx_renglones r
    join public.fx_documentos d on d.numdoc = r.numdoc
   group by d.fechae::date, 2, r.coditem;

create view public.pedidos_crm_estado as
  select b.id as borrador_id, b.origen, b.origen_id, b.creado_por, b.created_at as creado_en, b.estado as estado_borrador,
         e.numero_espera, coalesce(e.estado_espera, 'sin_espera') as estado_espera, e.factura_numero, e.facturada_en,
         e.facturada_por, e.nombre_facturador, e.codesta_factura, e.tipo_facturacion, e.monto_espera, e.factura_monto,
         e.factura_mtototal, e.productos_con_diferencia
    from liminal.saint_borradores b
    left join public.fx_esperas e on e.borrador_id = b.id
   where b.cedula_numero like 'FXT%';

create view public.esperas_crm_productos as
  select r.codsucu, r.numero_espera, r.factura_numero, r.facturada_por, r.facturada_en, r.coditem, r.descripcion,
         r.cantidad_pedida, r.cantidad_facturada, r.precio_facturado, r.total_facturado, r.resultado
    from public.fx_espera_renglones r;

-- Lo que el script de permisos le da a `postgres`; authenticated y anon, nada.
grant select on public.ventas_por_documento, public.venta_diaria_detalle, public.venta_diaria, public.ventas_por_producto,
                public.pedidos_crm_estado, public.esperas_crm_productos to postgres;
grant select, insert, update, delete on public.fx_usuarios, public.fx_documentos, public.fx_renglones,
                public.fx_ajuste_diaria, public.fx_oculta_diaria, public.fx_esperas, public.fx_espera_renglones to postgres;

-- Las dos funciones de `liminal` que las vistas reales llaman (de mentira aquí).
create function liminal.ventas_cfg() returns int language sql as $$ select 1 $$;
create function liminal.borrador_de_espera(p_numero int) returns uuid language sql as $$ select null::uuid $$;
revoke execute on function liminal.ventas_cfg() from public;
revoke execute on function liminal.borrador_de_espera(int) from public;
grant execute on function liminal.ventas_cfg() to postgres;
grant execute on function liminal.borrador_de_espera(int) to postgres;

reset role;

-- ---------------------------------------------------------------------------
-- Datos. Documentos fijos (diciembre de 2026: el 3/12 es el origen del módulo).
--   Día 3/12: ver las cuentas en los casos de abajo.
-- ---------------------------------------------------------------------------
insert into public.fx_usuarios values ('U1', 'Ana Asesora SAINT'), ('U2', 'Caja Uno'), ('U3', 'Pedro Cajero');

insert into public.fx_documentos (numdoc, fechae, tipofac, origen, tipo_facturacion, codesta, codusua, base, iva, total, sin_divisa) values
  (1,  '2026-12-03 08:15', 'A', 'crm',     'caja',           'C1', 'U2', 100,  16,   116,   false),
  (2,  '2026-12-03 09:30', 'A', 'crm',     'asesor',         'W1', 'U1', 200,  32,   232,   false),
  (3,  '2026-12-03 10:00', 'A', 'directa', 'asesor',         'W1', 'U1', 50,   8,    58,    false),
  (4,  '2026-12-03 10:45', 'A', 'directa', 'caja',           'C1', 'U2', 400,  64,   464,   false),
  (5,  '2026-12-03 23:30', 'A', 'directa', 'caja',           'C2', 'U3', 80,   12.8, 92.8,  false),
  (6,  '2026-12-03 11:00', 'B', 'directa', 'caja',           'C1', 'U2', -40,  -6.4, -46.4, false),
  (7,  '2026-12-03 12:00', 'A', 'directa', 'otro',           'C3', 'U9', 30,   4.8,  34.8,  false),
  (8,  '2026-12-03 14:30', 'A', 'directa', 'sin_clasificar', null, null, 20,   3.2,  23.2,  true),
  (9,  '2026-12-03 13:00', 'A', null,      null,             'C4', 'U3', 10,   1.6,  11.6,  false),
  (10, '2026-12-03 15:30', 'A', 'directa', 'caja',           'C1', 'U2', 70,   11.2, 81.2,  false),
  (15, '2026-12-03 14:00:00', 'A', 'directa', 'caja',        'C2', 'U3', 5,    0,    5,     false),
  (11, '2026-12-04 09:00', 'A', 'crm',     'asesor',         'W1', 'U1', 300,  48,   348,   false),
  (12, '2026-12-04 10:00', 'A', 'directa', 'caja',           'C1', 'U2', 150,  24,   174,   false),
  (13, '2026-12-02 09:00', 'A', 'directa', 'caja',           'C1', 'U2', 500,  80,   580,   false),
  (14, '2026-12-02 10:00', 'A', 'crm',     'asesor',         'W1', 'U1', 100,  16,   116,   false);

-- La divisa SIN IVA (3/12/2026, a la tasa REAL de SAINT, 1200): SAINT la trae con IVA y la base la
-- quita con `base / total`. Un documento con IVA (20), uno sin IVA (21: dividir entre 1,16 daría
-- 43,10 y no 50) y un par factura/devolución que netea a cero en el mismo grupo (22 y 23: el
-- detalle trae base, total y divisa en 0, y no puede dividir entre cero).
insert into public.fx_documentos (numdoc, fechae, tipofac, origen, tipo_facturacion, codesta, codusua, base, iva, total, tasa) values
  (20, '2026-11-15 10:00', 'A', 'directa', 'caja', 'C1', 'U2', 120000, 19200, 139200, 1200),
  (21, '2026-11-15 11:00', 'A', 'directa', 'caja', 'C1', 'U2', 60000,  0,     60000,  1200),
  (22, '2026-11-16 10:00', 'A', 'directa', 'caja', 'C1', 'U2', 1000,   160,   1160,   1200),
  (23, '2026-11-16 11:00', 'B', 'directa', 'caja', 'C1', 'U2', -1000,  -160,  -1160,  1200);

-- Renglones (el 987654321 es el centinela del costo: no debe salir en ninguna parte).
insert into public.fx_renglones (numdoc, coditem, descrip, cantidad, venta_neta, costo) values
  (1,  'FXT-P1', 'Producto uno',    2, 100, 987654321),
  (2,  'FXT-P2', 'Producto dos',    1, 200, 987654321),
  (3,  'FXT-P2', 'Producto dos',    1, 50,  987654321),
  (4,  'FXT-P1', 'Producto uno',    4, 200, 987654321),
  (4,  'FXT-P3', 'Producto tres',   1, 200, 987654321),
  (6,  'FXT-P1', 'Producto uno',   -1, -40, 987654321),
  (7,  'FXT-P4', 'Producto cuatro', 3, 30,  987654321),
  -- Relleno (3/12/2026): `facturado_productos` exige que los renglones del rango CUADREN con la base
  -- de `venta_diaria` (la vista real de producto suma las devoluciones en vez de restarlas y por eso
  -- no se puede mostrar). Los documentos sin renglones propios los llevan en un quinto producto.
  (5,  'FXT-P5', 'Producto cinco',  1, 80,  987654321),
  (8,  'FXT-P5', 'Producto cinco',  1, 20,  987654321),
  (9,  'FXT-P5', 'Producto cinco',  1, 10,  987654321),
  (10, 'FXT-P5', 'Producto cinco',  1, 70,  987654321),
  (15, 'FXT-P5', 'Producto cinco',  1, 5,   987654321);

-- Pedidos. Tres grupos: (O) octubre, fijo, para la lista y los estados; (D)
-- el 3/12, fijo, para por_asesor; (R) relativos a now(), para las alertas.
-- Los de octubre y los de diciembre nunca caen en las ventanas de 30 días de las
-- alertas (la prueba corre después del 5/11/2026) pero los `en_espera` sí
-- cuentan siempre (la alerta de 24 h no tiene tope de antigüedad).
-- A = ...a1, B = ...a2, N = ...a5 (sin fila en agents).
select pg_temp.b(101, 'f7a00000-0000-0000-0000-0000000000a1', '2026-10-05 09:00:00-04', 'creado',
                 p_items => '[{"codprod":"FXT-P1","cantidad":2},{"codprod":"FXT-P1","cantidad":1},{"codprod":"FXT-P2","cantidad":3}]');
select pg_temp.b(102, 'f7a00000-0000-0000-0000-0000000000a1', '2026-10-05 10:00:00-04', 'creado');
select pg_temp.b(103, 'f7a00000-0000-0000-0000-0000000000a2', '2026-10-05 11:00:00-04', 'creado');
select pg_temp.b(104, 'f7a00000-0000-0000-0000-0000000000a1', '2026-10-05 12:00:00-04', 'creado');
select pg_temp.b(105, 'f7a00000-0000-0000-0000-0000000000a1', '2026-10-05 13:00:00-04', 'creado', nombre => '', apellido => '');
select pg_temp.b(106, 'f7a00000-0000-0000-0000-0000000000a2', '2026-10-05 14:00:00-04', 'error', p_error => 'Cédula inválida');
select pg_temp.b(107, 'f7a00000-0000-0000-0000-0000000000a2', '2026-10-05 15:00:00-04', 'pendiente');
select pg_temp.b(108, 'f7a00000-0000-0000-0000-0000000000a1', '2026-10-05 16:00:00-04', 'procesando');
select pg_temp.b(109, 'f7a00000-0000-0000-0000-0000000000a2', '2026-10-05 17:00:00-04', 'creado', p_error => 'viejo');
-- Cinco con el MISMO creado_en (con microsegundos): para el cursor.
select pg_temp.b(n, 'f7a00000-0000-0000-0000-0000000000a1', '2026-10-20 12:00:00.123456-04', 'creado') from generate_series(201, 205) n;

insert into public.fx_esperas (borrador_id, numero_espera, estado_espera, factura_numero, facturada_en, facturada_por, nombre_facturador,
                               factura_monto, productos_con_diferencia) values
  (pg_temp.pid(101), 5001, 'en_espera', null, null, null, null, null, null),
  (pg_temp.pid(102), 5002, 'facturada', 'F-O2', '2026-10-06 10:00', 'U1', 'Ana Asesora SAINT', 80, 2),
  (pg_temp.pid(103), 5003, 'descartada', null, null, null, null, null, null),
  (pg_temp.pid(104), 5004, 'borrada_por_confirmar', null, null, null, null, null, null),
  (pg_temp.pid(109), 5009, 'en_espera', null, null, null, null, null, null);

insert into public.fx_espera_renglones (codsucu, numero_espera, factura_numero, coditem, descripcion, cantidad_pedida, cantidad_facturada) values
  ('01', 5002, 'F-O2',  'FXT-P1', 'Producto uno',    2,    1),
  ('01', 5002, 'F-O2',  'FXT-P2', 'Producto dos',    1,    1),
  ('01', 5002, 'F-O2',  'FXT-P3', 'Producto tres',   null, 1),
  ('01', 5002, 'F-O2',  'FXT-P4', 'Producto cuatro', 2,    null),
  ('01', 5002, 'OTRA',  'FXT-P9', 'No debe salir',   1,    1);

-- (D) creados el 25/11 y facturados el 3/12: F-D2 sale en dos borradores (A antes,
-- B después); F-D3 la creó alguien sin fila en agents; 305 es de las 23:30 de
-- Caracas del 25/11 (03:30 UTC del 26/11).
select pg_temp.b(301, 'f7a00000-0000-0000-0000-0000000000a1', '2026-11-25 10:00:00-04', 'creado');
select pg_temp.b(302, 'f7a00000-0000-0000-0000-0000000000a1', '2026-11-25 10:30:00-04', 'creado');
select pg_temp.b(303, 'f7a00000-0000-0000-0000-0000000000a2', '2026-11-25 10:45:00-04', 'creado');
select pg_temp.b(304, 'f7a00000-0000-0000-0000-0000000000a5', '2026-11-25 11:00:00-04', 'creado');
select pg_temp.b(305, 'f7a00000-0000-0000-0000-0000000000a1', '2026-11-26 03:30:00+00', 'creado');
-- 306 es EXACTAMENTE la medianoche de Caracas que abre el 25/11 (04:00 UTC); 307, diez minutos
-- después de la que abre el 26/11 (04:10 UTC). El filtro de fechas vive dentro de la base de
-- pedidos (sin casts sobre la columna), así que estos bordes tienen que seguir cayendo en su día.
select pg_temp.b(306, 'f7a00000-0000-0000-0000-0000000000a1', '2026-11-25 00:00:00-04', 'creado');
select pg_temp.b(307, 'f7a00000-0000-0000-0000-0000000000a1', '2026-11-26 00:10:00-04', 'creado');
insert into public.fx_esperas (borrador_id, numero_espera, estado_espera, factura_numero, facturada_en, facturada_por,
                               factura_monto, productos_con_diferencia) values
  (pg_temp.pid(301), 6001, 'facturada', 'F-D1', '2026-12-03 11:00', 'U7', 200, 0),
  (pg_temp.pid(302), 6002, 'facturada', 'F-D2', '2026-12-03 12:00', 'U7', 90, 0),
  (pg_temp.pid(303), 6002, 'facturada', 'F-D2', '2026-12-03 12:00', 'U7', 90, 0),
  (pg_temp.pid(304), 6003, 'facturada', 'F-D3', '2026-12-03 13:00', 'U7', 40, 0);

-- ---------------------------------------------------------------------------
-- 7. Permisos: caja, sin fila y seguridad -> 42501 en las siete; anon sin
--    EXECUTE; las auxiliares no se ejecutan por la API.
-- ---------------------------------------------------------------------------
select pg_temp.esperar('7 anon sin EXECUTE ' || f, has_function_privilege('anon', f::regprocedure, 'EXECUTE')::text, '^false$')
  from unnest(array[
    'public.facturado_totales(date,date,time without time zone)', 'public.facturado_online(date,date)',
    'public.facturado_tienda(date,date)', 'public.facturado_productos(date,date,text,integer)',
    'public.facturado_pedidos(date,date,text[],uuid,boolean,integer,timestamp with time zone,uuid)',
    'public.facturado_pedido_productos(uuid)', 'public.facturado_alertas()']) f;
select pg_temp.esperar('7 PUBLIC sin EXECUTE ' || f, has_function_privilege('public', f::regprocedure, 'EXECUTE')::text, '^false$')
  from unnest(array[
    'public.facturado_totales(date,date,time without time zone)', 'public.facturado_online(date,date)',
    'public.facturado_tienda(date,date)', 'public.facturado_productos(date,date,text,integer)',
    'public.facturado_pedidos(date,date,text[],uuid,boolean,integer,timestamp with time zone,uuid)',
    'public.facturado_pedido_productos(uuid)', 'public.facturado_alertas()']) f;
select pg_temp.esperar('7 authenticated con EXECUTE ' || f, has_function_privilege('authenticated', f::regprocedure, 'EXECUTE')::text, '^true$')
  from unnest(array[
    'public.facturado_totales(date,date,time without time zone)', 'public.facturado_online(date,date)',
    'public.facturado_tienda(date,date)', 'public.facturado_productos(date,date,text,integer)',
    'public.facturado_pedidos(date,date,text[],uuid,boolean,integer,timestamp with time zone,uuid)',
    'public.facturado_pedido_productos(uuid)', 'public.facturado_alertas()']) f;
select pg_temp.esperar('7 auxiliar sin EXECUTE para anon/authenticated ' || f,
                       (has_function_privilege('anon', f::regprocedure, 'EXECUTE') or has_function_privilege('authenticated', f::regprocedure, 'EXECUTE'))::text, '^false$')
  from unnest(array[
    'public.facturado_alcance()', 'public.facturado_exigir_vistas(text[])', 'public.facturado_modulo(text,text)',
    'public.facturado_inicio_origen()', 'public.facturado_documentos(date,date)', 'public.facturado_pedidos_base(text,date,date,uuid)',
    'public.facturado_validar_rango(date,date)', 'public.facturado_divisa_sin_iva(numeric,numeric,numeric)']) f;

select pg_temp.como('anon');
select pg_temp.esperar('7 anon llama totales', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 anon llama alertas', pg_temp.llamar(null, $q$select public.facturado_alertas()$q$), '^error 42501');

select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000c1');
select pg_temp.esperar('7 caja totales', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 caja online', pg_temp.llamar(null, $q$select public.facturado_online('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 caja tienda', pg_temp.llamar(null, $q$select public.facturado_tienda('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 caja productos', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 caja pedidos', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-11-01')$q$), '^error 42501');
select pg_temp.esperar('7 caja pedido_productos', pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000101')$q$), '^error 42501');
select pg_temp.esperar('7 caja alertas', pg_temp.llamar(null, $q$select public.facturado_alertas()$q$), '^error 42501');

select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a5');
select pg_temp.esperar('7 sin fila totales', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 sin fila online', pg_temp.llamar(null, $q$select public.facturado_online('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 sin fila tienda', pg_temp.llamar(null, $q$select public.facturado_tienda('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 sin fila productos', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('7 sin fila pedidos', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-11-01')$q$), '^error 42501');
select pg_temp.esperar('7 sin fila pedido_productos', pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000101')$q$), '^error 42501');
select pg_temp.esperar('7 sin fila alertas', pg_temp.llamar(null, $q$select public.facturado_alertas()$q$), '^error 42501');

select pg_temp.como(null);
do $$
begin
  if exists (select 1 from public.agents where id = 'f7a00000-0000-0000-0000-0000000000a6') then
    perform pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a6');
    perform pg_temp.esperar('7 seguridad totales', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');
    perform pg_temp.esperar('7 seguridad online', pg_temp.llamar(null, $q$select public.facturado_online('2026-12-03', '2026-12-04')$q$), '^error 42501');
    perform pg_temp.esperar('7 seguridad tienda', pg_temp.llamar(null, $q$select public.facturado_tienda('2026-12-03', '2026-12-04')$q$), '^error 42501');
    perform pg_temp.esperar('7 seguridad productos', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error 42501');
    perform pg_temp.esperar('7 seguridad pedidos', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-11-01')$q$), '^error 42501');
    perform pg_temp.esperar('7 seguridad pedido_productos', pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000101')$q$), '^error 42501');
    perform pg_temp.esperar('7 seguridad alertas', pg_temp.llamar(null, $q$select public.facturado_alertas()$q$), '^error 42501');
    perform pg_temp.como(null);
  else
    raise notice 'ventas_saint_facturado.sql: agents_role_check no admite el rol seguridad en esta base; su caso se omite.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Select directo a cada vista y tabla base como authenticated: error de
--    permiso, no 0 filas.
-- ---------------------------------------------------------------------------
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('8 select directo a ' || t, pg_temp.probar('select 1 from public.' || t || ' limit 1'), '^error 42501')
  from unnest(array['ventas_por_documento', 'venta_diaria_detalle', 'venta_diaria', 'ventas_por_producto', 'pedidos_crm_estado',
                    'esperas_crm_productos', 'fx_documentos', 'fx_renglones', 'fx_esperas']) t;
select pg_temp.como('anon');
select pg_temp.esperar('8 anon: select directo a ventas_por_documento', pg_temp.probar('select 1 from public.ventas_por_documento limit 1'), '^error 42501');
select pg_temp.como(null);

-- ---------------------------------------------------------------------------
-- 2. facturado_modulo: la ÚNICA definición de los tres módulos.
-- ---------------------------------------------------------------------------
select pg_temp.esperar('2 crm + caja -> online', public.facturado_modulo('crm', 'caja'), '^online$');
select pg_temp.esperar('2 directa + asesor -> online', public.facturado_modulo('directa', 'asesor'), '^online$');
select pg_temp.esperar('2 directa + caja -> tienda', public.facturado_modulo('directa', 'caja'), '^tienda$');
select pg_temp.esperar('2 directa + otro -> por_clasificar', public.facturado_modulo('directa', 'otro'), '^por_clasificar$');
select pg_temp.esperar('2 directa + sin_clasificar -> por_clasificar', public.facturado_modulo('directa', 'sin_clasificar'), '^por_clasificar$');
select pg_temp.esperar('2 nulos -> por_clasificar (nunca null)', coalesce(public.facturado_modulo(null, null), 'NULO'), '^por_clasificar$');
select pg_temp.esperar('2 crm + nulo -> online', coalesce(public.facturado_modulo('crm', null), 'NULO'), '^online$');
select pg_temp.esperar('2 nulo + asesor -> online', coalesce(public.facturado_modulo(null, 'asesor'), 'NULO'), '^online$');
select pg_temp.esperar('2 directa + nulo -> por_clasificar', coalesce(public.facturado_modulo('directa', null), 'NULO'), '^por_clasificar$');
select pg_temp.esperar('2 nulo + caja -> por_clasificar', coalesce(public.facturado_modulo(null, 'caja'), 'NULO'), '^por_clasificar$');
select pg_temp.esperar('17 facturado_inicio_origen', public.facturado_inicio_origen()::text, '^2026-12-03$');

-- ---------------------------------------------------------------------------
-- facturado_totales como supervisor.
-- ---------------------------------------------------------------------------
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('totales D3', pg_temp.llamar('t_d3', $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^ok$');
select pg_temp.esperar('totales D2', pg_temp.llamar('t_d2', $q$select public.facturado_totales('2026-12-02', '2026-12-03')$q$), '^ok$');
select pg_temp.esperar('totales D4', pg_temp.llamar('t_d4', $q$select public.facturado_totales('2026-12-04', '2026-12-05')$q$), '^ok$');

-- 2. Los tres módulos del 3/12.
select pg_temp.q('2 online base', 't_d3', '$.modulos.online.base', '350');
select pg_temp.q('2 online iva', 't_d3', '$.modulos.online.iva', '56');
select pg_temp.q('2 online total', 't_d3', '$.modulos.online.total', '406');
select pg_temp.q('2 online divisa (SIN IVA: 350 / 12)', 't_d3', '$.modulos.online.divisa', '29.17');
select pg_temp.q('2 online facturas', 't_d3', '$.modulos.online.facturas', '3');
select pg_temp.q('2 online devoluciones', 't_d3', '$.modulos.online.devoluciones', '0');
select pg_temp.q('2 online ticket_base', 't_d3', '$.modulos.online.ticket_base', '116.67');
select pg_temp.q('2 online ticket_divisa', 't_d3', '$.modulos.online.ticket_divisa', '9.72');
select pg_temp.q('2 tienda base', 't_d3', '$.modulos.tienda.base', '515');
select pg_temp.q('2 tienda iva', 't_d3', '$.modulos.tienda.iva', '81.6');
select pg_temp.q('2 tienda total', 't_d3', '$.modulos.tienda.total', '596.6');
select pg_temp.q('2 tienda divisa (515 / 12)', 't_d3', '$.modulos.tienda.divisa', '42.92');
select pg_temp.q('2 tienda facturas (A)', 't_d3', '$.modulos.tienda.facturas', '4');
select pg_temp.q('2 tienda devoluciones (B)', 't_d3', '$.modulos.tienda.devoluciones', '1');
select pg_temp.q('2 tienda ticket_base', 't_d3', '$.modulos.tienda.ticket_base', '128.75');
select pg_temp.q('2 tienda ticket_divisa', 't_d3', '$.modulos.tienda.ticket_divisa', '10.73');
select pg_temp.q('1 por_clasificar base (otro, sin_clasificar, nulos)', 't_d3', '$.modulos.por_clasificar.base', '60');
select pg_temp.q('1 por_clasificar iva', 't_d3', '$.modulos.por_clasificar.iva', '9.6');
select pg_temp.q('1 por_clasificar total', 't_d3', '$.modulos.por_clasificar.total', '69.6');
select pg_temp.q('1 por_clasificar divisa (un null no la anula: 40 / 12)', 't_d3', '$.modulos.por_clasificar.divisa', '3.33');
select pg_temp.q('1 por_clasificar facturas', 't_d3', '$.modulos.por_clasificar.facturas', '3');
select pg_temp.q('1 por_clasificar ticket_base', 't_d3', '$.modulos.por_clasificar.ticket_base', '20');
select pg_temp.q('total base', 't_d3', '$.total.base', '925');
select pg_temp.q('total iva', 't_d3', '$.total.iva', '147.2');
select pg_temp.q('total total', 't_d3', '$.total.total', '1072.2');
select pg_temp.q('total divisa (905 / 12: el documento sin divisa no suma)', 't_d3', '$.total.divisa', '75.42');
select pg_temp.q('total facturas', 't_d3', '$.total.facturas', '10');
select pg_temp.q('total devoluciones', 't_d3', '$.total.devoluciones', '1');
select pg_temp.q('total ticket_base', 't_d3', '$.total.ticket_base', '92.5');
select pg_temp.q('grano de un día', 't_d3', '$.grano', '"hora"');
select pg_temp.q('origen comparable el 3/12', 't_d3', '$.origen_comparable', 'true');

-- 1. online + tienda + por_clasificar = venta_diaria por día, en todo.
select pg_temp.como(null);
select pg_temp.cmp('1 ' || d || ' base', (select (j #>> '{total,base}')::numeric from _r where clave = 't_' || d),
                   (select sum(venta_base) from public.venta_diaria where dia = case d when 'd2' then date '2026-12-02' when 'd3' then date '2026-12-03' else date '2026-12-04' end))
  from unnest(array['d2', 'd3', 'd4']) d;
select pg_temp.cmp('1 ' || d || ' iva', (select (j #>> '{total,iva}')::numeric from _r where clave = 't_' || d),
                   (select sum(iva) from public.venta_diaria where dia = case d when 'd2' then date '2026-12-02' when 'd3' then date '2026-12-03' else date '2026-12-04' end))
  from unnest(array['d2', 'd3', 'd4']) d;
select pg_temp.cmp('1 ' || d || ' total', (select (j #>> '{total,total}')::numeric from _r where clave = 't_' || d),
                   (select sum(venta_total) from public.venta_diaria where dia = case d when 'd2' then date '2026-12-02' when 'd3' then date '2026-12-03' else date '2026-12-04' end))
  from unnest(array['d2', 'd3', 'd4']) d;
-- La divisa de `venta_diaria` trae IVA (SAINT la entrega así): la función la trae SIN IVA, que en la
-- fixture es `base / 12` de los documentos que tienen divisa (el 8 no la trae y no suma).
select pg_temp.cmp('1 ' || d || ' divisa sin IVA', (select (j #>> '{total,divisa}')::numeric from _r where clave = 't_' || d),
                   (select round(sum(x.base) / 12, 2) from public.fx_documentos x where not x.sin_divisa
                      and x.fechae::date = case d when 'd2' then date '2026-12-02' when 'd3' then date '2026-12-03' else date '2026-12-04' end))
  from unnest(array['d2', 'd3', 'd4']) d;
select pg_temp.cmp('1 ' || d || ' facturas', (select (j #>> '{total,facturas}')::numeric from _r where clave = 't_' || d),
                   (select sum(facturas) from public.venta_diaria where dia = case d when 'd2' then date '2026-12-02' when 'd3' then date '2026-12-03' else date '2026-12-04' end))
  from unnest(array['d2', 'd3', 'd4']) d;
select pg_temp.cmp('1 ' || d || ' módulos suman el total', (select (j #>> '{modulos,online,base}')::numeric + (j #>> '{modulos,tienda,base}')::numeric + (j #>> '{modulos,por_clasificar,base}')::numeric from _r where clave = 't_' || d),
                   (select (j #>> '{total,base}')::numeric from _r where clave = 't_' || d))
  from unnest(array['d2', 'd3', 'd4']) d;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.q('1 D2 online', 't_d2', '$.modulos.online.base', '100');
select pg_temp.q('1 D2 tienda', 't_d2', '$.modulos.tienda.base', '500');
select pg_temp.q('1 D4 online', 't_d4', '$.modulos.online.base', '300');
select pg_temp.q('1 D4 tienda', 't_d4', '$.modulos.tienda.base', '150');
select pg_temp.q('D2 no es comparable por origen... el día entero sí se calcula', 't_d2', '$.origen_comparable', 'false');

-- 3. cuadre
select pg_temp.q('3 cuadre diaria', 't_d3', '$.cuadre.diaria', '925');
select pg_temp.q('3 cuadre detalle', 't_d3', '$.cuadre.detalle', '925');
select pg_temp.q('3 cuadre diferencia 0', 't_d3', '$.cuadre.diferencia', '0');
select pg_temp.como(null);
insert into public.fx_ajuste_diaria values ('2026-12-03', 'tienda', 1);
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('3 con un Bs de más', pg_temp.llamar('t_d3_aj', $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^ok$');
select pg_temp.q('3 cuadre diaria con ajuste', 't_d3_aj', '$.cuadre.diaria', '926');
select pg_temp.q('3 cuadre detalle con ajuste', 't_d3_aj', '$.cuadre.detalle', '925');
select pg_temp.q('3 cuadre diferencia = 1', 't_d3_aj', '$.cuadre.diferencia', '1');
select pg_temp.como(null);
delete from public.fx_ajuste_diaria;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
-- sin filas en venta_diaria
select pg_temp.esperar('cuadre sin filas', pg_temp.llamar('t_vacio', $q$select public.facturado_totales('2026-12-20', '2026-12-21')$q$), '^ok$');
-- C4 (3/12/2026): sin filas en la vista diaria NI en el detalle no hay nada que cuadrar:
-- diaria 0 y diferencia 0 (antes salían null y la pantalla decía «sin datos de cuadre»).
select pg_temp.q('C4 cuadre sin filas: diaria 0', 't_vacio', '$.cuadre.diaria', '0');
select pg_temp.q('C4 cuadre sin filas: diferencia 0', 't_vacio', '$.cuadre.diferencia', '0');
select pg_temp.q('cuadre sin filas: detalle 0', 't_vacio', '$.cuadre.detalle', '0');
-- C4: el detalle tiene filas y la vista diaria no (el 4/12 oculto): diaria 0 y la diferencia REAL.
select pg_temp.como(null);
insert into public.fx_oculta_diaria values ('2026-12-04');
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('C4 detalle sin diaria', pg_temp.llamar('t_sin_diaria', $q$select public.facturado_totales('2026-12-04', '2026-12-05')$q$), '^ok$');
select pg_temp.q('C4 detalle sin diaria: diaria 0, no null', 't_sin_diaria', '$.cuadre.diaria', '0');
select pg_temp.q('C4 detalle sin diaria: detalle 450', 't_sin_diaria', '$.cuadre.detalle', '450');
select pg_temp.q('C4 detalle sin diaria: la diferencia real (-450)', 't_sin_diaria', '$.cuadre.diferencia', '-450');
select pg_temp.como(null);
delete from public.fx_oculta_diaria;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.q('módulo sin filas: base 0', 't_vacio', '$.modulos.online.base', '0');
select pg_temp.q('módulo sin filas: divisa 0', 't_vacio', '$.modulos.online.divisa', '0');
select pg_temp.q('módulo sin filas: facturas 0', 't_vacio', '$.modulos.online.facturas', '0');
select pg_temp.q('módulo sin filas: ticket_base null', 't_vacio', '$.modulos.online.ticket_base', 'null');
select pg_temp.q('módulo sin filas: ticket_divisa null', 't_vacio', '$.modulos.online.ticket_divisa', 'null');
select pg_temp.q('sin filas: por_clasificar_detalle vacío', 't_vacio', '$.por_clasificar_detalle.size()', '0');
select pg_temp.q('sin documentos recientes, serie por hora completa', 't_vacio', '$.serie.size()', '24');
select pg_temp.q('serie vacía: divisa 0 sin filas', 't_vacio', '$.serie[0].divisa.online', '0');

-- 9 / 10. Serie por hora del 3/12.
select pg_temp.q('9 serie: 24 tramos', 't_d3', '$.serie.size()', '24');
select pg_temp.q('9 serie: primer tramo 00', 't_d3', '$.serie[0].clave', '"00"');
select pg_temp.q('9 serie: último tramo 23', 't_d3', '$.serie[23].clave', '"23"');
select pg_temp.q('9 las 23:30 caen en la hora 23 (tienda)', 't_d3', '$.serie[*] ? (@.clave == "23").tienda', '80');
select pg_temp.q('10 hora 08 online', 't_d3', '$.serie[*] ? (@.clave == "08").online', '100');
select pg_temp.q('10 hora 10 online', 't_d3', '$.serie[*] ? (@.clave == "10").online', '50');
select pg_temp.q('10 hora 10 tienda', 't_d3', '$.serie[*] ? (@.clave == "10").tienda', '400');
select pg_temp.q('10 hora 11 tienda (devolución)', 't_d3', '$.serie[*] ? (@.clave == "11").tienda', '-40');
select pg_temp.q('10 hora 12 por_clasificar', 't_d3', '$.serie[*] ? (@.clave == "12").por_clasificar', '30');
select pg_temp.q('10 hora 14 por_clasificar', 't_d3', '$.serie[*] ? (@.clave == "14").por_clasificar', '20');
select pg_temp.q('10 hora 14 divisa por_clasificar: filas sin valor -> null', 't_d3', '$.serie[*] ? (@.clave == "14").divisa.por_clasificar', 'null');
select pg_temp.q('10 hora 14 tienda (justo 14:00)', 't_d3', '$.serie[*] ? (@.clave == "14").tienda', '5');
select pg_temp.q('10 hora 12 divisa por_clasificar (30 / 12)', 't_d3', '$.serie[*] ? (@.clave == "12").divisa.por_clasificar', '2.5');
select pg_temp.q('10 hora 09 divisa tienda: sin filas -> 0', 't_d3', '$.serie[*] ? (@.clave == "09").divisa.tienda', '0');
select pg_temp.q('10 hora 08 divisa online (100 / 12)', 't_d3', '$.serie[*] ? (@.clave == "08").divisa.online', '8.33');
select pg_temp.q('10 hora 03 sin filas: online 0', 't_d3', '$.serie[*] ? (@.clave == "03").online', '0');
select pg_temp.como(null);
select pg_temp.cmp('10 suma por hora online = total del día', (select sum((e ->> 'online')::numeric) from _r, jsonb_array_elements(j -> 'serie') e where clave = 't_d3'), 350);
select pg_temp.cmp('10 suma por hora tienda = total del día', (select sum((e ->> 'tienda')::numeric) from _r, jsonb_array_elements(j -> 'serie') e where clave = 't_d3'), 515);
select pg_temp.cmp('10 suma por hora por_clasificar = total del día', (select sum((e ->> 'por_clasificar')::numeric) from _r, jsonb_array_elements(j -> 'serie') e where clave = 't_d3'), 60);
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');

-- 10. Corte a las 14:00:00: excluye lo posterior y lo que cae JUSTO a las 14:00.
select pg_temp.esperar('10 corte', pg_temp.llamar('t_corte', $q$select public.facturado_totales('2026-12-03', '2026-12-04', '14:00:00')$q$), '^ok$');
select pg_temp.q('10 corte online', 't_corte', '$.modulos.online.base', '350');
select pg_temp.q('10 corte tienda (sin las 14:00, 15:30 ni 23:30)', 't_corte', '$.modulos.tienda.base', '360');
select pg_temp.q('10 corte tienda facturas', 't_corte', '$.modulos.tienda.facturas', '1');
select pg_temp.q('10 corte tienda devoluciones', 't_corte', '$.modulos.tienda.devoluciones', '1');
select pg_temp.q('10 corte tienda divisa (360 / 12, una sola vez)', 't_corte', '$.modulos.tienda.divisa', '30');
select pg_temp.q('10 corte por_clasificar (sin las 14:30)', 't_corte', '$.modulos.por_clasificar.base', '40');
select pg_temp.q('10 corte por_clasificar facturas', 't_corte', '$.modulos.por_clasificar.facturas', '2');
select pg_temp.q('10 corte total', 't_corte', '$.total.base', '750');
select pg_temp.q('10 corte total facturas', 't_corte', '$.total.facturas', '6');
-- Con corte el último día sale de `facturado_documentos`: el IVA y el total (NETOS, con la devolución) de
-- cada documento tienen que ser los suyos, no la base (3/12/2026: `monto_neto`, `iva_neto`, `total_neto`).
select pg_temp.q('10 corte tienda iva (64 - 6,4)', 't_corte', '$.modulos.tienda.iva', '57.6');
select pg_temp.q('10 corte tienda total (464 - 46,4)', 't_corte', '$.modulos.tienda.total', '417.6');
select pg_temp.q('10 corte total iva', 't_corte', '$.total.iva', '120');
select pg_temp.q('10 corte total total', 't_corte', '$.total.total', '870');
select pg_temp.q('10 corte: el cuadre no se calcula (diaria)', 't_corte', '$.cuadre.diaria', 'null');
select pg_temp.q('10 corte: el cuadre no se calcula (detalle)', 't_corte', '$.cuadre.detalle', 'null');
select pg_temp.q('10 corte: el cuadre no se calcula (diferencia)', 't_corte', '$.cuadre.diferencia', 'null');
-- C1 (3/12/2026): el corte corta SOLO el último día del rango (p_hasta - 1); los anteriores
-- entran completos. Rango 2/12-4/12 (tres días), corte 09:45: el 2/12 y el 3/12 enteros, el 4/12
-- hasta las 09:45 (solo el d11 de las 09:00; el d12 de las 10:00 queda fuera).
select pg_temp.esperar('C1 corte con tres días', pg_temp.llamar('t_corte_dias', $q$select public.facturado_totales('2026-12-02', '2026-12-05', '09:45:00')$q$), '^ok$');
select pg_temp.q('C1 tres días: online (100 + 350 + 300)', 't_corte_dias', '$.modulos.online.base', '750');
select pg_temp.q('C1 tres días: tienda (500 + 515, el 4/12 cortado)', 't_corte_dias', '$.modulos.tienda.base', '1015');
select pg_temp.q('C1 tres días: por_clasificar (solo el 3/12 entero)', 't_corte_dias', '$.modulos.por_clasificar.base', '60');
select pg_temp.q('C1 tres días: total', 't_corte_dias', '$.total.base', '1825');
select pg_temp.q('C1 tres días: grano día', 't_corte_dias', '$.grano', '"dia"');
select pg_temp.q('C1 tres días: el 2/12 entero en la serie', 't_corte_dias', '$.serie[*] ? (@.clave == "2026-12-02").tienda', '500');
select pg_temp.q('C1 tres días: el 3/12 entero en la serie', 't_corte_dias', '$.serie[*] ? (@.clave == "2026-12-03").online', '350');
select pg_temp.q('C1 tres días: el 4/12 cortado en la serie (online)', 't_corte_dias', '$.serie[*] ? (@.clave == "2026-12-04").online', '300');
select pg_temp.q('C1 tres días: el 4/12 cortado en la serie (sin el d12 de las 10:00)', 't_corte_dias', '$.serie[*] ? (@.clave == "2026-12-04").tienda', '0');
select pg_temp.q('C1 tres días: el cuadre no se calcula', 't_corte_dias', '$.cuadre.diaria', 'null');
-- C1: corte 00:00:00 excluye el último día entero y deja los anteriores completos.
select pg_temp.esperar('C1 corte a las 00:00', pg_temp.llamar('t_corte_0', $q$select public.facturado_totales('2026-12-02', '2026-12-05', '00:00:00')$q$), '^ok$');
select pg_temp.q('C1 corte 00:00: online (100 + 350)', 't_corte_0', '$.modulos.online.base', '450');
select pg_temp.q('C1 corte 00:00: tienda (500 + 515)', 't_corte_0', '$.modulos.tienda.base', '1015');
select pg_temp.q('C1 corte 00:00: el 4/12 vacío en la serie', 't_corte_0', '$.serie[*] ? (@.clave == "2026-12-04").online', '0');
select pg_temp.q('C1 corte 00:00: el 3/12 entero en la serie', 't_corte_0', '$.serie[*] ? (@.clave == "2026-12-03").tienda', '515');
-- Un solo día con corte 00:00: grano hora, todo en cero.
select pg_temp.esperar('C1 un día con corte 00:00', pg_temp.llamar('t_corte_dia0', $q$select public.facturado_totales('2026-12-03', '2026-12-04', '00:00:00')$q$), '^ok$');
select pg_temp.q('C1 un día con corte 00:00: total 0', 't_corte_dia0', '$.total.base', '0');
select pg_temp.q('C1 un día con corte 00:00: grano hora', 't_corte_dia0', '$.grano', '"hora"');
select pg_temp.q('C1 un día con corte 00:00: 24 tramos', 't_corte_dia0', '$.serie.size()', '24');

-- Serie por día y por mes.
select pg_temp.esperar('serie por día', pg_temp.llamar('t_dias', $q$select public.facturado_totales('2026-12-02', '2026-12-06')$q$), '^ok$');
select pg_temp.q('día: grano', 't_dias', '$.grano', '"dia"');
select pg_temp.q('día: 4 tramos (todos los días)', 't_dias', '$.serie.size()', '4');
select pg_temp.q('día: D2 tienda', 't_dias', '$.serie[*] ? (@.clave == "2026-12-02").tienda', '500');
select pg_temp.q('día: D3 online', 't_dias', '$.serie[*] ? (@.clave == "2026-12-03").online', '350');
select pg_temp.q('día: D5 sin filas, en 0', 't_dias', '$.serie[*] ? (@.clave == "2026-12-05").online', '0');
select pg_temp.q('día: D5 sin filas, divisa 0', 't_dias', '$.serie[*] ? (@.clave == "2026-12-05").divisa.tienda', '0');
select pg_temp.q('día: D3 divisa por_clasificar', 't_dias', '$.serie[*] ? (@.clave == "2026-12-03").divisa.por_clasificar', '3.33');
select pg_temp.q('día: origen no comparable (empieza el 2/12)', 't_dias', '$.origen_comparable', 'false');
select pg_temp.esperar('serie 30 días', pg_temp.llamar('t_30', $q$select public.facturado_totales('2026-12-01', '2026-12-31')$q$), '^ok$');
select pg_temp.q('30 días: 30 tramos', 't_30', '$.serie.size()', '30');
select pg_temp.esperar('serie 92 días: sigue por día', pg_temp.llamar('t_92', $q$select public.facturado_totales('2026-12-01', '2027-03-03')$q$), '^ok$');
select pg_temp.q('92 días: grano día', 't_92', '$.grano', '"dia"');
select pg_temp.q('92 días: 92 tramos', 't_92', '$.serie.size()', '92');
select pg_temp.esperar('serie 93 días: por mes', pg_temp.llamar('t_93', $q$select public.facturado_totales('2026-12-01', '2027-03-04')$q$), '^ok$');
select pg_temp.q('93 días: grano mes', 't_93', '$.grano', '"mes"');
select pg_temp.esperar('serie por mes', pg_temp.llamar('t_mes', $q$select public.facturado_totales('2026-10-01', '2027-01-15')$q$), '^ok$');
select pg_temp.q('mes: grano', 't_mes', '$.grano', '"mes"');
select pg_temp.q('mes: 4 tramos (oct, nov, dic, ene)', 't_mes', '$.serie.size()', '4');
select pg_temp.q('mes: primera clave', 't_mes', '$.serie[0].clave', '"2026-10"');
select pg_temp.q('mes: octubre sin filas', 't_mes', '$.serie[0].online', '0');
select pg_temp.q('mes: diciembre online', 't_mes', '$.serie[*] ? (@.clave == "2026-12").online', '750');
select pg_temp.q('mes: diciembre tienda', 't_mes', '$.serie[*] ? (@.clave == "2026-12").tienda', '1165');
select pg_temp.q('mes: enero sin filas', 't_mes', '$.serie[*] ? (@.clave == "2027-01").tienda', '0');

-- por_clasificar_detalle del 3/12
select pg_temp.q('pcd: 3 grupos', 't_d3', '$.por_clasificar_detalle.size()', '3');
select pg_temp.q('pcd: el mayor primero (estación)', 't_d3', '$.por_clasificar_detalle[0].estacion', '"C3"');
select pg_temp.q('pcd: usuario sin nombre cae al código', 't_d3', '$.por_clasificar_detalle[0].usuario', '"U9"');
select pg_temp.q('pcd: base', 't_d3', '$.por_clasificar_detalle[0].base', '30');
select pg_temp.q('pcd: facturas', 't_d3', '$.por_clasificar_detalle[0].facturas', '1');
select pg_temp.q('pcd: sin estación ni usuario', 't_d3', '$.por_clasificar_detalle[1].estacion', 'null');
select pg_temp.q('pcd: sin estación ni usuario (usuario)', 't_d3', '$.por_clasificar_detalle[1].usuario', 'null');
select pg_temp.q('pcd: base del sin estación', 't_d3', '$.por_clasificar_detalle[1].base', '20');
select pg_temp.q('pcd: usuario con nombre SAINT', 't_d3', '$.por_clasificar_detalle[2].usuario', '"Pedro Cajero"');

-- 18. Divisa SIN IVA (3/12/2026). SAINT trae `divisa_neto` = total / 1200 (CON IVA) y hay documentos
--     sin IVA: la base la quita con `divisa * base / total`, nunca dividiendo entre 1,16.
select pg_temp.como(null);
select pg_temp.cmp('18 divisa con IVA: 116 sobre 139200 -> 100', public.facturado_divisa_sin_iva(116, 120000, 139200), 100);
select pg_temp.cmp('18 divisa sin IVA: queda igual (no 43,10)', public.facturado_divisa_sin_iva(50, 60000, 60000), 50);
select pg_temp.cmp('18 devolución (todo negativo): signo conservado', public.facturado_divisa_sin_iva(-116, -120000, -139200), -100);
select pg_temp.cmp('18 total 0: devuelve la divisa, no divide entre cero', public.facturado_divisa_sin_iva(1.5, 0, 0), 1.5);
select pg_temp.cmp('18 total nulo: devuelve la divisa', public.facturado_divisa_sin_iva(1.5, 10, null), 1.5);
select pg_temp.cmp('18 divisa 0 con total 0', public.facturado_divisa_sin_iva(0, 0, 0), 0);
select pg_temp.esperar('18 divisa nula -> null (nunca 0)', coalesce(public.facturado_divisa_sin_iva(null, 100, 116)::text, 'NULO'), '^NULO$');
select pg_temp.esperar('18 la auxiliar es invoker, immutable y sin set (se integra a la consulta)',
  (select (not prosecdef)::text || '/' || provolatile::text || '/' || coalesce(array_length(proconfig, 1), 0)::text
     from pg_proc where oid = 'public.facturado_divisa_sin_iva(numeric,numeric,numeric)'::regprocedure), '^true/i/0$');
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
-- 15/11: un documento con IVA (100) y uno sin IVA (50) de la misma caja y usuario. El detalle trae
-- ambos en UNA fila (divisa 166 con IVA, base 180000, total 199200): la fila da 150 = 180000 / 1200.
select pg_temp.esperar('18 totales 15/11', pg_temp.llamar('t_n15', $q$select public.facturado_totales('2026-11-15', '2026-11-16')$q$), '^ok$');
select pg_temp.q('18 tienda divisa 150 (100 + 50), no 166', 't_n15', '$.modulos.tienda.divisa', '150');
select pg_temp.q('18 tienda base', 't_n15', '$.modulos.tienda.base', '180000');
select pg_temp.q('18 total divisa', 't_n15', '$.total.divisa', '150');
select pg_temp.q('18 ticket_divisa (150 / 2)', 't_n15', '$.modulos.tienda.ticket_divisa', '75');
select pg_temp.q('18 serie por hora: las 10 (documento con IVA)', 't_n15', '$.serie[*] ? (@.clave == "10").divisa.tienda', '100');
select pg_temp.q('18 serie por hora: las 11 (documento sin IVA)', 't_n15', '$.serie[*] ? (@.clave == "11").divisa.tienda', '50');
-- Con corte el último día sale de los documentos: la función se aplica UNA vez, no dos.
select pg_temp.esperar('18 corte 12:00', pg_temp.llamar('t_n15c', $q$select public.facturado_totales('2026-11-15', '2026-11-16', '12:00:00')$q$), '^ok$');
select pg_temp.q('18 con corte: 150, una sola vez', 't_n15c', '$.modulos.tienda.divisa', '150');
select pg_temp.esperar('18 corte 10:30', pg_temp.llamar('t_n15d', $q$select public.facturado_totales('2026-11-15', '2026-11-16', '10:30:00')$q$), '^ok$');
select pg_temp.q('18 con corte 10:30: solo el documento de las 10', 't_n15d', '$.modulos.tienda.divisa', '100');
select pg_temp.esperar('18 tienda 15/11', pg_temp.llamar('ti_n15', $q$select public.facturado_tienda('2026-11-15', '2026-11-16')$q$), '^ok$');
select pg_temp.q('18 por_caja divisa', 'ti_n15', '$.por_caja[0].divisa', '150');
select pg_temp.q('18 por_cajero divisa', 'ti_n15', '$.por_cajero[0].divisa', '150');
-- 16/11: una factura y su devolución netean a cero en el mismo grupo: base, total y divisa 0 en la
-- fila del detalle (total 0 -> la función no divide) y nada de 20 decimales ni de errores.
select pg_temp.esperar('18 totales 16/11 (grupo en cero)', pg_temp.llamar('t_n16', $q$select public.facturado_totales('2026-11-16', '2026-11-17')$q$), '^ok$');
select pg_temp.q('18 grupo en cero: base 0', 't_n16', '$.modulos.tienda.base', '0');
select pg_temp.q('18 grupo en cero: divisa 0', 't_n16', '$.modulos.tienda.divisa', '0');
select pg_temp.q('18 grupo en cero: una factura', 't_n16', '$.modulos.tienda.facturas', '1');
select pg_temp.q('18 grupo en cero: una devolución', 't_n16', '$.modulos.tienda.devoluciones', '1');
select pg_temp.esperar('18 tienda 16/11 (grupo en cero)', pg_temp.llamar('ti_n16', $q$select public.facturado_tienda('2026-11-16', '2026-11-17')$q$), '^ok$');
select pg_temp.q('18 tienda grupo en cero: divisa 0', 'ti_n16', '$.por_caja[0].divisa', '0');
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');

-- 17. Rangos y origen.
select pg_temp.esperar('17 desde nulo', pg_temp.llamar(null, $q$select public.facturado_totales(null, '2026-12-04')$q$), '^error 22023');
select pg_temp.esperar('17 hasta nulo', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', null)$q$), '^error 22023');
select pg_temp.esperar('17 invertido', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-04', '2026-12-03')$q$), '^error 22023');
select pg_temp.esperar('17 vacío', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-03')$q$), '^error 22023');
select pg_temp.esperar('17 400 días pasa', pg_temp.llamar(null, $q$select public.facturado_totales('2026-01-01', '2027-02-05')$q$), '^ok$');
select pg_temp.esperar('17 401 días no', pg_temp.llamar(null, $q$select public.facturado_totales('2026-01-01', '2027-02-06')$q$), '^error 22023');
select pg_temp.esperar('17 online más de 400', pg_temp.llamar(null, $q$select public.facturado_online('2026-01-01', '2027-02-06')$q$), '^error 22023');
select pg_temp.esperar('17 tienda invertido', pg_temp.llamar(null, $q$select public.facturado_tienda('2026-12-04', '2026-12-03')$q$), '^error 22023');
select pg_temp.esperar('17 productos vacío', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-03')$q$), '^error 22023');
select pg_temp.esperar('17 pedidos nulo', pg_temp.llamar(null, $q$select public.facturado_pedidos(null, '2026-12-03')$q$), '^error 22023');
select pg_temp.esperar('17 origen empieza el 2/12', pg_temp.llamar('t_o2', $q$select public.facturado_totales('2026-12-02', '2026-12-04')$q$), '^ok$');
select pg_temp.q('17 origen_comparable falso el 2/12', 't_o2', '$.origen_comparable', 'false');
select pg_temp.esperar('17 origen empieza el 3/12', pg_temp.llamar('t_o3', $q$select public.facturado_totales('2026-12-03', '2026-12-05')$q$), '^ok$');
select pg_temp.q('17 origen_comparable cierto el 3/12', 't_o3', '$.origen_comparable', 'true');
select pg_temp.esperar('17 origen empieza el 4/12', pg_temp.llamar('t_o4', $q$select public.facturado_totales('2026-12-04', '2026-12-05')$q$), '^ok$');
select pg_temp.q('17 origen_comparable cierto el 4/12', 't_o4', '$.origen_comparable', 'true');

-- 4. Un asesor no lee ventas ajenas: 42501 en las cuatro de gerencia.
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a1');
select pg_temp.esperar('4 A totales', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('4 A online', pg_temp.llamar(null, $q$select public.facturado_online('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('4 A tienda', pg_temp.llamar(null, $q$select public.facturado_tienda('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('4 A productos', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error 42501');

-- ---------------------------------------------------------------------------
-- facturado_online como supervisor.
-- ---------------------------------------------------------------------------
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('online D3', pg_temp.llamar('o_d3', $q$select public.facturado_online('2026-12-03', '2026-12-04')$q$), '^ok$');
select pg_temp.q('crm base', 'o_d3', '$.crm.base', '300');
select pg_temp.q('crm iva', 'o_d3', '$.crm.iva', '48');
select pg_temp.q('crm total', 'o_d3', '$.crm.total', '348');
select pg_temp.q('crm divisa (300 / 12)', 'o_d3', '$.crm.divisa', '25');
select pg_temp.q('directo base', 'o_d3', '$.directo.base', '50');
select pg_temp.q('directo iva', 'o_d3', '$.directo.iva', '8');
select pg_temp.q('directo total', 'o_d3', '$.directo.total', '58');
select pg_temp.q('directo divisa (50 / 12)', 'o_d3', '$.directo.divisa', '4.17');
-- 12. Lo directo nunca entra en por_asesor aunque el nombre coincida (Ana Asesora SAINT).
select pg_temp.q('12 directo_por_usuario: una persona', 'o_d3', '$.directo_por_usuario.size()', '1');
select pg_temp.q('12 directo_por_usuario: id', 'o_d3', '$.directo_por_usuario[0].id', '"U1"');
select pg_temp.q('12 directo_por_usuario: nombre SAINT', 'o_d3', '$.directo_por_usuario[0].nombre', '"Ana Asesora SAINT"');
select pg_temp.q('12 directo_por_usuario: base', 'o_d3', '$.directo_por_usuario[0].base', '50');
select pg_temp.q('12 directo_por_usuario: facturas', 'o_d3', '$.directo_por_usuario[0].facturas', '1');
select pg_temp.q('12 directo_por_usuario: divisa', 'o_d3', '$.directo_por_usuario[0].divisa', '4.17');
-- 11. por_asesor: una factura en dos borradores cuenta UNA vez (la del borrador más reciente).
select pg_temp.q('11 por_asesor: dos asesores (la de N no tiene fila en agents)', 'o_d3', '$.por_asesor.size()', '2');
select pg_temp.q('11 por_asesor: el mayor primero', 'o_d3', '$.por_asesor[0].id', '"f7a00000-0000-0000-0000-0000000000a1"');
select pg_temp.q('11 por_asesor A: nombre visible de agents', 'o_d3', '$.por_asesor[0].nombre', '"Ana Asesora SAINT"');
select pg_temp.q('11 por_asesor A: una factura', 'o_d3', '$.por_asesor[0].facturas', '1');
select pg_temp.q('11 por_asesor A: base sin el directo del mismo nombre', 'o_d3', '$.por_asesor[0].base', '200');
select pg_temp.q('11 por_asesor A: divisa null', 'o_d3', '$.por_asesor[0].divisa', 'null');
select pg_temp.q('11 por_asesor B: la factura de dos borradores es de B', 'o_d3', '$.por_asesor[1].id', '"f7a00000-0000-0000-0000-0000000000a2"');
select pg_temp.q('11 por_asesor B: una factura', 'o_d3', '$.por_asesor[1].facturas', '1');
select pg_temp.q('11 por_asesor B: base', 'o_d3', '$.por_asesor[1].base', '90');
select pg_temp.q('11 crm_sin_asignar: facturas', 'o_d3', '$.crm_sin_asignar.facturas', '0');
select pg_temp.q('11 crm_sin_asignar: base = CRM del detalle - lista', 'o_d3', '$.crm_sin_asignar.base', '10');
select pg_temp.q('11 crm_sin_asignar: divisa null', 'o_d3', '$.crm_sin_asignar.divisa', 'null');
-- Un rango sin facturas CRM: el sin asignar sale tal cual (negativo si hace falta).
select pg_temp.esperar('online D4', pg_temp.llamar('o_d4', $q$select public.facturado_online('2026-12-04', '2026-12-05')$q$), '^ok$');
select pg_temp.q('D4 crm base', 'o_d4', '$.crm.base', '300');
select pg_temp.q('D4 sin asignar: facturas', 'o_d4', '$.crm_sin_asignar.facturas', '1');
select pg_temp.q('D4 sin asignar: base', 'o_d4', '$.crm_sin_asignar.base', '300');
select pg_temp.q('D4 por_asesor vacío', 'o_d4', '$.por_asesor.size()', '0');
select pg_temp.esperar('online sin filas', pg_temp.llamar('o_vacio', $q$select public.facturado_online('2026-12-20', '2026-12-21')$q$), '^ok$');
select pg_temp.q('sin filas: crm en 0', 'o_vacio', '$.crm.base', '0');
select pg_temp.q('sin filas: directo en 0', 'o_vacio', '$.directo.base', '0');
select pg_temp.q('sin filas: sin asignar 0', 'o_vacio', '$.crm_sin_asignar.base', '0');
select pg_temp.q('sin filas: directo_por_usuario vacío', 'o_vacio', '$.directo_por_usuario.size()', '0');

-- ---------------------------------------------------------------------------
-- facturado_tienda
-- ---------------------------------------------------------------------------
select pg_temp.esperar('tienda D3', pg_temp.llamar('ti_d3', $q$select public.facturado_tienda('2026-12-03', '2026-12-04')$q$), '^ok$');
select pg_temp.q('tienda: 2 cajas', 'ti_d3', '$.por_caja.size()', '2');
select pg_temp.q('tienda: caja mayor', 'ti_d3', '$.por_caja[0].id', '"C1"');
select pg_temp.q('tienda: caja nombre', 'ti_d3', '$.por_caja[0].nombre', '"C1"');
select pg_temp.q('tienda: caja facturas (A)', 'ti_d3', '$.por_caja[0].facturas', '2');
select pg_temp.q('tienda: caja base (con la devolución)', 'ti_d3', '$.por_caja[0].base', '430');
select pg_temp.q('tienda: caja divisa (430 / 12)', 'ti_d3', '$.por_caja[0].divisa', '35.83');
select pg_temp.q('tienda: C2 base', 'ti_d3', '$.por_caja[1].base', '85');
select pg_temp.q('tienda: cajeros', 'ti_d3', '$.por_cajero.size()', '2');
select pg_temp.q('tienda: cajero mayor id', 'ti_d3', '$.por_cajero[0].id', '"U2"');
select pg_temp.q('tienda: cajero nombre SAINT', 'ti_d3', '$.por_cajero[0].nombre', '"Caja Uno"');
select pg_temp.q('tienda: cajero base', 'ti_d3', '$.por_cajero[0].base', '430');
select pg_temp.q('tienda: por_hora 24 posiciones', 'ti_d3', '$.por_hora.size()', '24');
select pg_temp.q('tienda: hora 10', 'ti_d3', '$.por_hora[10]', '400');
select pg_temp.q('tienda: hora 11 (devolución)', 'ti_d3', '$.por_hora[11]', '-40');
select pg_temp.q('tienda: hora 14', 'ti_d3', '$.por_hora[14]', '5');
select pg_temp.q('tienda: hora 15', 'ti_d3', '$.por_hora[15]', '70');
select pg_temp.q('9 tienda: las 23:30 caen en la hora 23', 'ti_d3', '$.por_hora[23]', '80');
select pg_temp.q('tienda: hora sin filas es 0', 'ti_d3', '$.por_hora[3]', '0');
select pg_temp.como(null);
select pg_temp.cmp('10 tienda: suma por_hora = módulo', (select sum(h::numeric) from _r, jsonb_array_elements_text(j -> 'por_hora') h where clave = 'ti_d3'), 515);
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
-- Sin nombres: los id/nombre nunca son null en tienda (los docs 8 y 9 no son de tienda: se insertan dos que sí).
select pg_temp.como(null);
insert into public.fx_documentos (numdoc, fechae, tipofac, origen, tipo_facturacion, codesta, codusua, base, iva, total) values
  (90, '2026-11-20 09:00', 'A', 'directa', 'caja', null, null, 7, 0, 7);
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('tienda sin estación ni usuario', pg_temp.llamar('ti_sn', $q$select public.facturado_tienda('2026-11-20', '2026-11-21')$q$), '^ok$');
select pg_temp.q('tienda: Sin estación', 'ti_sn', '$.por_caja[0].id', '"Sin estación"');
select pg_temp.q('tienda: Sin estación (nombre)', 'ti_sn', '$.por_caja[0].nombre', '"Sin estación"');
select pg_temp.q('tienda: Sin usuario', 'ti_sn', '$.por_cajero[0].id', '"Sin usuario"');
select pg_temp.q('tienda: Sin usuario (nombre)', 'ti_sn', '$.por_cajero[0].nombre', '"Sin usuario"');
select pg_temp.como(null);
delete from public.fx_documentos where numdoc = 90;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');

-- ---------------------------------------------------------------------------
-- facturado_productos
-- ---------------------------------------------------------------------------
select pg_temp.esperar('productos sin módulo', pg_temp.llamar('p_todos', $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^ok$');
select pg_temp.q('productos: 5 códigos', 'p_todos', '$.size()', '5');
select pg_temp.q('productos: primero (mayor base)', 'p_todos', '$[0].codigo', '"FXT-P1"');
select pg_temp.q('productos: cantidad neta (con la devolución)', 'p_todos', '$[0].cantidad', '5');
select pg_temp.q('productos: base neta (la devolución resta UNA vez)', 'p_todos', '$[0].base', '260');
select pg_temp.q('productos: descripción', 'p_todos', '$[0].descripcion', '"Producto uno"');
select pg_temp.q('productos: segundo', 'p_todos', '$[1].codigo', '"FXT-P2"');
select pg_temp.q('productos: último', 'p_todos', '$[4].codigo', '"FXT-P4"');
select pg_temp.esperar('productos con límite 0 se acota a 1', pg_temp.llamar('p_lim0', $q$select public.facturado_productos('2026-12-03', '2026-12-04', null, 0)$q$), '^ok$');
select pg_temp.q('productos: límite 0 -> 1', 'p_lim0', '$.size()', '1');
select pg_temp.esperar('productos con límite 2', pg_temp.llamar('p_lim2', $q$select public.facturado_productos('2026-12-03', '2026-12-04', null, 2)$q$), '^ok$');
select pg_temp.q('productos: límite 2', 'p_lim2', '$.size()', '2');
select pg_temp.esperar('productos con límite null (15)', pg_temp.llamar('p_limnull', $q$select public.facturado_productos('2026-12-03', '2026-12-04', null, null)$q$), '^ok$');
select pg_temp.q('productos: límite null da todos (menos de 15)', 'p_limnull', '$.size()', '5');
select pg_temp.esperar('productos sin filas', pg_temp.llamar('p_vacio', $q$select public.facturado_productos('2026-12-20', '2026-12-21')$q$), '^ok$');
select pg_temp.q('productos sin filas: arreglo vacío', 'p_vacio', '$.size()', '0');
select pg_temp.esperar('13 módulo desconocido', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'otro_modulo')$q$), '^error 22023');
-- 13. Con módulo y sin la vista por módulo: SV002 (no SV001: las demás sí existen).
select pg_temp.esperar('13 online sin ventas_por_producto_modulo', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'online')$q$), '^error SV002');
select pg_temp.esperar('13 tienda sin ventas_por_producto_modulo', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'tienda')$q$), '^error SV002');

-- 19. SV003 (3/12/2026): la vista real `ventas_por_producto` SUMA las devoluciones en vez de restarlas
--     (medido por el VPS: 2 x devoluciones de diferencia con `venta_base`; el 1/12, 13.184.052 Bs
--     inflados). Hasta que LiminalReplicant la corrija, `facturado_productos` NO muestra el ranking.
--     Se cura sola: con la vista bien, deja de lanzar. Primero el defecto sin módulo.
select pg_temp.como(null);
update public.fx_renglones set cantidad = 1, venta_neta = 40 where numdoc = 6 and coditem = 'FXT-P1';
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('19 SV003 sin módulo (la devolución sumada)', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error SV003: .*devoluciones');
-- SV002 va ANTES que SV003: sin la vista por módulo, el error es el de siempre aunque el cuadre esté roto.
select pg_temp.esperar('19 SV002 antes que SV003 (online)', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'online')$q$), '^error SV002');
-- Un rango que suma bien (sin renglones ni ventas) sigue funcionando aunque otro día esté roto.
select pg_temp.esperar('19 el rango vacío no se ve afectado', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-20', '2026-12-21')$q$), '^ok$');
-- La vista corregida (la devolución resta UNA vez): vuelve a funcionar.
select pg_temp.como(null);
update public.fx_renglones set cantidad = -1, venta_neta = -40 where numdoc = 6 and coditem = 'FXT-P1';
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('19 vista corregida: funciona', pg_temp.llamar('p_curada', $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^ok$');
select pg_temp.q('19 vista corregida: la devolución resta una vez', 'p_curada', '$[0].base', '260');
-- Tolerancia: max(1, 0,1 % de la base). Con base 925 el margen es 1: medio bolívar de más pasa, uno y medio no.
select pg_temp.como(null);
update public.fx_renglones set venta_neta = 80.5 where numdoc = 5 and coditem = 'FXT-P5';
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('19 diferencia de 0,5 Bs: dentro de la tolerancia', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^ok$');
select pg_temp.como(null);
update public.fx_renglones set venta_neta = 81.5 where numdoc = 5 and coditem = 'FXT-P5';
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('19 diferencia de 1,5 Bs: SV003', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error SV003');
select pg_temp.como(null);
update public.fx_renglones set venta_neta = 80 where numdoc = 5 and coditem = 'FXT-P5';
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
-- La alerta del cuadre también salta con ventas sin renglones (el 4/12 de la fixture no tiene ninguno).
select pg_temp.esperar('19 un día con ventas y sin renglones: SV003', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-04', '2026-12-05')$q$), '^error SV003');
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a1');
select pg_temp.esperar('19 un asesor recibe 42501, no SV003', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-04', '2026-12-05')$q$), '^error 42501');
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');

-- Se crea la vista por módulo de prueba (la que se le pide a LiminalReplicant).
select pg_temp.como(null);
set local role vsf_owner;
create view public.ventas_por_producto_modulo as
  select d.fechae::date as dia, d.origen, d.tipo_facturacion, r.coditem, max(r.descrip) as descripcion,
         sum(r.cantidad) as cantidad_neta, sum(r.venta_neta) as venta_neta
    from public.fx_renglones r
    join public.fx_documentos d on d.numdoc = r.numdoc
   group by d.fechae::date, d.origen, d.tipo_facturacion, r.coditem;
-- (No se prueba «la vista existe pero postgres no la lee»: ver la nota de la sección 16.)
select pg_temp.como(null);
set local role vsf_owner;
grant select on public.ventas_por_producto_modulo to postgres;
reset role;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('13 online', pg_temp.llamar('pm_on', $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'online')$q$), '^ok$');
select pg_temp.q('13 online: 2 productos', 'pm_on', '$.size()', '2');
select pg_temp.q('13 online: primero P2', 'pm_on', '$[0].codigo', '"FXT-P2"');
select pg_temp.q('13 online: P2 cantidad', 'pm_on', '$[0].cantidad', '2');
select pg_temp.q('13 online: P2 base', 'pm_on', '$[0].base', '250');
select pg_temp.q('13 una factura CRM cobrada en caja sale en Online (P1)', 'pm_on', '$[1].codigo', '"FXT-P1"');
select pg_temp.q('13 online: P1 base', 'pm_on', '$[1].base', '100');
select pg_temp.esperar('13 tienda', pg_temp.llamar('pm_ti', $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'tienda')$q$), '^ok$');
select pg_temp.q('13 tienda: 3 productos', 'pm_ti', '$.size()', '3');
select pg_temp.q('13 tienda: primero P3', 'pm_ti', '$[0].codigo', '"FXT-P3"');
select pg_temp.q('13 tienda: P1 neto de la devolución', 'pm_ti', '$[1].cantidad', '3');
select pg_temp.q('13 tienda: P1 base', 'pm_ti', '$[1].base', '160');
select pg_temp.esperar('13 por_clasificar', pg_temp.llamar('pm_pc', $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'por_clasificar')$q$), '^ok$');
select pg_temp.q('13 por_clasificar: P4', 'pm_pc', '$[0].codigo', '"FXT-P4"');
select pg_temp.q('13 por_clasificar: 2 productos (P4 y el de relleno)', 'pm_pc', '$.size()', '2');
select pg_temp.esperar('13 online con límite 1', pg_temp.llamar('pm_on1', $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'online', 1)$q$), '^ok$');
select pg_temp.q('13 online con límite 1', 'pm_on1', '$.size()', '1');
-- 19. SV003 con módulo: la devolución sumada es de Tienda (el documento 6): ese módulo lanza y Online
--     no, porque cada módulo se cuadra contra SU parte de `venta_diaria_detalle`.
select pg_temp.como(null);
update public.fx_renglones set cantidad = 1, venta_neta = 40 where numdoc = 6 and coditem = 'FXT-P1';
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('19 SV003 en tienda (con módulo)', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'tienda')$q$), '^error SV003: .*devoluciones');
select pg_temp.esperar('19 online sigue bien con el defecto de tienda', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'online')$q$), '^ok$');
select pg_temp.esperar('19 por_clasificar sigue bien', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'por_clasificar')$q$), '^ok$');
select pg_temp.esperar('19 sin módulo también lanza', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error SV003');
select pg_temp.como(null);
update public.fx_renglones set cantidad = -1, venta_neta = -40 where numdoc = 6 and coditem = 'FXT-P1';
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('19 tienda con la vista corregida', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04', 'tienda')$q$), '^ok$');

-- ---------------------------------------------------------------------------
-- facturado_pedidos: lista, estados, filtros, cursor.
-- ---------------------------------------------------------------------------
select pg_temp.esperar('pedidos S octubre', pg_temp.llamar('pe_s', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15')$q$), '^ok$');
select pg_temp.q('pedidos S: 9 filas', 'pe_s', '$.filas.size()', '9');
select pg_temp.q('pedidos S: hay_mas falso', 'pe_s', '$.hay_mas', 'false');
select pg_temp.q('pedidos S: orden creado_en desc (el último primero)', 'pe_s', '$.filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000109"');
select pg_temp.q('pedidos S: orden creado_en desc (el primero último)', 'pe_s', '$.filas[8].borrador_id', '"f7000000-0000-4000-8000-000000000101"');
select pg_temp.q('pedidos S: por_estado en_espera', 'pe_s', '$.por_estado.en_espera', '2');
select pg_temp.q('pedidos S: por_estado por_confirmar', 'pe_s', '$.por_estado.por_confirmar', '4');
select pg_temp.q('pedidos S: por_estado facturada', 'pe_s', '$.por_estado.facturada', '1');
select pg_temp.q('pedidos S: por_estado descartada', 'pe_s', '$.por_estado.descartada', '1');
select pg_temp.q('pedidos S: por_estado error', 'pe_s', '$.por_estado.error', '1');
select pg_temp.q('pedidos S: por_estado con_diferencia', 'pe_s', '$.por_estado.con_diferencia', '1');
-- Estado traducido (cada uno de los cinco estados de la espera + error).
select pg_temp.q('estado en_espera (101)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000101").estado', '"en_espera"');
select pg_temp.q('estado facturada (102)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000102").estado', '"facturada"');
select pg_temp.q('estado descartada (103)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000103").estado', '"descartada"');
select pg_temp.q('estado borrada_por_confirmar -> por_confirmar (104)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000104").estado', '"por_confirmar"');
select pg_temp.q('estado sin_espera creado -> por_confirmar (105)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000105").estado', '"por_confirmar"');
select pg_temp.q('estado error (106)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000106").estado', '"error"');
select pg_temp.q('estado pendiente -> por_confirmar (107)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000107").estado', '"por_confirmar"');
select pg_temp.q('estado procesando -> por_confirmar (108)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000108").estado', '"por_confirmar"');
select pg_temp.q('estado en_espera con error viejo (109)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000109").estado', '"en_espera"');
-- Campos de la fila.
select pg_temp.q('error_texto solo si es error (106)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000106").error_texto', '"Cédula inválida"');
select pg_temp.q('error_texto null con otro estado (109)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000109").error_texto', 'null');
select pg_temp.q('cliente = nombre + apellido (101)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000101").cliente', '"Juan Pérez"');
select pg_temp.q('cliente vacío -> null (105)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000105").cliente', 'null');
select pg_temp.q('asesor_id (101)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000101").asesor_id', '"f7a00000-0000-0000-0000-0000000000a1"');
select pg_temp.q('asesor = nombre en agents (101)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000101").asesor', '"Ana Asesora SAINT"');
select pg_temp.q('numero_espera como texto (102)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000102").numero_espera', '"5002"');
select pg_temp.q('factura_numero (102)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000102").factura_numero', '"F-O2"');
select pg_temp.q('factura_monto (102)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000102").factura_monto', '80');
select pg_temp.q('facturado_por = nombre del facturador (102)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000102").facturado_por', '"Ana Asesora SAINT"');
select pg_temp.q('productos_con_diferencia (102)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000102").productos_con_diferencia', '2');
select pg_temp.q('productos_con_diferencia null -> 0 (101)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000101").productos_con_diferencia', '0');
select pg_temp.q('sin espera: numero_espera null (107)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000107").numero_espera', 'null');
select pg_temp.q('facturada_en en hora de Caracas (10:00 -> 14:00Z)', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000102").facturada_en', '"2026-10-06T10:00:00-04:00"');
select pg_temp.q('creado_en con zona de Caracas', 'pe_s', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000101").creado_en', '"2026-10-05T09:00:00-04:00"');
-- Filtros.
select pg_temp.esperar('pedidos solo errores', pg_temp.llamar('pe_err', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', array['error'])$q$), '^ok$');
select pg_temp.q('filtro por estado: 1 fila', 'pe_err', '$.filas.size()', '1');
select pg_temp.q('filtro por estado: por_estado no se filtra', 'pe_err', '$.por_estado.en_espera', '2');
select pg_temp.q('filtro por estado: total de por_confirmar sin filtrar', 'pe_err', '$.por_estado.por_confirmar', '4');
select pg_temp.esperar('pedidos dos estados', pg_temp.llamar('pe_2e', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', array['en_espera', 'descartada'])$q$), '^ok$');
select pg_temp.q('dos estados: 3 filas', 'pe_2e', '$.filas.size()', '3');
select pg_temp.esperar('pedidos arreglo vacío = sin filtro', pg_temp.llamar('pe_vacio', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', array[]::text[])$q$), '^ok$');
select pg_temp.q('arreglo vacío: 9 filas', 'pe_vacio', '$.filas.size()', '9');
select pg_temp.esperar('estado desconocido', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', array['inventado'])$q$), '^error 22023');
select pg_temp.esperar('con_diferencia = true', pg_temp.llamar('pe_dif', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, null, true)$q$), '^ok$');
select pg_temp.q('con_diferencia true: 1 fila', 'pe_dif', '$.filas.size()', '1');
select pg_temp.q('con_diferencia true: es la 102', 'pe_dif', '$.filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000102"');
select pg_temp.esperar('con_diferencia = false', pg_temp.llamar('pe_sin', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, null, false)$q$), '^ok$');
select pg_temp.q('con_diferencia false: 8 filas', 'pe_sin', '$.filas.size()', '8');
select pg_temp.esperar('creado_por B (supervisor)', pg_temp.llamar('pe_b', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, 'f7a00000-0000-0000-0000-0000000000a2')$q$), '^ok$');
select pg_temp.q('creado_por B: 4 filas', 'pe_b', '$.filas.size()', '4');
select pg_temp.q('creado_por B: por_estado cuenta solo a B (en_espera)', 'pe_b', '$.por_estado.en_espera', '1');
select pg_temp.q('creado_por B: por_estado por_confirmar', 'pe_b', '$.por_estado.por_confirmar', '1');
select pg_temp.q('creado_por B: por_estado error', 'pe_b', '$.por_estado.error', '1');
select pg_temp.q('creado_por B: por_estado facturada', 'pe_b', '$.por_estado.facturada', '0');
-- Límite y hay_mas.
select pg_temp.esperar('pedidos límite 3', pg_temp.llamar('pe_l3', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, null, null, 3)$q$), '^ok$');
select pg_temp.q('límite 3: 3 filas', 'pe_l3', '$.filas.size()', '3');
select pg_temp.q('límite 3: hay_mas', 'pe_l3', '$.hay_mas', 'true');
select pg_temp.q('límite 3: por_estado cuenta todo el período', 'pe_l3', '$.por_estado.en_espera', '2');
select pg_temp.esperar('pedidos límite exacto', pg_temp.llamar('pe_l9', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, null, null, 9)$q$), '^ok$');
select pg_temp.q('límite 9 (justo todo): no hay más', 'pe_l9', '$.hay_mas', 'false');
select pg_temp.esperar('pedidos límite 500 se acota a 200', pg_temp.llamar('pe_l500', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, null, null, 500)$q$), '^ok$');
select pg_temp.q('límite 500: devuelve las 9', 'pe_l500', '$.filas.size()', '9');
select pg_temp.esperar('pedidos límite 0 se acota a 1', pg_temp.llamar('pe_l0', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, null, null, 0)$q$), '^ok$');
select pg_temp.q('límite 0: 1 fila', 'pe_l0', '$.filas.size()', '1');
-- Cursor con creado_en EMPATADO (cinco filas del 20/10 con el mismo instante).
select pg_temp.esperar('cursor p1', pg_temp.llamar('cu1', $q$select public.facturado_pedidos('2026-10-15', '2026-10-31', null, null, null, 2)$q$), '^ok$');
select pg_temp.q('cursor p1: 2 filas', 'cu1', '$.filas.size()', '2');
select pg_temp.q('cursor p1: hay_mas', 'cu1', '$.hay_mas', 'true');
select pg_temp.q('cursor p1: primera = id mayor', 'cu1', '$.filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000205"');
select pg_temp.q('cursor p1: conserva los microsegundos', 'cu1', '$.filas[0].creado_en', '"2026-10-20T12:00:00.123456-04:00"');
select pg_temp.esperar('cursor p2', pg_temp.llamar('cu2', format($q$select public.facturado_pedidos('2026-10-15', '2026-10-31', null, null, null, 2, %L, %L)$q$,
  (select j #>> '{filas,1,creado_en}' from _r where clave = 'cu1'), (select j #>> '{filas,1,borrador_id}' from _r where clave = 'cu1'))), '^ok$');
select pg_temp.q('cursor p2: 2 filas', 'cu2', '$.filas.size()', '2');
select pg_temp.q('cursor p2: sigue sin repetir (203)', 'cu2', '$.filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000203"');
select pg_temp.q('cursor p2: hay_mas', 'cu2', '$.hay_mas', 'true');
select pg_temp.esperar('cursor p3', pg_temp.llamar('cu3', format($q$select public.facturado_pedidos('2026-10-15', '2026-10-31', null, null, null, 2, %L, %L)$q$,
  (select j #>> '{filas,1,creado_en}' from _r where clave = 'cu2'), (select j #>> '{filas,1,borrador_id}' from _r where clave = 'cu2'))), '^ok$');
select pg_temp.q('cursor p3: queda 1 (201)', 'cu3', '$.filas.size()', '1');
select pg_temp.q('cursor p3: es la 201', 'cu3', '$.filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000201"');
select pg_temp.q('cursor p3: no hay más', 'cu3', '$.hay_mas', 'false');
select pg_temp.esperar('cursor incompleto', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-15', '2026-10-31', null, null, null, 2, '2026-10-20T12:00:00-04:00', null)$q$), '^error 22023');
-- 9. Un pedido de las 23:30 de Caracas (03:30 UTC del día siguiente) cae en SU día.
select pg_temp.esperar('9 pedidos del 25/11', pg_temp.llamar('pe_d3', $q$select public.facturado_pedidos('2026-11-25', '2026-11-26')$q$), '^ok$');
select pg_temp.q('9 el pedido de las 23:30 está en el 25/11', 'pe_d3', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000305").estado', '"por_confirmar"');
select pg_temp.q('9 el 25/11 trae 6 pedidos (con el de las 00:00 exactas)', 'pe_d3', '$.filas.size()', '6');
select pg_temp.q('9 el pedido de las 00:00 en punto de Caracas está en su día (306)', 'pe_d3', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000306").estado', '"por_confirmar"');
select pg_temp.q('9 el de las 00:10 del 26/11 no está en el 25/11 (307)', 'pe_d3', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000307").estado', '"<ausente>"');
select pg_temp.q('9 facturado_por cae al código si no hay nombre', 'pe_d3', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000301").facturado_por', '"U7"');
select pg_temp.q('9 asesor null sin fila en agents', 'pe_d3', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000304").asesor', 'null');
select pg_temp.esperar('9 pedidos del 26/11', pg_temp.llamar('pe_d4', $q$select public.facturado_pedidos('2026-11-26', '2026-11-27')$q$), '^ok$');
select pg_temp.q('9 el 26/11 no trae el pedido de las 23:30 del 25/11 (solo el de las 00:10)', 'pe_d4', '$.filas.size()', '1');
select pg_temp.q('9 el 26/11 trae el de las 00:10 (307)', 'pe_d4', '$.filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000307"');

-- 4 y 6. Un asesor: lo suyo y nada más.
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a1');
select pg_temp.esperar('4 A pedidos', pg_temp.llamar('pe_a', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15')$q$), '^ok$');
select pg_temp.q('4 A: 5 pedidos suyos', 'pe_a', '$.filas.size()', '5');
select pg_temp.q('4 A: ninguna fila de B', 'pe_a', '$.filas[*] ? (@.asesor_id == "f7a00000-0000-0000-0000-0000000000a2").borrador_id', '"<ausente>"');
select pg_temp.q('6 A: por_estado no cuenta lo de B (en_espera)', 'pe_a', '$.por_estado.en_espera', '1');
select pg_temp.q('6 A: por_estado por_confirmar', 'pe_a', '$.por_estado.por_confirmar', '3');
select pg_temp.q('6 A: por_estado facturada', 'pe_a', '$.por_estado.facturada', '1');
select pg_temp.q('6 A: por_estado descartada', 'pe_a', '$.por_estado.descartada', '0');
select pg_temp.q('6 A: por_estado error', 'pe_a', '$.por_estado.error', '0');
select pg_temp.q('6 A: por_estado con_diferencia', 'pe_a', '$.por_estado.con_diferencia', '1');
select pg_temp.esperar('4 A con p_creado_por = B', pg_temp.llamar('pe_a_b', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, 'f7a00000-0000-0000-0000-0000000000a2')$q$), '^ok$');
select pg_temp.q('4 A pidiendo a B: 0 filas', 'pe_a_b', '$.filas.size()', '0');
select pg_temp.q('4 A pidiendo a B: por_estado en 0', 'pe_a_b', '$.por_estado.en_espera', '0');
select pg_temp.q('4 A pidiendo a B: por_estado error en 0', 'pe_a_b', '$.por_estado.error', '0');
select pg_temp.esperar('4 A con p_creado_por = A', pg_temp.llamar('pe_a_a', $q$select public.facturado_pedidos('2026-10-01', '2026-10-15', null, 'f7a00000-0000-0000-0000-0000000000a1')$q$), '^ok$');
select pg_temp.q('4 A pidiendo a A: 5 filas', 'pe_a_a', '$.filas.size()', '5');

-- 5. facturado_pedido_productos: ajeno o inexistente = el MISMO error.
select pg_temp.esperar('5 A pide un pedido de B', pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000103')$q$), '^error P0002');
select pg_temp.esperar('5 A pide un pedido inexistente', pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-0000000fffff')$q$), '^error P0002');
select pg_temp.igual('5 mismo mensaje (ajeno = inexistente)',
  pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000103')$q$),
  pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-0000000fffff')$q$));
select pg_temp.esperar('5 el mensaje no revela nada del pedido', pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000103')$q$), '^error P0002: El pedido no existe o no es tuyo\.$');
select pg_temp.esperar('5 el id nulo es el mismo error', pg_temp.llamar(null, $q$select public.facturado_pedido_productos(null)$q$), '^error P0002');
select pg_temp.esperar('5 A pide uno suyo (no facturado)', pg_temp.llamar('pp_101', $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000101')$q$), '^ok$');
-- No facturado: los items del borrador, agrupados por código.
select pg_temp.q('productos no facturado: 2 códigos', 'pp_101', '$.size()', '2');
select pg_temp.q('productos no facturado: código', 'pp_101', '$[0].codigo', '"FXT-P1"');
select pg_temp.q('productos no facturado: descripción de products', 'pp_101', '$[0].descripcion', '"Catalogo uno"');
select pg_temp.q('productos no facturado: pedido suma las líneas', 'pp_101', '$[0].pedido', '3');
select pg_temp.q('productos no facturado: facturado 0', 'pp_101', '$[0].facturado', '0');
select pg_temp.q('productos no facturado: sin producto, la descripción es el código', 'pp_101', '$[1].descripcion', '"FXT-P2"');
select pg_temp.q('productos no facturado: P2 pedido', 'pp_101', '$[1].pedido', '3');
-- Facturado: los renglones de esperas_crm_productos de ESA espera y ESA factura.
select pg_temp.esperar('productos facturado', pg_temp.llamar('pp_102', $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000102')$q$), '^ok$');
select pg_temp.q('facturado: 4 renglones (la otra factura no sale)', 'pp_102', '$.size()', '4');
select pg_temp.q('facturado: P1 pedido', 'pp_102', '$[0].pedido', '2');
select pg_temp.q('facturado: P1 facturado', 'pp_102', '$[0].facturado', '1');
select pg_temp.q('facturado: P3 no estaba en el pedido -> 0', 'pp_102', '$[2].pedido', '0');
select pg_temp.q('facturado: P3 facturado', 'pp_102', '$[2].facturado', '1');
select pg_temp.q('facturado: P4 no se facturó -> 0', 'pp_102', '$[3].facturado', '0');
select pg_temp.q('facturado: P4 pedido', 'pp_102', '$[3].pedido', '2');
select pg_temp.q('facturado: la otra factura no se cuela', 'pp_102', '$[*] ? (@.codigo == "FXT-P9").codigo', '"<ausente>"');

-- (R) relativos a now() (la misma transacción: la función ve el mismo now()). Se
-- insertan AQUÍ y no con los demás pedidos: sus fechas dependen del día en que
-- corre la prueba y chocarían con los rangos fijos de las pruebas de arriba (el
-- 3/12 de por_asesor y el 15-31/10 del cursor) si corriera cerca de esas fechas.
select pg_temp.como(null);
select pg_temp.b(401, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '30 hours', 'creado');
select pg_temp.b(402, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '24 hours 1 minute', 'creado');
select pg_temp.b(403, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '23 hours 59 minutes', 'creado');
select pg_temp.b(404, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '5 days', 'creado');
select pg_temp.b(405, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '3 days', 'creado');
select pg_temp.b(406, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '3 days', 'creado');
select pg_temp.b(407, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '1 hour', 'creado');
select pg_temp.b(414, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '1 hour', 'creado');
-- Correcciones de la revisión del 3/12/2026. (2) descartados contra facturas por FECHA y por origen:
-- 601 se descartó DESPUÉS de una factura del mismo chat (la alerta sale); 603, ANTES (no sale);
-- 605, con una factura posterior pero de OTRO origen (sale). 701 es un error con un reintento
-- posterior de OTRO origen (sale); 702 ese reintento.
select pg_temp.b(601, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '4 days', 'creado', p_origen_id => 'f7a00000-0000-0000-0000-0000000000f1');
select pg_temp.b(602, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '10 days', 'creado', p_origen_id => 'f7a00000-0000-0000-0000-0000000000f1');
select pg_temp.b(603, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '4 days', 'creado', p_origen_id => 'f7a00000-0000-0000-0000-0000000000f2');
select pg_temp.b(604, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '3 days', 'creado', p_origen_id => 'f7a00000-0000-0000-0000-0000000000f2');
select pg_temp.b(605, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '4 days', 'creado', p_origen_id => 'f7a00000-0000-0000-0000-0000000000f3');
select pg_temp.b(606, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '3 days', 'creado', p_origen_id => 'f7a00000-0000-0000-0000-0000000000f3', p_origen => 'presupuesto');
select pg_temp.b(701, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '2 days', 'error', p_error => 'Otro origen', p_origen_id => 'f7a00000-0000-0000-0000-0000000000f4');
select pg_temp.b(702, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '1 day', 'creado', p_origen_id => 'f7a00000-0000-0000-0000-0000000000f4', p_origen => 'presupuesto');
-- (1) Un SAINT que REUTILIZA el número de espera 5002 (el de la factura F-O2 de la 102): un pedido
-- en espera, uno descartado y uno «facturado» sin número de factura NO pueden mostrar los
-- renglones de la factura de otro. 501 es de hace 10 minutos (no es alerta de 24 h); los otros,
-- de septiembre (fuera de las ventanas de 30 días).
select pg_temp.b(951, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '10 minutes', 'creado');
select pg_temp.b(952, 'f7a00000-0000-0000-0000-0000000000a1', '2026-09-10 09:00:00-04', 'creado');
select pg_temp.b(953, 'f7a00000-0000-0000-0000-0000000000a1', '2026-09-10 10:00:00-04', 'creado');
-- C3: facturada CON número de factura pero sin ningún renglón emparejado (el replicador no los envió).
select pg_temp.b(954, 'f7a00000-0000-0000-0000-0000000000a1', '2026-09-10 10:30:00-04', 'creado');
-- (5) Un borrador en error cuya espera sí existe (borrada por confirmar): es por_confirmar, no error.
select pg_temp.b(801, 'f7a00000-0000-0000-0000-0000000000a1', '2026-09-10 11:00:00-04', 'error', p_error => 'Viejo error');
select pg_temp.b(408, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '3 days', 'error', p_error => 'Sin cupo', p_origen_id => 'f7a00000-0000-0000-0000-0000000000e8');
select pg_temp.b(409, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '4 days', 'error', p_error => 'Falla', p_origen_id => 'f7a00000-0000-0000-0000-0000000000e9');
select pg_temp.b(410, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '3 days', 'creado', p_origen_id => 'f7a00000-0000-0000-0000-0000000000e9');
select pg_temp.b(411, 'f7a00000-0000-0000-0000-0000000000a1', now() - interval '40 days', 'error', p_error => 'Vieja');
select pg_temp.b(412, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '6 days', 'error', p_error => 'Otra', p_origen_id => 'f7a00000-0000-0000-0000-0000000000ea');
select pg_temp.b(413, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '1 hour', 'pendiente', p_origen_id => 'f7a00000-0000-0000-0000-0000000000ea');
insert into public.fx_esperas (borrador_id, numero_espera, estado_espera, factura_numero, facturada_en, facturada_por,
                               factura_monto, productos_con_diferencia) values
  (pg_temp.pid(401), 7001, 'en_espera', null, null, null, null, null),
  (pg_temp.pid(402), 7002, 'en_espera', null, null, null, null, null),
  (pg_temp.pid(403), 7003, 'en_espera', null, null, null, null, null),
  (pg_temp.pid(404), 7004, 'descartada', null, null, null, null, null),
  (pg_temp.pid(405), 7005, 'facturada', 'F-R5', (now() - interval '2 days') at time zone 'America/Caracas', 'U1', 10, 0),
  (pg_temp.pid(406), 7006, 'facturada', 'F-R6', (now() - interval '2 days') at time zone 'America/Caracas', 'U1', 10, 2),
  (pg_temp.pid(407), 7007, 'facturada', 'F-R7', (now() - interval '9 minutes') at time zone 'America/Caracas', 'U1', 10, 1),
  (pg_temp.pid(414), 7014, 'facturada', 'F-R14', (now() - interval '11 minutes') at time zone 'America/Caracas', 'U1', 10, 1),
  (pg_temp.pid(601), 7601, 'descartada', null, null, null, null, null),
  (pg_temp.pid(602), 7602, 'facturada', 'F-R62', (now() - interval '9 days') at time zone 'America/Caracas', 'U1', 10, 0),
  (pg_temp.pid(603), 7603, 'descartada', null, null, null, null, null),
  (pg_temp.pid(604), 7604, 'facturada', 'F-R64', (now() - interval '2 days') at time zone 'America/Caracas', 'U1', 10, 0),
  (pg_temp.pid(605), 7605, 'descartada', null, null, null, null, null),
  (pg_temp.pid(606), 7606, 'facturada', 'F-R66', (now() - interval '2 days') at time zone 'America/Caracas', 'U1', 10, 0),
  (pg_temp.pid(951), 5002, 'en_espera', null, null, null, null, null),
  (pg_temp.pid(952), 5002, 'descartada', null, null, null, null, null),
  (pg_temp.pid(953), 5002, 'facturada', null, '2026-09-10 12:00', 'U1', 10, 0),
  (pg_temp.pid(954), 5954, 'facturada', 'F-X54', '2026-09-10 12:30', 'U1', 10, 0),
  (pg_temp.pid(801), 5801, 'borrada_por_confirmar', null, null, null, null, null);

select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a1');

-- 4 / 6 / 15. Alertas.
select pg_temp.esperar('alertas A', pg_temp.llamar('al_a', $q$select public.facturado_alertas()$q$), '^ok$');
select pg_temp.q('alertas: siempre las 4', 'al_a', '$.size()', '4');
select pg_temp.q('alertas: orden 1', 'al_a', '$[0].tipo', '"en_espera_24h"');
select pg_temp.q('alertas: orden 2', 'al_a', '$[1].tipo', '"descartado_sin_factura"');
select pg_temp.q('alertas: orden 3', 'al_a', '$[2].tipo', '"productos_distintos"');
select pg_temp.q('alertas: orden 4', 'al_a', '$[3].tipo', '"error_al_crear"');
select pg_temp.q('6 A: en_espera_24h solo lo suyo (101 y 401)', 'al_a', '$[0].cuenta', '2');
select pg_temp.q('6 A: descartado sin factura (601 y 605; 603 sí tiene factura posterior)', 'al_a', '$[1].cuenta', '2');
select pg_temp.q('6 A: productos_distintos (406 y 414)', 'al_a', '$[2].cuenta', '2');
select pg_temp.q('6 A: error_al_crear (409 se reintentó con éxito)', 'al_a', '$[3].cuenta', '0');
select pg_temp.q('6 A: filas de en_espera_24h', 'al_a', '$[0].filas.size()', '2');
select pg_temp.q('6 A: filas vacías son arreglo', 'al_a', '$[3].filas.size()', '0');

select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a2');
select pg_temp.esperar('alertas B', pg_temp.llamar('al_b', $q$select public.facturado_alertas()$q$), '^ok$');
select pg_temp.q('6 B: en_espera_24h (109 y 402)', 'al_b', '$[0].cuenta', '2');
select pg_temp.q('6 B: descartado (404)', 'al_b', '$[1].cuenta', '1');
select pg_temp.q('6 B: productos_distintos (407 es de hace 9 min: aún no)', 'al_b', '$[2].cuenta', '0');
select pg_temp.q('6 B: error_al_crear (408 y 701; 412 se reintentó, 701 solo con otro origen)', 'al_b', '$[3].cuenta', '2');

select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('alertas S', pg_temp.llamar('al_s', $q$select public.facturado_alertas()$q$), '^ok$');
select pg_temp.q('15 S: en_espera_24h (101, 109, 401, 402; 403 con 23 h 59 no)', 'al_s', '$[0].cuenta', '4');
select pg_temp.q('15 S: más viejas primero (la primera es la 101)', 'al_s', '$[0].filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000101"');
select pg_temp.q('15 S: más viejas primero (la última es la 402)', 'al_s', '$[0].filas[3].borrador_id', '"f7000000-0000-4000-8000-000000000402"');
select pg_temp.q('15 S: sin la 403', 'al_s', '$[0].filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000403").estado', '"<ausente>"');
select pg_temp.q('15 S: descartado sin factura (404, 601 y 605; la de octubre y la 603 no)', 'al_s', '$[1].cuenta', '3');
select pg_temp.q('15 S: descartado es la 404 (la más vieja)', 'al_s', '$[1].filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000404"');
select pg_temp.q('2 la factura ANTERIOR al descarte no lo tapa (601 sale)', 'al_s', '$[1].filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000601").estado', '"descartada"');
select pg_temp.q('2 la factura POSTERIOR al descarte sí lo tapa (603 no sale)', 'al_s', '$[1].filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000603").estado', '"<ausente>"');
select pg_temp.q('2 una factura posterior de OTRO origen no lo tapa (605 sale)', 'al_s', '$[1].filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000605").estado', '"descartada"');
select pg_temp.q('3 productos_distintos (406 y 414; 405 sin diferencias no; 407 de hace 9 min no)', 'al_s', '$[2].cuenta', '2');
select pg_temp.q('15 S: productos_distintos empieza por la 406', 'al_s', '$[2].filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000406"');
select pg_temp.q('3 la de hace 11 minutos sí sale (414)', 'al_s', '$[2].filas[1].borrador_id', '"f7000000-0000-4000-8000-000000000414"');
select pg_temp.q('3 la de hace 9 minutos no sale (407)', 'al_s', '$[2].filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000407").estado', '"<ausente>"');
select pg_temp.q('2 error_al_crear (408 y 701: el reintento de 702 es de otro origen)', 'al_s', '$[3].cuenta', '2');
select pg_temp.q('15 S: error_al_crear es la 408', 'al_s', '$[3].filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000408"');
select pg_temp.q('15 S: la fila de una alerta trae el contrato de pedido (error)', 'al_s', '$[3].filas[0].error_texto', '"Sin cupo"');
select pg_temp.q('15 S: la fila de una alerta trae el contrato de pedido (asesor)', 'al_s', '$[0].filas[1].asesor', '"Beto Asesor"');

-- C6 (3/12/2026): la espera de 10 minutos vale para TODO. La lista, el conteo «Con cambios»
-- y la alerta dicen lo mismo: una factura de hace 9 minutos (407) todavía no cuenta diferencias
-- (el replicador puede ir detrás con los renglones), una de hace 11 (414) sí.
select pg_temp.esperar('C6 pedidos de los últimos días', pg_temp.llamar('pe_c6', $q$select public.facturado_pedidos(((now() at time zone 'America/Caracas')::date - 4), ((now() at time zone 'America/Caracas')::date + 2))$q$), '^ok$');
select pg_temp.q('C6 la de hace 9 min: productos_con_diferencia 0 (407)', 'pe_c6', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000407").productos_con_diferencia', '0');
select pg_temp.q('C6 la de hace 11 min: productos_con_diferencia 1 (414)', 'pe_c6', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000414").productos_con_diferencia', '1');
select pg_temp.q('C6 la de hace 2 días conserva su 2 (406)', 'pe_c6', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000406").productos_con_diferencia', '2');
select pg_temp.q('C6 por_estado.con_diferencia no cuenta la de hace 9 min (406 y 414)', 'pe_c6', '$.por_estado.con_diferencia', '2');
select pg_temp.esperar('C6 filtro con diferencias', pg_temp.llamar('pe_c6d', $q$select public.facturado_pedidos(((now() at time zone 'America/Caracas')::date - 4), ((now() at time zone 'America/Caracas')::date + 2), null, null, true)$q$), '^ok$');
select pg_temp.q('C6 el filtro con diferencias tampoco trae la de hace 9 min', 'pe_c6d', '$.filas.size()', '2');
select pg_temp.q('C6 el filtro con diferencias: sin la 407', 'pe_c6d', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000407").estado', '"<ausente>"');

-- 1. Un número de espera REUTILIZADO por SAINT: sin factura propia, los renglones de otra no se cuelan.
select pg_temp.esperar('1 pedido en espera con numero_espera reutilizado', pg_temp.llamar('pp_951', $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000951')$q$), '^ok$');
select pg_temp.q('1 en espera: solo los ítems de su borrador', 'pp_951', '$.size()', '1');
select pg_temp.q('1 en espera: es su producto', 'pp_951', '$[0].codigo', '"FXT-P1"');
select pg_temp.q('1 en espera: nada facturado', 'pp_951', '$[0].facturado', '0');
select pg_temp.q('1 en espera: no trae lo facturado por otra factura (P3)', 'pp_951', '$[*] ? (@.codigo == "FXT-P3").codigo', '"<ausente>"');
select pg_temp.esperar('1 pedido descartado con numero_espera reutilizado', pg_temp.llamar('pp_952', $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000952')$q$), '^ok$');
select pg_temp.q('1 descartado: solo los ítems de su borrador', 'pp_952', '$.size()', '1');
select pg_temp.q('1 descartado: nada facturado', 'pp_952', '$[0].facturado', '0');
select pg_temp.esperar('1 facturada sin número de factura', pg_temp.llamar('pp_953', $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000953')$q$), '^ok$');
select pg_temp.q('1 facturada sin número de factura: solo los ítems de su borrador', 'pp_953', '$.size()', '1');
-- C3 (3/12/2026): una factura SIN renglones emparejados no dice «0 facturado» (la pantalla lo
-- pintaba como «no se facturó»): dice null, «SAINT todavía no envió los productos». El pedido
-- sin facturar sigue en 0.
select pg_temp.q('C3 facturada sin número de factura: facturado null', 'pp_953', '$[0].facturado', 'null');
select pg_temp.q('C3 facturada sin número de factura: pedido intacto', 'pp_953', '$[0].pedido', '1');
select pg_temp.esperar('C3 facturada con número y sin renglones', pg_temp.llamar('pp_954', $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000954')$q$), '^ok$');
select pg_temp.q('C3 facturada con número y sin renglones: una línea', 'pp_954', '$.size()', '1');
select pg_temp.q('C3 facturada con número y sin renglones: facturado null', 'pp_954', '$[0].facturado', 'null');
select pg_temp.q('C3 facturada con número y sin renglones: pedido', 'pp_954', '$[0].pedido', '1');

-- 5. Un borrador en error con su espera ya borrada por confirmar es por_confirmar (la espera existe).
select pg_temp.esperar('5 pedidos del 10/9', pg_temp.llamar('pe_sep', $q$select public.facturado_pedidos('2026-09-10', '2026-09-11')$q$), '^ok$');
select pg_temp.q('5 el 10/9 trae 4 pedidos (952, 953, 954 y 801)', 'pe_sep', '$.filas.size()', '4');
select pg_temp.q('5 error con espera borrada_por_confirmar -> por_confirmar (801)', 'pe_sep', '$.filas[*] ? (@.borrador_id == "f7000000-0000-4000-8000-000000000801").estado', '"por_confirmar"');
select pg_temp.q('5 por_estado: ningún error ese día', 'pe_sep', '$.por_estado.error', '0');

-- ---------------------------------------------------------------------------
-- Claves exactas de cada jsonb (lo que espera parse.ts).
-- ---------------------------------------------------------------------------
select pg_temp.claves('claves totales', 't_d3', '$', 'cuadre,grano,modulos,origen_comparable,por_clasificar_detalle,serie,total,ultimo_documento_en');
select pg_temp.claves('claves módulos', 't_d3', '$.modulos', 'online,por_clasificar,tienda');
select pg_temp.claves('claves resumen de módulo', 't_d3', '$.modulos.online', 'base,devoluciones,divisa,facturas,iva,ticket_base,ticket_divisa,total');
select pg_temp.claves('claves resumen total', 't_d3', '$.total', 'base,devoluciones,divisa,facturas,iva,ticket_base,ticket_divisa,total');
select pg_temp.claves('claves punto de la serie', 't_d3', '$.serie[0]', 'clave,divisa,online,por_clasificar,tienda');
select pg_temp.claves('claves divisa de la serie', 't_d3', '$.serie[0].divisa', 'online,por_clasificar,tienda');
select pg_temp.claves('claves cuadre', 't_d3', '$.cuadre', 'detalle,diaria,diferencia');
select pg_temp.claves('claves por_clasificar_detalle', 't_d3', '$.por_clasificar_detalle[0]', 'base,estacion,facturas,usuario');
select pg_temp.claves('claves online', 'o_d3', '$', 'crm,crm_sin_asignar,directo,directo_por_usuario,por_asesor');
select pg_temp.claves('claves por_asesor', 'o_d3', '$.por_asesor[0]', 'base,divisa,facturas,id,nombre');
select pg_temp.claves('claves directo_por_usuario', 'o_d3', '$.directo_por_usuario[0]', 'base,divisa,facturas,id,nombre');
select pg_temp.claves('claves crm_sin_asignar', 'o_d3', '$.crm_sin_asignar', 'base,divisa,facturas');
select pg_temp.claves('claves crm', 'o_d3', '$.crm', 'base,divisa,iva,total');
select pg_temp.claves('claves directo', 'o_d3', '$.directo', 'base,divisa,iva,total');
select pg_temp.claves('claves tienda', 'ti_d3', '$', 'por_caja,por_cajero,por_hora');
select pg_temp.claves('claves por_caja', 'ti_d3', '$.por_caja[0]', 'base,divisa,facturas,id,nombre');
select pg_temp.claves('claves por_cajero', 'ti_d3', '$.por_cajero[0]', 'base,divisa,facturas,id,nombre');
select pg_temp.claves('claves producto', 'p_todos', '$[0]', 'base,cantidad,codigo,descripcion');
select pg_temp.claves('claves pedidos', 'pe_s', '$', 'filas,hay_mas,por_estado');
select pg_temp.claves('claves por_estado', 'pe_s', '$.por_estado', 'con_diferencia,descartada,en_espera,error,facturada,por_confirmar');
select pg_temp.claves('claves pedido', 'pe_s', '$.filas[0]', 'asesor,asesor_id,borrador_id,cliente,creado_en,error_texto,estado,factura_monto,factura_numero,facturada_en,facturado_por,numero_espera,productos_con_diferencia');
select pg_temp.claves('claves producto del pedido', 'pp_102', '$[0]', 'codigo,descripcion,facturado,pedido');
select pg_temp.claves('claves alerta', 'al_s', '$[0]', 'cuenta,filas,tipo');
select pg_temp.claves('claves pedido en una alerta', 'al_s', '$[0].filas[0]', 'asesor,asesor_id,borrador_id,cliente,creado_en,error_texto,estado,factura_monto,factura_numero,facturada_en,facturado_por,numero_espera,productos_con_diferencia');

-- ---------------------------------------------------------------------------
-- 14. El centinela del costo: ni el número ni la palabra salen en NINGUNA de
--     las siete.
-- ---------------------------------------------------------------------------
select pg_temp.como(null);
select pg_temp.esperar('14 el centinela no sale en ' || clave, (position('987654321' in j::text) > 0)::text, '^false$') from _r;
select pg_temp.esperar('14 «costo» no sale en ' || clave, (j::text ~* 'costo')::text, '^false$') from _r;
select pg_temp.esperar('14 ninguna función facturado_* nombra costo en su cuerpo',
                       coalesce((select string_agg(proname, ',') from pg_proc where pronamespace = 'public'::regnamespace and proname like 'facturado\_%' and prosrc ~* 'costo'), 'ninguna'), '^ninguna$');
select pg_temp.esperar('14 hay siete definer + ocho auxiliares',
                       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'facturado\_%' and prosecdef)::text || '/' ||
                       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'facturado\_%' and not prosecdef)::text, '^7/8$');

-- 18. Redondeo: ninguna suma de divisa de NINGUNA respuesta sale con más de 2 decimales.
select pg_temp.esperar('18 ninguna divisa con más de 2 decimales en ' || r.clave,
  coalesce((select string_agg(x.v::text, ',')
              from (select v from jsonb_path_query(r.j, 'lax $.**.divisa') v
                    union all
                    select e.value from jsonb_path_query(r.j, 'lax $.serie[*].divisa') v2, jsonb_each(v2) e) x
             where jsonb_typeof(x.v) = 'number' and scale(x.v::text::numeric) > 2), 'ninguna'), '^ninguna$')
  from _r r;

-- ---------------------------------------------------------------------------
-- 16. Sin permisos sobre lo de SAINT: SV001, nunca 42501; un asesor recibe 42501.
--     OJO: `postgres` es miembro de `pg_read_all_data` (también en el Supabase
--     local y probablemente en el VPS), así que `has_table_privilege('postgres',
--     <vista>, 'SELECT')` es SIEMPRE verdadero y un revoke de SELECT o de USAGE
--     sobre `liminal` no lo cambia. Lo que sí se puede quitar de punta a punta es
--     el EXECUTE de las funciones de `liminal` (pg_read_all_data no lo cubre); el
--     resto de la guarda se prueba directamente sobre un rol sin esa membresía.
-- ---------------------------------------------------------------------------
select pg_temp.como(null);
set local role vsf_owner;
-- Una función de liminal que `postgres` ya no puede ejecutar.
revoke execute on function liminal.ventas_cfg() from postgres;
reset role;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('16 sin EXECUTE en liminal.ventas_cfg: totales', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error SV001.*ventas_cfg');
select pg_temp.esperar('16 sin EXECUTE en liminal.ventas_cfg: online', pg_temp.llamar(null, $q$select public.facturado_online('2026-12-03', '2026-12-04')$q$), '^error SV001.*ventas_cfg');
select pg_temp.esperar('16 sin EXECUTE en liminal.ventas_cfg: tienda', pg_temp.llamar(null, $q$select public.facturado_tienda('2026-12-03', '2026-12-04')$q$), '^error SV001.*ventas_cfg');
select pg_temp.esperar('16 sin EXECUTE en liminal.ventas_cfg: productos', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error SV001.*ventas_cfg');
select pg_temp.esperar('16 sin EXECUTE en liminal.ventas_cfg: pedidos', pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-12-03', '2026-12-04')$q$), '^error SV001.*ventas_cfg');
select pg_temp.esperar('16 sin EXECUTE en liminal.ventas_cfg: pedido_productos', pg_temp.llamar(null, $q$select public.facturado_pedido_productos('f7000000-0000-4000-8000-000000000101')$q$), '^error SV001.*ventas_cfg');
select pg_temp.esperar('16 sin EXECUTE en liminal.ventas_cfg: alertas', pg_temp.llamar(null, $q$select public.facturado_alertas()$q$), '^error SV001.*ventas_cfg');
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000a1');
select pg_temp.esperar('16 A sin EXECUTE en liminal: 42501, no SV001 (totales)', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.esperar('16 A sin EXECUTE en liminal: 42501 (productos)', pg_temp.llamar(null, $q$select public.facturado_productos('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.como(null);
set local role vsf_owner;
grant execute on function liminal.ventas_cfg() to postgres;
reset role;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('16 restaurado: vuelve a funcionar', pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^ok$');

-- La guarda por dentro, con un rol que NO hereda `pg_read_all_data`: se le quita y
-- se le devuelve cada cosa, en el orden en que la guarda las mira.
select pg_temp.como(null);
create role vsf_probe nologin;
grant vsf_probe to postgres with inherit false, set true;
grant usage on schema public to vsf_probe;
grant insert on _errores to vsf_probe;
grant select, insert, update on _r to vsf_probe;
grant execute on function public.facturado_exigir_vistas(text[]) to vsf_probe;
select pg_temp.como('vsf_probe');
select pg_temp.esperar('16 rol sin USAGE en liminal', pg_temp.llamar(null, $q$select to_jsonb(public.facturado_exigir_vistas(array['public.venta_diaria_detalle']))$q$), '^error SV001.*liminal');
select pg_temp.como(null);
grant usage on schema liminal to vsf_probe;
select pg_temp.como('vsf_probe');
select pg_temp.esperar('16 rol sin EXECUTE en las funciones de liminal', pg_temp.llamar(null, $q$select to_jsonb(public.facturado_exigir_vistas(array['public.venta_diaria_detalle']))$q$), '^error SV001.*ventas_cfg');
select pg_temp.como(null);
set local role vsf_owner;
grant execute on function liminal.ventas_cfg() to vsf_probe;
grant execute on function liminal.borrador_de_espera(int) to vsf_probe;
reset role;
select pg_temp.como('vsf_probe');
select pg_temp.esperar('16 rol sin SELECT de la vista: SV001 que la nombra', pg_temp.llamar(null, $q$select to_jsonb(public.facturado_exigir_vistas(array['public.venta_diaria_detalle']))$q$), '^error SV001.*venta_diaria_detalle');
select pg_temp.esperar('16 una vista que no existe: SV001 que la nombra', pg_temp.llamar(null, $q$select to_jsonb(public.facturado_exigir_vistas(array['public.no_existe_en_sbk']))$q$), '^error SV001.*no_existe_en_sbk');
select pg_temp.como(null);
set local role vsf_owner;
grant select on public.venta_diaria_detalle to vsf_probe;
reset role;
select pg_temp.como('vsf_probe');
select pg_temp.esperar('16 con todo concedido, la guarda deja pasar', pg_temp.llamar(null, $q$select to_jsonb(public.facturado_exigir_vistas(array['public.venta_diaria_detalle']))$q$), '^ok$');
select pg_temp.esperar('16 una lista vacía de vistas solo mira liminal', pg_temp.llamar(null, $q$select to_jsonb(public.facturado_exigir_vistas(array[]::text[]))$q$), '^ok$');
select pg_temp.como(null);

-- ---------------------------------------------------------------------------
-- 15b. Más de 50 filas en una alerta: `cuenta` es el total, `filas` se queda en 50.
-- ---------------------------------------------------------------------------
select pg_temp.b(n, 'f7a00000-0000-0000-0000-0000000000a2', now() - interval '40 hours', 'creado') from generate_series(500, 551) n;
insert into public.fx_esperas (borrador_id, numero_espera, estado_espera) select pg_temp.pid(n), 8000 + n, 'en_espera' from generate_series(500, 551) n;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('alertas con 52 más', pg_temp.llamar('al_52', $q$select public.facturado_alertas()$q$), '^ok$');
select pg_temp.q('cuenta es el total real', 'al_52', '$[0].cuenta', '56');
select pg_temp.q('filas se queda en 50', 'al_52', '$[0].filas.size()', '50');
select pg_temp.q('las más viejas primero', 'al_52', '$[0].filas[0].borrador_id', '"f7000000-0000-4000-8000-000000000101"');
-- Sin límite, la lista trae 20: en el teléfono cada pedido es una tarjeta y con 50 los
-- gráficos de Online quedaban 16.000 px más abajo (3/12/2026, revisión visual).
select pg_temp.esperar('pedidos sin límite', pg_temp.llamar('pe_def', $q$select public.facturado_pedidos(current_date - 4, current_date + 2, null, 'f7a00000-0000-0000-0000-0000000000a2')$q$), '^ok$');
select pg_temp.q('pedidos sin límite: 20 filas', 'pe_def', '$.filas.size()', '20');
select pg_temp.q('pedidos sin límite: hay más', 'pe_def', '$.hay_mas', 'true');
select pg_temp.como(null);

-- ---------------------------------------------------------------------------
-- ultimo_documento_en: el último documento NO futuro de los últimos 45 días, en
-- ISO con la zona de Caracas (la sesión corre en UTC).
-- ---------------------------------------------------------------------------
-- Sin NINGÚN documento (los de diciembre caen en los 45 días si la prueba corre
-- cerca de esa fecha, así que se vacía la tabla primero).
select pg_temp.como(null);
delete from public.fx_documentos;
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('ultimo_documento_en sin documentos', pg_temp.llamar('ult0', $q$select public.facturado_totales('2026-12-20', '2026-12-21')$q$), '^ok$');
select pg_temp.q('ultimo_documento_en sin documentos: null', 'ult0', '$.ultimo_documento_en', 'null');
select pg_temp.como(null);
insert into public.fx_documentos (numdoc, fechae, tipofac, origen, tipo_facturacion, codesta, codusua, base, iva, total) values
  (91, (now() - interval '10 seconds') at time zone 'America/Caracas', 'A', 'directa', 'caja', 'C1', 'U2', 1, 0, 1),
  (92, (now() + interval '1 day') at time zone 'America/Caracas', 'A', 'directa', 'caja', 'C1', 'U2', 1, 0, 1),
  (93, (now() - interval '50 days') at time zone 'America/Caracas', 'A', 'directa', 'caja', 'C1', 'U2', 1, 0, 1);
select pg_temp.como('authenticated', 'f7a00000-0000-0000-0000-0000000000b1');
select pg_temp.esperar('ultimo_documento_en con documentos', pg_temp.llamar('ult1', $q$select public.facturado_totales('2026-12-20', '2026-12-21')$q$), '^ok$');
select pg_temp.como(null);
select pg_temp.esperar('ultimo_documento_en: con la zona de Caracas', coalesce((select j ->> 'ultimo_documento_en' from _r where clave = 'ult1'), 'NULO'), '-04:00$');
select pg_temp.cmp('ultimo_documento_en: el último no futuro (ni el futuro ni el de 50 días)',
  (select extract(epoch from (now() - (j ->> 'ultimo_documento_en')::timestamptz)) from _r where clave = 'ult1')::numeric, 10);
delete from public.fx_documentos where numdoc in (91, 92, 93);

-- ---------------------------------------------------------------------------
-- 20. Cruce con acceso_por_equipo (4/12/2026): con `acceso_config.exigir = true`,
--     `facturado_*` obedece el candado de equipos aprobados y roles a través de
--     `facturado_alcance()` -> `is_supervisor_or_admin()` / `is_agent()` -> `acceso_rol()`.
-- ---------------------------------------------------------------------------
create or replace function pg_temp.como_jwt(p_sub uuid, p_sid text, p_olvidar boolean default false) returns void
language plpgsql as $$
declare
  v_claims jsonb;
begin
  reset role;
  v_claims := jsonb_build_object(
    'sub', p_sub,
    'role', 'authenticated',
    'aal', 'aal1',
    'iat', floor(extract(epoch from now()))::bigint
  );
  if p_sid is not null then
    v_claims := v_claims || jsonb_build_object('session_id', p_sid);
  end if;
  perform set_config('request.jwt.claims', v_claims::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  if p_olvidar then
    perform set_config('sbk.acceso_clave', '', true);
    perform set_config('sbk.acceso_valor', '', true);
  end if;
  execute 'set local role authenticated';
end $$;

select pg_temp.como(null);
update public.acceso_config set exigir = true where id = 1;

insert into public.acceso_equipos (id, huella, llave_publica, codigo, estado, tipo, nombre) values
  ('f70e0000-0000-0000-0000-000000000001', 'vsf-h-pend', '{}'::jsonb, 'VSFPND', 'pendiente', 'computadora', null);
insert into public.acceso_sesiones (session_id, equipo_id, agent_id, valido_hasta) values
  ('f75e0000-0000-0000-0000-000000000002', 'f70e0000-0000-0000-0000-000000000001', 'f7a00000-0000-0000-0000-0000000000b1', now() + interval '1 hour'),
  ('f75e0000-0000-0000-0000-000000000004', 'f70e0000-0000-0000-0000-000000000001', 'f7a00000-0000-0000-0000-0000000000a1', now() + interval '1 hour');

-- (a) Supervisor válido cuya session_id no tiene equipo aprobado -> 42501 en facturado_totales.
select pg_temp.como_jwt('f7a00000-0000-0000-0000-0000000000b1', 'f75e0000-0000-0000-0000-000000000001', true);
select pg_temp.esperar('20a supervisor sin sesión vinculada -> 42501 en totales',
  pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');
select pg_temp.como_jwt('f7a00000-0000-0000-0000-0000000000b1', 'f75e0000-0000-0000-0000-000000000002');
select pg_temp.esperar('20a supervisor en equipo pendiente -> 42501 en totales',
  pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^error 42501');

-- (b) Asesor válido cuya session_id no tiene equipo aprobado -> 42501 en facturado_pedidos.
select pg_temp.como_jwt('f7a00000-0000-0000-0000-0000000000a1', 'f75e0000-0000-0000-0000-000000000003');
select pg_temp.esperar('20b asesor sin sesión vinculada -> 42501 en pedidos',
  pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-11-01')$q$), '^error 42501');
select pg_temp.como_jwt('f7a00000-0000-0000-0000-0000000000a1', 'f75e0000-0000-0000-0000-000000000004');
select pg_temp.esperar('20b asesor en equipo pendiente -> 42501 en pedidos',
  pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-11-01')$q$), '^error 42501');

-- (c) Cuenta con role = 'seguridad' -> 42501 en facturado_pedidos.
select pg_temp.como_jwt('f7a00000-0000-0000-0000-0000000000a6', 'f75e0000-0000-0000-0000-000000000006');
select pg_temp.esperar('20c seguridad con exigir=true -> 42501 en pedidos',
  pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-11-01')$q$), '^error 42501');

-- (d) Equipo aprobado y sesiones vigentes (nuevas claims/session_id, sin tocar sbk.acceso_clave):
--     facturado_totales y facturado_pedidos responden ok.
select pg_temp.como(null);
insert into public.acceso_equipos (id, huella, llave_publica, codigo, estado, tipo, nombre, aprobado_en) values
  ('f70e0000-0000-0000-0000-000000000002', 'vsf-h-ok', '{}'::jsonb, 'VSFEQ2', 'aprobado', 'computadora', 'PC Ventas SAINT', now());
insert into public.acceso_sesiones (session_id, equipo_id, agent_id, valido_hasta) values
  ('f75e0000-0000-0000-0000-000000000011', 'f70e0000-0000-0000-0000-000000000002', 'f7a00000-0000-0000-0000-0000000000b1', now() + interval '1 hour'),
  ('f75e0000-0000-0000-0000-000000000012', 'f70e0000-0000-0000-0000-000000000002', 'f7a00000-0000-0000-0000-0000000000a1', now() + interval '1 hour');

select pg_temp.como_jwt('f7a00000-0000-0000-0000-0000000000b1', 'f75e0000-0000-0000-0000-000000000011');
select pg_temp.esperar('20d supervisor con equipo aprobado -> ok en totales',
  pg_temp.llamar(null, $q$select public.facturado_totales('2026-12-03', '2026-12-04')$q$), '^ok$');
select pg_temp.esperar('20d supervisor con equipo aprobado -> ok en pedidos',
  pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-11-01')$q$), '^ok$');

select pg_temp.como_jwt('f7a00000-0000-0000-0000-0000000000a1', 'f75e0000-0000-0000-0000-000000000012');
select pg_temp.esperar('20d asesor con equipo aprobado -> ok en pedidos',
  pg_temp.llamar(null, $q$select public.facturado_pedidos('2026-10-01', '2026-11-01')$q$), '^ok$');
select pg_temp.como(null);

-- ---------------------------------------------------------------------------
-- Veredicto: un solo raise exception con todas las fallas.
-- ---------------------------------------------------------------------------
do $$
declare
  v_n int;
begin
  select count(*) into v_n from _errores;
  if v_n > 0 then
    raise exception E'ventas_saint_facturado.sql: % verificación(es) fallaron:\n%', v_n, (select string_agg('  - ' || msg, E'\n') from _errores);
  end if;
  raise notice 'ventas_saint_facturado.sql: todas las aserciones pasaron.';
end $$;

rollback;
