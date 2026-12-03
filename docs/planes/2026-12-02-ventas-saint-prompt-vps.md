# Reporte de solo lectura: vistas de ventas de SAINT (para el SBK CRM)

Necesito un reporte de **solo lectura** sobre la base de producción. No apliques, cambies ni borres nada.
Corre todo con una conexión administrativa, dentro de una transacción de solo lectura:

```sql
begin transaction read only;
set local statement_timeout = '60s';
```

Copia la salida completa de cada bloque y termina con `rollback;`. Si una consulta falla, pega el error, vuelve a
abrir la transacción y sigue con la siguiente.

## 0. Versiones
- Commit que corre hoy en producción y última migración del CRM aplicada.
- ¿Terminó la copia del histórico de SAINT? ¿Los conteos de SAINT y Postgres cuadraron?

## 1. Las 7 vistas existen
```sql
select v as vista, to_regclass('public.' || v) is not null as existe
from unnest(array['pedidos_crm_estado','esperas_crm_productos','esperas_crm_seguimiento','venta_diaria',
                  'venta_diaria_detalle','ventas_por_producto','ventas_por_documento']) as v;
```

## 2. Quién puede leerlas (se espera `false` en las 20 filas)
```sql
select r.rol, o.objeto,
       has_table_privilege(r.rol, to_regclass('public.' || o.objeto), 'SELECT') as lee,
       has_table_privilege(r.rol, to_regclass('public.' || o.objeto), 'INSERT, UPDATE, DELETE, TRUNCATE') as escribe
from (values ('anon'), ('authenticated')) as r(rol)
cross join unnest(array['safact','saitemfac','ssusrs','esperas_crm_seguimiento','ventas_por_documento','venta_diaria',
     'venta_diaria_detalle','ventas_por_producto','esperas_crm_productos','pedidos_crm_estado']) as o(objeto)
order by 1, 2;
```

## 3. Conteos y fechas
```sql
select 'safact' t, count(*) from public.safact
union all select 'saitemfac', count(*) from public.saitemfac
union all select 'ssusrs', count(*) from public.ssusrs;

select min(fechae), max(fechae), (now() at time zone 'America/Caracas') as ahora_ve
from public.ventas_por_documento;
```

## 4. Forma exacta de las vistas (columnas y tipos)
```sql
select table_name, ordinal_position, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name in ('pedidos_crm_estado','esperas_crm_productos','esperas_crm_seguimiento','venta_diaria',
                     'venta_diaria_detalle','ventas_por_producto','ventas_por_documento')
order by 1, 2;
```
Y la definición: `select pg_get_viewdef('public.<vista>'::regclass, true);` para cada una de las 7.

## 5. Permisos que necesitarán las funciones del CRM
```sql
select c.relname, pg_get_userbyid(c.relowner) as dueno, c.relacl, c.reloptions
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('pedidos_crm_estado','esperas_crm_productos','esperas_crm_seguimiento','venta_diaria',
                    'venta_diaria_detalle','ventas_por_producto','ventas_por_documento','safact','saitemfac','ssusrs');

select p.oid::regprocedure as funcion, pg_get_userbyid(p.proowner) as dueno, p.prosecdef, p.proacl,
       has_function_privilege('postgres', p.oid, 'EXECUTE') as postgres_ejecuta
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'liminal' and p.proname in ('ventas_cfg', 'borrador_de_espera');

select rolname, rolsuper, rolbypassrls from pg_roles
where rolname in ('postgres', 'supabase_admin', 'liminal_replicator', 'authenticated', 'service_role');

select has_table_privilege('postgres', 'public.venta_diaria_detalle', 'SELECT') as postgres_lee,
       has_schema_privilege('postgres', 'liminal', 'USAGE') as postgres_usa_liminal,
       has_table_privilege('service_role', 'public.venta_diaria_detalle', 'SELECT') as service_role_lee;
```

## 6. Las sumas cuadran (últimos 10 días)
```sql
with d as (
  select dia,
         case when origen = 'crm' or tipo_facturacion = 'asesor' then 'online'
              when tipo_facturacion = 'caja' then 'fisica' else 'por_clasificar' end as modulo,
         sum(facturas) as facturas, sum(devoluciones) as devoluciones,
         sum(venta_base) as base, sum(iva) as iva, sum(venta_total) as total, sum(venta_divisa) as divisa
  from public.venta_diaria_detalle
  where dia >= (now() at time zone 'America/Caracas')::date - 9
  group by 1, 2)
select * from d order by dia, modulo;

-- `full join`: con `join` se escondería un día que falte en un lado.
select coalesce(a.dia, b.dia) as dia, a.base - b.base as dif_base, a.iva - b.iva as dif_iva,
       a.total - b.total as dif_total, a.divisa - b.divisa as dif_divisa, a.facturas - b.facturas as dif_facturas
from (select dia, sum(venta_base) base, sum(iva) iva, sum(venta_total) total, sum(venta_divisa) divisa, sum(facturas) facturas
      from public.venta_diaria_detalle group by 1) a
full join (select dia, sum(venta_base) base, sum(iva) iva, sum(venta_total) total, sum(venta_divisa) divisa, sum(facturas) facturas
      from public.venta_diaria group by 1) b using (dia)
where coalesce(a.dia, b.dia) >= (now() at time zone 'America/Caracas')::date - 29
order by 1;
```
Si `venta_diaria` no tiene alguna de esas columnas, quítala y dilo.

## 7. ¿`venta_divisa` incluye IVA? ¿En qué moneda están los montos?
Compara con la tasa BCV del día. Si `total_entre_divisa` se parece a la tasa, la divisa incluye IVA; si se parece
`base_entre_divisa`, no lo incluye.
```sql
select d.dia, sum(d.venta_base) base, sum(d.iva) iva, sum(d.venta_total) total, sum(d.venta_divisa) divisa,
       round((sum(d.venta_base) / nullif(sum(d.venta_divisa), 0))::numeric, 4) as base_entre_divisa,
       round((sum(d.venta_total) / nullif(sum(d.venta_divisa), 0))::numeric, 4) as total_entre_divisa,
       (select e.usd_to_ves from public.exchange_rates e where e.rate_date <= d.dia order by e.rate_date desc limit 1) as tasa_bcv
from public.venta_diaria_detalle d
where d.dia >= (now() at time zone 'America/Caracas')::date - 9
group by d.dia order by d.dia;
```

## 8. Reparto por equipo y por origen (últimos 30 días)
```sql
select tipo_facturacion, codesta, origen, count(distinct codusua) usuarios, sum(facturas) facturas,
       sum(devoluciones) devoluciones, sum(venta_base) base
from public.venta_diaria_detalle
where dia >= (now() at time zone 'America/Caracas')::date - 29
group by 1, 2, 3 order by 1, 7 desc;
```

## 9. Pedidos del CRM
```sql
select estado_espera, estado_borrador, origen, count(*), min(creado_en), max(creado_en),
       count(*) filter (where creado_por is null) as sin_asesor,
       count(*) filter (where productos_con_diferencia > 0) as con_diferencia
from public.pedidos_crm_estado group by 1, 2, 3 order by 1, 2, 3;

-- ¿Puede una misma factura o espera aparecer en más de un borrador? (contaría doble)
select 'factura' as que, factura_numero::text as numero, count(*) from public.pedidos_crm_estado
where factura_numero is not null group by 1, 2 having count(*) > 1
union all
select 'espera', numero_espera::text, count(*) from public.pedidos_crm_estado
where numero_espera is not null group by 1, 2 having count(*) > 1;

-- Quién facturó lo que enviaron los asesores
select tipo_facturacion, count(*), sum(factura_monto) from public.pedidos_crm_estado
where estado_espera = 'facturada' group by 1;
```

## 10. Cuánto tardan
```sql
explain (analyze, buffers) select dia, origen, tipo_facturacion, sum(venta_base) from public.venta_diaria_detalle
where dia >= (now() at time zone 'America/Caracas')::date - 29 group by 1, 2, 3;

explain (analyze, buffers) select * from public.pedidos_crm_estado order by creado_en desc limit 50;

explain (analyze, buffers) select coditem, sum(venta_neta) from public.ventas_por_producto
where dia >= (now() at time zone 'America/Caracas')::date - 29 group by 1 order by 2 desc limit 15;
```

## 11. Lo que falta para escribir las funciones del CRM
```sql
-- Con qué rol se aplican las migraciones del CRM
select current_user, session_user;

-- postgres tiene que leer todo lo que usarán las funciones
select o.objeto, has_table_privilege('postgres', to_regclass('public.' || o.objeto), 'SELECT') as postgres_lee
from unnest(array['safact','saitemfac','ssusrs','esperas_crm_seguimiento','ventas_por_documento','venta_diaria',
     'venta_diaria_detalle','ventas_por_producto','esperas_crm_productos','pedidos_crm_estado']) as o(objeto);

-- Cuerpo y volatilidad de las dos funciones que usan las vistas
select p.oid::regprocedure, p.provolatile, pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'liminal' and p.proname in ('ventas_cfg', 'borrador_de_espera');

-- Índices y tamaño de las tablas copiadas
select indexname, indexdef from pg_indexes where schemaname = 'public' and tablename in ('safact','saitemfac');
select relname, pg_size_pretty(pg_total_relation_size(oid)) from pg_class
where relnamespace = 'public'::regnamespace and relname in ('safact','saitemfac','ssusrs');

-- Límites del rol con el que entra la app
select rolname, rolconfig from pg_roles where rolname in ('authenticated', 'authenticator');

-- Un año entero y un día, que es lo que pedirá la pantalla
explain (analyze, buffers) select dia, origen, tipo_facturacion, sum(venta_base) from public.venta_diaria_detalle
where dia >= (now() at time zone 'America/Caracas')::date - 364 group by 1, 2, 3;
explain (analyze, buffers) select date_part('hour', fechae), count(*) from public.ventas_por_documento
where fechae >= (now() at time zone 'America/Caracas')::date group by 1;

-- Documentos sin hora o con fecha futura (romperían el gráfico por hora)
select count(*) filter (where fechae::time = '00:00:00') as sin_hora,
       count(*) filter (where fechae > (now() at time zone 'America/Caracas')) as futuros, count(*) as total
from public.ventas_por_documento where fechae >= (now() at time zone 'America/Caracas')::date - 29;

-- ¿La venta por producto suma lo mismo que la venta sin IVA?
select p.dia, p.neta, d.base, p.neta - d.base as diferencia
from (select dia, sum(venta_neta) neta from public.ventas_por_producto group by 1) p
full join (select dia, sum(venta_base) base from public.venta_diaria group by 1) d using (dia)
where coalesce(p.dia, d.dia) >= (now() at time zone 'America/Caracas')::date - 9 order by 1;

-- Lo facturado de pedidos del CRM según cada vista
select facturada_en::date as dia, sum(factura_monto) as monto, sum(factura_mtototal) as mtototal, count(*)
from public.pedidos_crm_estado where estado_espera = 'facturada' group by 1 order by 1;
select dia, sum(venta_base) base, sum(venta_total) total, sum(facturas) facturas
from public.venta_diaria_detalle where origen = 'crm' group by 1 order by 1;
```
Responde también, con palabras:
- `devoluciones` en `venta_diaria_detalle`, ¿es una cantidad o un monto? ¿`venta_base` ya viene neta de devoluciones?
- Una devolución (tipo B) de una factura que vino del CRM, ¿sale con `origen = 'crm'` o `'directa'`?
- ¿Cómo instala LiminalReplicant sus vistas: `create or replace` o `drop` y `create`? ¿Con qué rol? Si las borra y las
  crea, se pierden los permisos que les demos.
- Último `fechae` copiado frente a la hora actual (el atraso real de la copia) y las columnas de `liminal.agent_status`.

## Cierre: documentos con divisa nula (agregado el 3/12/2026)
```sql
-- Un documento con divisa nula suma su base pero no su divisa: la divisa y la meta en divisa salen más bajas.
-- (`ventas_por_documento` trae `divisa_neto` y `monto_neto`; `venta_divisa`/`venta_base` son de `venta_diaria`.)
select count(*) as documentos,
       count(*) filter (where divisa_neto is null) as con_divisa_nula,
       coalesce(sum(monto_neto) filter (where divisa_neto is null), 0) as base_sin_divisa
from public.ventas_por_documento
where fechae >= (now() at time zone 'America/Caracas')::date - 29;
```
(El dueño de las vistas y de las funciones de `liminal` ya se pide en la sección 5: si es `liminal_replicator`, avisar al
operador de que su código corre con los privilegios de `postgres` cuando gerencia abre la pantalla.)

No incluyas en el reporte nombres de clientes, cédulas ni teléfonos.
