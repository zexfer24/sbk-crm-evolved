-- ============================================================================
-- Verificación de «Ventas SAINT» contra los datos REALES (3/12/2026), plan
-- «Ventas SAINT», V-T3. SOLO LECTURA: corre dentro de una transacción de solo
-- lectura (si algo intentara escribir, Postgres lo rechaza). Se corre en el VPS
-- DESPUÉS de aplicar la migración 20261203010000 y el script de permisos:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/sql/2026-12-ventas-saint-verificacion.sql
--
-- CÓRRELA COMO `postgres`, NUNCA COMO SUPERUSUARIO (revisión de seguridad, 3/12/2026): un
-- superusuario lee todo y se salta los permisos, así que el bloque C diría «todo bien»
-- aunque `postgres` (el rol con el que corren las funciones) no pudiera leer una vista. El
-- bloque 0 imprime con qué rol corre.
--
-- Cada bloque dice al final qué leer. No imprime datos de clientes (ni nombres,
-- ni cédulas, ni teléfonos): solo códigos de usuario/estación, fechas y montos.
--
--   0. El rol con el que corre (debe ser `postgres`, sin `rolsuper`).
--   A. Cuadre: online + tienda + por clasificar contra `venta_diaria`, últimos 30 días.
--   B. Los documentos (`ventas_por_documento`) sumados por día contra
--      `venta_diaria_detalle`, en base, total y divisa.
--   C. Permisos: ninguna vista ni tabla de SAINT legible por anon/authenticated y
--      ninguna función `facturado_*` ejecutable por anon.
--   D. Razones venta_base/venta_divisa y venta_total/venta_divisa contra la tasa
--      del día (`exchange_rates.usd_to_ves`): dice si la divisa es con o sin IVA.
--   E. Facturas ligadas a más de un borrador (el reenvío de un pedido).
--   F. Tiempo de las funciones de gerencia (`facturado_totales`, `facturado_online`,
--      `facturado_tienda`, `facturado_productos`, `facturado_pedidos`) a 30 y 365 días y de
--      `facturado_alertas` (`explain analyze`, como supervisor).
--   G. Documentos de los últimos 30 días con `divisa` nula.
-- ============================================================================
\set ON_ERROR_STOP on
\pset null '(null)'
\pset footer off

begin transaction read only;
set local timezone = 'America/Caracas';

\echo
\echo '== 0. Rol con el que corre =='
\echo 'Leer: `usuario` = postgres y `superusuario` = false. Con un superusuario el bloque C no prueba nada.'
select current_user as usuario,
       (select r.rolsuper from pg_roles r where r.rolname = current_user) as superusuario;

\echo
\echo '== A. Cuadre: los tres módulos contra venta_diaria (últimos 30 días) =='
\echo 'Leer: la columna `diferencia` debe ser 0 todos los días. Un día distinto de 0 es un documento que `venta_diaria` y el detalle clasifican distinto.'
with rango as (
  select (now() at time zone 'America/Caracas')::date - 29 as desde,
         (now() at time zone 'America/Caracas')::date as hasta
),
det as (
  select dd.dia,
         public.facturado_modulo(dd.origen::text, dd.tipo_facturacion::text) as modulo,
         sum(dd.venta_base) as base
    from public.venta_diaria_detalle dd, rango r
   where dd.dia between r.desde and r.hasta
   group by 1, 2
),
d as (
  select dia,
         coalesce(sum(base) filter (where modulo = 'online'), 0) as online,
         coalesce(sum(base) filter (where modulo = 'tienda'), 0) as tienda,
         coalesce(sum(base) filter (where modulo = 'por_clasificar'), 0) as por_clasificar
    from det group by dia
),
vd as (
  select v.dia, sum(v.venta_base) as diaria
    from public.venta_diaria v, rango r
   where v.dia between r.desde and r.hasta
   group by v.dia
)
select coalesce(d.dia, vd.dia) as dia,
       d.online, d.tienda, d.por_clasificar,
       coalesce(d.online, 0) + coalesce(d.tienda, 0) + coalesce(d.por_clasificar, 0) as suma_modulos,
       vd.diaria,
       coalesce(d.online, 0) + coalesce(d.tienda, 0) + coalesce(d.por_clasificar, 0) - coalesce(vd.diaria, 0) as diferencia
  from d full join vd on vd.dia = d.dia
 order by 1 desc;

select count(*) filter (where abs(coalesce(x.suma, 0) - coalesce(x.diaria, 0)) > 0.01) as dias_que_no_cuadran,
       count(*) as dias_revisados
  from (
    select coalesce(a.dia, b.dia) as dia, a.suma, b.diaria
      from (select dd.dia, sum(dd.venta_base) as suma
              from public.venta_diaria_detalle dd
             where dd.dia >= (now() at time zone 'America/Caracas')::date - 29 group by 1) a
      full join (select v.dia, sum(v.venta_base) as diaria
                   from public.venta_diaria v
                  where v.dia >= (now() at time zone 'America/Caracas')::date - 29 group by 1) b on b.dia = a.dia
  ) x;

\echo
\echo '== B. Documentos sumados por día contra venta_diaria_detalle (últimos 30 días) =='
\echo 'Leer: las tres diferencias deben ser 0 (salvo céntimos). Si no, el detalle y los documentos no son el mismo universo y el corte por hora de Tienda no cuadra con el resto.'
with rango as (
  select (now() at time zone 'America/Caracas')::date - 29 as desde,
         (now() at time zone 'America/Caracas')::date + 1 as hasta
),
docs as (
  select f.fecha::date as dia, sum(f.base) as base, sum(f.total) as total, sum(f.divisa) as divisa
    from rango r, lateral public.facturado_documentos(r.desde, r.hasta) f
   group by 1
),
det as (
  select dd.dia, sum(dd.venta_base) as base, sum(dd.venta_total) as total, sum(dd.venta_divisa) as divisa
    from public.venta_diaria_detalle dd, rango r
   where dd.dia >= r.desde and dd.dia < r.hasta
   group by 1
)
select coalesce(docs.dia, det.dia) as dia,
       docs.base - det.base as dif_base,
       docs.total - det.total as dif_total,
       docs.divisa - det.divisa as dif_divisa
  from docs full join det on det.dia = docs.dia
 where abs(coalesce(docs.base, 0) - coalesce(det.base, 0)) > 0.01
    or abs(coalesce(docs.total, 0) - coalesce(det.total, 0)) > 0.01
    or abs(coalesce(docs.divisa, 0) - coalesce(det.divisa, 0)) > 0.01
 order by 1 desc;
\echo '(sin filas = todo cuadra)'

\echo
\echo '== C. Permisos =='
\echo 'Leer: `anon_lee` y `authenticated_lee` en false en todas las filas; `postgres_lee` en true en las vistas; ejecutable_por_anon en false.'
select o.objeto,
       has_table_privilege('anon', to_regclass('public.' || o.objeto), 'SELECT') as anon_lee,
       has_table_privilege('authenticated', to_regclass('public.' || o.objeto), 'SELECT') as authenticated_lee,
       has_table_privilege('postgres', to_regclass('public.' || o.objeto), 'SELECT') as postgres_lee
  from unnest(array['venta_diaria_detalle', 'venta_diaria', 'ventas_por_documento', 'ventas_por_producto',
                    'ventas_por_producto_modulo', 'pedidos_crm_estado', 'esperas_crm_productos', 'esperas_crm_seguimiento',
                    'safact', 'saitemfac', 'ssusrs']) as o(objeto)
 where to_regclass('public.' || o.objeto) is not null
 order by 1;

select p.oid::regprocedure as funcion,
       has_function_privilege('anon', p.oid, 'EXECUTE') as ejecutable_por_anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as ejecutable_por_authenticated,
       p.prosecdef as security_definer
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname like 'facturado\_%'
 order by p.oid::regprocedure::text;
\echo '(las siete definer: authenticated true; las auxiliares: authenticated false)'

\echo
\echo '== D. Razón base/divisa y total/divisa contra la tasa del día =='
\echo 'Leer: la columna cuya `razon / tasa` ronde 1,00 dice qué es la divisa: base/divisa ≈ tasa → divisa SIN IVA; total/divisa ≈ tasa → divisa CON IVA. Es lo que confirma la nota de Montos.divisa en tipos.ts.'
select dd.dia,
       round(sum(dd.venta_base) / nullif(sum(dd.venta_divisa), 0), 4) as base_sobre_divisa,
       round(sum(dd.venta_total) / nullif(sum(dd.venta_divisa), 0), 4) as total_sobre_divisa,
       (select er.usd_to_ves from public.exchange_rates er where er.rate_date <= dd.dia order by er.rate_date desc limit 1) as tasa_bcv,
       round(sum(dd.venta_base) / nullif(sum(dd.venta_divisa), 0)
             / nullif((select er.usd_to_ves from public.exchange_rates er where er.rate_date <= dd.dia order by er.rate_date desc limit 1), 0), 3) as base_entre_tasa,
       round(sum(dd.venta_total) / nullif(sum(dd.venta_divisa), 0)
             / nullif((select er.usd_to_ves from public.exchange_rates er where er.rate_date <= dd.dia order by er.rate_date desc limit 1), 0), 3) as total_entre_tasa
  from public.venta_diaria_detalle dd
 where dd.dia >= (now() at time zone 'America/Caracas')::date - 6
 group by dd.dia
 order by dd.dia desc;

\echo
\echo '== E. Facturas ligadas a más de un borrador =='
\echo 'Leer: cuántas facturas (y borradores) hay que `por_asesor` deduplica. 0 también es una respuesta válida.'
select count(*) as facturas_con_varios_borradores,
       coalesce(sum(x.borradores), 0) as borradores_involucrados,
       coalesce(max(x.borradores), 0) as maximo_por_factura
  from (
    select e.factura_numero, count(distinct e.borrador_id) as borradores
      from public.pedidos_crm_estado e
     where e.factura_numero is not null
     group by e.factura_numero
    having count(distinct e.borrador_id) > 1
  ) x;

\echo
\echo '== F. Tiempo de las funciones de gerencia (como supervisor, con RLS y todo) =='
\echo 'Leer: `Execution Time` de cada una; a 365 días deben quedar muy por debajo del statement_timeout de authenticated (8 s).'
-- `\gset` guarda el id del supervisor en una variable de psql y no imprime nada: el UUID de una
-- persona no debe salir en la salida de esta verificación (3/12/2026).
select set_config('request.jwt.claim.sub', (select id::text from public.agents where role in ('supervisor', 'admin') order by id limit 1), true) as _sub \gset
set local role authenticated;
\echo '-- facturado_totales, 30 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_totales(((now() at time zone 'America/Caracas')::date - 29), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_totales, 365 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_totales(((now() at time zone 'America/Caracas')::date - 364), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_online, 30 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_online(((now() at time zone 'America/Caracas')::date - 29), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_online, 365 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_online(((now() at time zone 'America/Caracas')::date - 364), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_tienda, 30 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_tienda(((now() at time zone 'America/Caracas')::date - 29), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_tienda, 365 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_tienda(((now() at time zone 'America/Caracas')::date - 364), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_productos, 30 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_productos(((now() at time zone 'America/Caracas')::date - 29), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_productos, 365 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_productos(((now() at time zone 'America/Caracas')::date - 364), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_pedidos, 30 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_pedidos(((now() at time zone 'America/Caracas')::date - 29), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_pedidos, 365 días'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_pedidos(((now() at time zone 'America/Caracas')::date - 364), ((now() at time zone 'America/Caracas')::date + 1));
\echo '-- facturado_alertas'
explain (analyze, buffers, costs off, timing off)
  select public.facturado_alertas();
reset role;

\echo
\echo '== G. Documentos de los últimos 30 días con divisa nula =='
\echo 'Leer: `con_divisa_nula` debe ser 0. Si hay, la divisa y la meta en divisa salen más bajas de lo real (esos documentos suman base pero no suman divisa).'
select count(*) as documentos,
       count(*) filter (where f.divisa is null) as con_divisa_nula,
       coalesce(sum(f.base) filter (where f.divisa is null), 0) as base_sin_divisa
  from public.facturado_documentos(((now() at time zone 'America/Caracas')::date - 29), ((now() at time zone 'America/Caracas')::date + 1)) f;

rollback;
