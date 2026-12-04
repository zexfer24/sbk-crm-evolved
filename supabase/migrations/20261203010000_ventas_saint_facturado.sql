-- ============================================================================
-- «Ventas SAINT»: las siete funciones `facturado_*` (3/12/2026), plan «Ventas
-- SAINT» (docs/planes/2026-12-02-ventas-saint.md y su anexo de base), tarea V-T3.
--
-- Qué mide: lo FACTURADO en SAINT, no lo enviado desde el CRM (eso lo miden los
-- `panel_*` sobre `ventas_saint`). Lee las vistas que publica el agente externo
-- LiminalReplicant en el esquema `public` de PRODUCCIÓN (`venta_diaria_detalle`,
-- `venta_diaria`, `ventas_por_producto`, `ventas_por_documento`,
-- `pedidos_crm_estado`, `esperas_crm_productos` y, cuando exista,
-- `ventas_por_producto_modulo`). Esas vistas NO existen en la base local ni en la
-- del CI: por eso nada aquí usa SQL dinámico, `%rowtype` ni `language sql` sobre
-- ellas (plpgsql solo resuelve las tablas al EJECUTAR la sentencia, así que la
-- migración se aplica igual) y, si faltan, cada función responde con el SQLSTATE
-- propio `SV001` (SV002 si falta solo la vista por módulo; SV003 si la vista de
-- productos no cuadra con las ventas) en vez de ceros.
--
-- Contrato jsonb: src/lib/ventas-saint/parse.ts y tipos.ts son la ÚNICA fuente de
-- las formas. Los montos son los NATIVOS de SAINT (sin el 16 % del CRM ni
-- `usdFromBs`). La columna de margen de `ventas_por_producto` no se lee en ningún
-- cuerpo: un test de SQL y la autoverificación de abajo lo comprueban.
--
-- Nombres REALES de las vistas (confirmados por el VPS el 3/12/2026; la primera
-- versión de esta migración los suponía distintos y habría fallado en producción):
--   · `ventas_por_documento` trae los montos YA NETOS como `monto_neto`, `iva_neto`,
--     `total_neto` y `divisa_neto` (la devolución, tipofac B, viene en negativo);
--     `venta_base`/`iva`/`venta_total`/`venta_divisa` son de `venta_diaria` y de
--     `venta_diaria_detalle`, que sí las usan.
--   · La divisa de SAINT (`divisa_neto`, `venta_divisa`) es `total / 1200` —su tasa
--     interna, no la BCV— y por lo tanto INCLUYE el IVA. Aquí se quita con
--     `facturado_divisa_sin_iva` (ver abajo) para que el «$» que acompaña a «venta
--     sin IVA» sea sin IVA; las sumas de divisa salen a 2 decimales.
--   · `ventas_por_producto.venta_neta` SUMA las devoluciones en vez de restarlas
--     (diferencia con `venta_base` = 2 × devoluciones, a veces +150 %): hasta que
--     LiminalReplicant la corrija, `facturado_productos` lanza `SV003` y no muestra el
--     ranking en vez de mostrar un número inflado.
--
-- Las siete (`security definer`, `set search_path = public`, `set timezone =
-- 'America/Caracas'`, `set plan_cache_mode = force_custom_plan`; los dos revokes
-- por firma y el grant a authenticated y service_role):
--   facturado_totales   gerencia  módulos, serie, cuadre, por clasificar
--   facturado_online    gerencia  por asesor (CRM), sin asignar, directo
--   facturado_tienda    gerencia  por caja, por cajero, por hora
--   facturado_productos gerencia  los más vendidos, con o sin módulo
--   facturado_pedidos   alcance   lista de pedidos con cursor y conteos
--   facturado_pedido_productos  alcance  pedido frente a facturado
--   facturado_alertas   alcance   los cuatro tipos de alerta
-- Orden fijo en cada cuerpo: (1) el rol, UNA vez; (2) los parámetros; (3) las
-- vistas (`facturado_exigir_vistas`); (4) la consulta. El rol va antes para que un
-- asesor no pueda distinguir si las vistas existen.
--
-- Auxiliares (`security invoker`, los dos revokes, SIN grant a la API; no suben
-- el conteo de funciones definer): facturado_alcance, facturado_exigir_vistas,
-- facturado_modulo, facturado_inicio_origen, facturado_validar_rango,
-- facturado_documentos, facturado_pedidos_base y facturado_divisa_sin_iva. Las
-- cuatro últimas no estaban en la lista del anexo: una sola definición de la
-- validación del rango, del acceso a los documentos, de cómo se traduce el estado
-- de un pedido y de cómo se quita el IVA a la divisa.
--
-- LA MIGRACIÓN NO OTORGA GRANTS SOBRE OBJETOS AJENOS. Quien aplica esta migración
-- es `postgres`, que no es superusuario en Supabase y no puede concederse SELECT
-- sobre lo que es de `liminal_replicator`: eso lo hace ANTES el script
-- `scripts/sql/2026-12-ventas-saint-permisos.sql`, que corre el dueño (ver
-- docs/PRODUCCION.md). Si las vistas existen pero `postgres` no las lee, o si
-- `anon`/`authenticated` las leen, la autoverificación del final ABORTA.
--
-- ADITIVA Y RE-EJECUTABLE (`create or replace`, revokes y grants idempotentes).
-- ESTA MIGRACIÓN SE APLICA DENTRO DE UNA SOLA TRANSACCIÓN -- `psql -1 -v
-- ON_ERROR_STOP=1` -- mismo motivo que las anteriores: `set local lock_timeout`
-- fuera de una transacción es un NO-OP silencioso.
-- ============================================================================
set local lock_timeout = '5s';

-- Guarda contra el no-op silencioso de `set local` (hallazgo 10, revisión
-- `/code-review high` del 19/9/2026): falla cerrado sin `psql -1`.
do $$
begin
  if current_setting('lock_timeout') in ('0', '0ms') then
    raise exception 'Esta migración se aplica dentro de una transacción (psql -1 -v ON_ERROR_STOP=1): sin ella, set local lock_timeout es un no-op y el DDL correría sin límite de espera.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Auxiliares
-- ---------------------------------------------------------------------------

-- Quién puede mirar y qué: `todo` para supervisor y admin, `propio` para el resto
-- de los agentes; la caja, la seguridad, quien no tiene fila en `agents` y el
-- anónimo reciben 42501. Si el operador decide que el asesor no vea nada, se
-- cambia SOLO esta función.
create or replace function public.facturado_alcance()
returns text
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if public.is_supervisor_or_admin() then
    return 'todo';
  end if;
  if public.is_agent() then
    return 'propio';
  end if;
  raise exception 'No autorizado' using errcode = '42501';
end;
$$;

-- Comprueba, por orden, que quien ejecuta (el dueño de la función que la llama)
-- puede usar el esquema `liminal` y las dos funciones que las vistas de SAINT
-- invocan, y leer cada vista pedida. Lanza SV001 nombrando lo que falta: si el
-- replicador recrea una vista se pierden sus grants y Postgres daría 42501, que
-- las pantallas leerían como «no autorizado» y tumbarían la página entera.
create or replace function public.facturado_exigir_vistas(p_vistas text[])
returns void
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_nombre text;
  v_rel regclass;
  v_fun text;
  v_oid oid;
  v_hay boolean;
begin
  if to_regnamespace('liminal') is null then
    raise exception 'Las ventas de SAINT no están disponibles: no existe el esquema liminal.' using errcode = 'SV001';
  end if;
  if not has_schema_privilege(current_user, 'liminal', 'USAGE') then
    raise exception 'Las ventas de SAINT no están disponibles: falta USAGE en el esquema liminal.' using errcode = 'SV001';
  end if;

  foreach v_fun in array array['ventas_cfg', 'borrador_de_espera'] loop
    v_hay := false;
    for v_oid in
      select p.oid from pg_proc p where p.pronamespace = 'liminal'::regnamespace and p.proname = v_fun
    loop
      v_hay := true;
      if not has_function_privilege(current_user, v_oid, 'EXECUTE') then
        raise exception 'Las ventas de SAINT no están disponibles: falta EXECUTE en liminal.%.', v_fun using errcode = 'SV001';
      end if;
    end loop;
    if not v_hay then
      raise exception 'Las ventas de SAINT no están disponibles: no existe liminal.%.', v_fun using errcode = 'SV001';
    end if;
  end loop;

  foreach v_nombre in array coalesce(p_vistas, array[]::text[]) loop
    v_rel := to_regclass(v_nombre);
    if v_rel is null then
      raise exception 'Las ventas de SAINT no están disponibles: no existe %.', v_nombre using errcode = 'SV001';
    end if;
    if not has_table_privilege(current_user, v_rel, 'SELECT') then
      raise exception 'Las ventas de SAINT no están disponibles: no se puede leer %.', v_nombre using errcode = 'SV001';
    end if;
  end loop;
end;
$$;

-- La ÚNICA definición de los tres módulos. Sin `set search_path` a propósito (un
-- SET impide que el planificador la integre en la consulta) y solo con
-- operadores de pg_catalog. Todo lo que no sea Online ni Tienda, nulos incluidos,
-- queda «por clasificar»: nada se esconde ni se reparte por adivinar.
create or replace function public.facturado_modulo(p_origen text, p_tipo text)
returns text
language sql
immutable
security invoker
as $$
  select case
    when p_origen = 'crm' or p_tipo = 'asesor' then 'online'
    when p_origen = 'directa' and p_tipo = 'caja' then 'tienda'
    else 'por_clasificar'
  end
$$;

-- Desde esta fecha el origen de un documento (CRM o directo) y el tipo de
-- facturación se pueden comparar entre módulos: antes un pedido del CRM cobrado
-- en caja caía en `directa` + `caja`, es decir en Tienda. Un test de TypeScript
-- compara este literal con `INICIO_COMPARACION_POR_MODULO` (periodos.ts).
create or replace function public.facturado_inicio_origen()
returns date
language sql
immutable
security invoker
as $$ select date '2026-12-03' $$;

-- Rango `[p_desde, p_hasta)` de las fechas de Caracas: nulo, invertido, vacío o
-- de más de 400 días es 22023.
create or replace function public.facturado_validar_rango(p_desde date, p_hasta date)
returns void
language plpgsql
immutable
security invoker
as $$
begin
  if p_desde is null or p_hasta is null or p_hasta <= p_desde then
    raise exception 'Rango de fechas inválido: se necesita desde < hasta.' using errcode = '22023';
  end if;
  if p_hasta - p_desde > 400 then
    raise exception 'Rango de fechas demasiado largo: máximo 400 días.' using errcode = '22023';
  end if;
end;
$$;

-- La divisa SIN IVA (3/12/2026). SAINT entrega la divisa (`divisa_neto`, `venta_divisa`)
-- como `total / 1200` —su tasa interna, no la BCV—, es decir CON IVA, y hay documentos
-- sin IVA, así que NO vale dividir entre 1,16: sin IVA = `divisa * base / total`. Nulo
-- sigue siendo nulo (un documento sin divisa no es una divisa 0), y con total 0 —un
-- grupo del detalle donde las facturas y las devoluciones netean a cero— no hay nada que
-- prorratear y la divisa queda como viene (también 0). Se aplica UNA vez por valor: aquí
-- a lo que sale de `ventas_por_documento` (en `facturado_documentos`) y en cada lectura
-- de `venta_diaria_detalle`; nunca sobre algo que ya pasó por una de las dos. Sin `set`
-- a propósito: un SET impide que el planificador la integre en la consulta.
create or replace function public.facturado_divisa_sin_iva(p_divisa numeric, p_base numeric, p_total numeric)
returns numeric
language sql
immutable
security invoker
as $$
  select case
    when p_divisa is null then null
    when coalesce(p_total, 0) = 0 then p_divisa
    else p_divisa * p_base / p_total
  end
$$;

-- Los documentos del rango con su hora (hora de Caracas, sin zona) y su módulo ya
-- resuelto: de aquí salen la serie por hora y el corte. Es una función y no una
-- vista para que la migración compile donde `ventas_por_documento` no existe. Lee los
-- montos NETOS de la vista real (`monto_neto`, `iva_neto`, `total_neto`, `divisa_neto`)
-- y entrega la divisa ya SIN IVA.
create or replace function public.facturado_documentos(p_desde date, p_hasta date)
returns table (
  fecha timestamp,
  tipo text,
  modulo text,
  estacion text,
  usuario text,
  base numeric,
  iva numeric,
  total numeric,
  divisa numeric
)
language plpgsql
stable
security invoker
set search_path = public
set timezone = 'America/Caracas'
as $$
#variable_conflict use_column
begin
  return query
  select d.fechae::timestamp,
         d.tipofac::text,
         public.facturado_modulo(d.origen::text, d.tipo_facturacion::text),
         d.codesta::text,
         d.codusua::text,
         d.monto_neto::numeric,
         d.iva_neto::numeric,
         d.total_neto::numeric,
         public.facturado_divisa_sin_iva(d.divisa_neto::numeric, d.monto_neto::numeric, d.total_neto::numeric)
    from public.ventas_por_documento d
   where d.fechae >= p_desde
     and d.fechae < p_hasta;
end;
$$;

-- Los pedidos que envió el CRM a SAINT, con el estado ya traducido y cada fila en
-- la forma del contrato (`fila`), y el alcance aplicado: `todo` devuelve todos,
-- `propio` solo los del usuario de la sesión. Es la ÚNICA traducción de estados
-- (en_espera, facturada y descartada vienen de la espera; un borrador en error cuya
-- espera NO existe —`sin_espera`— es `error`; todo lo demás, incluida una espera
-- borrada o un borrador aún sin espera, está «por confirmar»; un borrador en error
-- con una espera `borrada_por_confirmar` es por confirmar: la espera sí se creó).
--
-- Los tres últimos parámetros (3/12/2026, revisión del orquestador) existen porque
-- esto es plpgsql: el planificador NO puede empujar a la vista los filtros de quien
-- la llama, y cada apertura o refresco de 60 s de /ventas-saint calculaba la vista
-- ENTERA. Se aplican DENTRO, contra `e.creado_en` y `e.borrador_id` sin envolver la
-- columna en casts: con `set timezone` de Caracas, un `date` se compara con un
-- timestamptz en la medianoche de Caracas, así que un pedido de las 23:30 sigue en
-- su día. `p_desde`/`p_hasta` son `[p_desde, p_hasta)`; todos nulos = sin filtro.
drop function if exists public.facturado_pedidos_base(text);
create or replace function public.facturado_pedidos_base(
  p_alcance text,
  p_desde date default null,
  p_hasta date default null,
  p_borrador_id uuid default null
)
returns table (
  borrador_id uuid,
  origen text,
  origen_id uuid,
  creado_por uuid,
  creado_en timestamptz,
  estado text,
  estado_borrador text,
  numero_espera text,
  factura_numero text,
  facturada_en timestamptz,
  factura_monto numeric,
  productos_con_diferencia integer,
  items jsonb,
  fila jsonb
)
language plpgsql
stable
security invoker
set search_path = public
set timezone = 'America/Caracas'
as $$
#variable_conflict use_column
begin
  return query
  select x.borrador_id,
         x.origen,
         x.origen_id,
         x.creado_por,
         x.creado_en,
         x.estado,
         x.estado_borrador,
         x.numero_espera,
         x.factura_numero,
         x.facturada_en,
         x.factura_monto,
         x.productos_con_diferencia,
         x.items,
         jsonb_build_object(
           'borrador_id', x.borrador_id,
           'creado_en', x.creado_en,
           'numero_espera', x.numero_espera,
           'cliente', nullif(btrim(coalesce(x.nombre, '') || ' ' || coalesce(x.apellido, '')), ''),
           'asesor_id', x.creado_por,
           'asesor', x.asesor,
           'estado', x.estado,
           'error_texto', case when x.estado = 'error' then x.error_borrador end,
           'factura_numero', x.factura_numero,
           'facturada_en', x.facturada_en,
           'factura_monto', x.factura_monto,
           'facturado_por', x.facturado_por,
           'productos_con_diferencia', x.productos_con_diferencia
         )
    from (
      select e.borrador_id::uuid as borrador_id,
             e.origen::text as origen,
             e.origen_id::uuid as origen_id,
             e.creado_por::uuid as creado_por,
             e.creado_en::timestamptz as creado_en,
             e.estado_borrador::text as estado_borrador,
             case
               when e.estado_espera = 'en_espera' then 'en_espera'
               when e.estado_espera = 'facturada' then 'facturada'
               when e.estado_espera = 'descartada' then 'descartada'
               when e.estado_borrador = 'error' and coalesce(e.estado_espera, 'sin_espera') = 'sin_espera' then 'error'
               else 'por_confirmar'
             end as estado,
             e.numero_espera::text as numero_espera,
             e.factura_numero::text as factura_numero,
             e.facturada_en::timestamptz as facturada_en,
             e.factura_monto::numeric as factura_monto,
             -- La espera de 10 minutos vale para TODO (C6, 3/12/2026): el replicador puede ir
             -- unos minutos detrás con los renglones de la factura, y una diferencia vista antes
             -- no es una diferencia. Aquí, y no solo en la alerta, para que la lista, el conteo
             -- «Con cambios» y la alerta digan lo mismo.
             case
               when e.facturada_en::timestamptz > now() - interval '10 minutes' then 0
               else coalesce(e.productos_con_diferencia, 0)
             end::integer as productos_con_diferencia,
             coalesce(e.nombre_facturador, e.facturada_por)::text as facturado_por,
             b.items as items,
             b.nombre as nombre,
             b.apellido as apellido,
             b.error as error_borrador,
             a.display_name as asesor
        from public.pedidos_crm_estado e
        left join liminal.saint_borradores b on b.id = e.borrador_id
        left join public.agents a on a.id = e.creado_por
       where (p_alcance = 'todo' or e.creado_por = auth.uid())
         and (p_desde is null or e.creado_en >= p_desde)
         and (p_hasta is null or e.creado_en < p_hasta)
         and (p_borrador_id is null or e.borrador_id = p_borrador_id)
    ) x;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. facturado_totales: módulos, serie, cuadre, por clasificar
-- ---------------------------------------------------------------------------
-- `p_corte` (C1, 3/12/2026) corta SOLO el último día del rango (`p_hasta - 1`): los días
-- anteriores entran completos. Para un día es el corte de siempre.
create or replace function public.facturado_totales(p_desde date, p_hasta date, p_corte time default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set timezone = 'America/Caracas'
set plan_cache_mode = force_custom_plan
as $$
declare
  v_dias integer;
  v_grano text;
  v_res jsonb;
begin
  if public.facturado_alcance() <> 'todo' then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  perform public.facturado_validar_rango(p_desde, p_hasta);
  perform public.facturado_exigir_vistas(array[
    'public.venta_diaria_detalle', 'public.venta_diaria', 'public.ventas_por_documento'
  ]);

  -- El grano lo decide la base con UNA regla: un día = hora, hasta 92 días = día,
  -- más = mes.
  v_dias := p_hasta - p_desde;
  v_grano := case when v_dias = 1 then 'hora' when v_dias <= 92 then 'dia' else 'mes' end;

  with
  -- Los documentos con hora, solo cuando hacen falta: la serie por hora o un corte. Se
  -- piden SOLO del último día del rango (`p_hasta - 1`): con grano hora el rango ya es ese
  -- día, y el corte solo recorta ese día (C1, 3/12/2026: el corte compara «hoy hasta las
  -- 14:00» contra «el mismo tramo del día anterior»; los días anteriores del rango entran
  -- completos desde la vista diaria, no a medias).
  docs as materialized (
    select d.fecha, d.tipo, d.modulo, d.estacion, d.usuario, d.base, d.iva, d.total, d.divisa
      from public.facturado_documentos(p_hasta - 1, p_hasta) d
     where p_corte is not null or v_grano = 'hora'
  ),
  -- La base de los resúmenes: la vista diaria detallada (con corte, hasta el penúltimo día)
  -- y, con corte, los documentos del último día recortados.
  r as materialized (
    select dd.dia::date as dia,
           public.facturado_modulo(dd.origen::text, dd.tipo_facturacion::text) as modulo,
           dd.facturas::bigint as facturas,
           dd.devoluciones::bigint as devoluciones,
           dd.venta_base::numeric as base,
           dd.iva::numeric as iva,
           dd.venta_total::numeric as total,
           public.facturado_divisa_sin_iva(dd.venta_divisa::numeric, dd.venta_base::numeric, dd.venta_total::numeric) as divisa,
           dd.codesta::text as estacion,
           dd.codusua::text as usuario,
           dd.nombre_usuario::text as nombre
      from public.venta_diaria_detalle dd
     where dd.dia >= p_desde
       and dd.dia < case when p_corte is null then p_hasta else p_hasta - 1 end
    union all
    select d.fecha::date,
           d.modulo,
           (case when d.tipo = 'A' then 1 else 0 end)::bigint,
           (case when d.tipo = 'B' then 1 else 0 end)::bigint,
           d.base, d.iva, d.total, d.divisa,
           d.estacion, d.usuario, null::text
      from docs d
     where p_corte is not null and d.fecha::time < p_corte
  ),
  -- La base de la serie: lo mismo, salvo que un solo día sale de los documentos para tener
  -- las horas (con corte, los del último día ya vienen recortados dentro de `r`).
  s as (
    select r.dia, r.modulo, r.base, r.divisa, null::integer as hora
      from r
     where v_grano <> 'hora'
    union all
    select d.fecha::date, d.modulo, d.base, d.divisa, extract(hour from d.fecha)::integer
      from docs d
     where v_grano = 'hora' and (p_corte is null or d.fecha::time < p_corte)
  ),
  grid as (
    select lpad(g.h::text, 2, '0') as clave
      from generate_series(0, 23) as g(h)
     where v_grano = 'hora'
    union all
    select to_char(g, 'YYYY-MM-DD')
      from generate_series(p_desde::timestamp, (p_hasta - 1)::timestamp, interval '1 day') as g
     where v_grano = 'dia'
    union all
    select to_char(g, 'YYYY-MM')
      from generate_series(date_trunc('month', p_desde::timestamp), date_trunc('month', (p_hasta - 1)::timestamp), interval '1 month') as g
     where v_grano = 'mes'
  ),
  sk as (
    select case v_grano
             when 'hora' then lpad(s.hora::text, 2, '0')
             when 'dia' then to_char(s.dia, 'YYYY-MM-DD')
             else to_char(s.dia, 'YYYY-MM')
           end as clave,
           s.modulo,
           sum(s.base) as base,
           sum(s.divisa) as divisa
      from s
     group by 1, 2
  ),
  agg as (
    select k.clave,
           count(r.modulo) as n,
           coalesce(sum(r.facturas), 0) as facturas,
           coalesce(sum(r.devoluciones), 0) as devoluciones,
           coalesce(sum(r.base), 0) as base,
           coalesce(sum(r.iva), 0) as iva,
           coalesce(sum(r.total), 0) as total,
           sum(r.divisa) as divisa
      from (values ('online'), ('tienda'), ('por_clasificar'), ('total')) as k(clave)
      left join r on k.clave = 'total' or r.modulo = k.clave
     group by k.clave
  ),
  res as (
    select a.clave,
           jsonb_build_object(
             'base', a.base,
             'iva', a.iva,
             'total', a.total,
             'divisa', case when a.n = 0 then 0::numeric else round(a.divisa, 2) end,
             'facturas', a.facturas,
             'devoluciones', a.devoluciones,
             'ticket_base', case when a.facturas > 0 then round(a.base / a.facturas, 2) end,
             'ticket_divisa', case when a.facturas > 0 and a.n > 0 then round(a.divisa / a.facturas, 2) end
           ) as obj
      from agg a
  ),
  pcd as (
    select g.estacion, g.usuario, g.facturas, g.base
      from (
        select r.estacion,
               coalesce(max(r.nombre), r.usuario) as usuario,
               sum(r.facturas) as facturas,
               sum(r.base) as base
          from r
         where r.modulo = 'por_clasificar'
         group by r.estacion, r.usuario
      ) g
     order by g.base desc nulls last, g.estacion nulls last, g.usuario nulls last
     limit 50
  )
  select jsonb_build_object(
    'modulos', (select jsonb_object_agg(x.clave, x.obj) from res x where x.clave <> 'total'),
    'total', (select x.obj from res x where x.clave = 'total'),
    'grano', v_grano,
    'serie', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'clave', g.clave,
          'online', coalesce(o.base, 0),
          'tienda', coalesce(t.base, 0),
          'por_clasificar', coalesce(p.base, 0),
          'divisa', jsonb_build_object(
            'online', case when o.clave is null then 0::numeric else round(o.divisa, 2) end,
            'tienda', case when t.clave is null then 0::numeric else round(t.divisa, 2) end,
            'por_clasificar', case when p.clave is null then 0::numeric else round(p.divisa, 2) end
          )
        ) order by g.clave
      ), '[]'::jsonb)
        from grid g
        left join sk o on o.clave = g.clave and o.modulo = 'online'
        left join sk t on t.clave = g.clave and t.modulo = 'tienda'
        left join sk p on p.clave = g.clave and p.modulo = 'por_clasificar'
    ),
    -- Con corte no hay cuadre: la vista diaria no tiene hora.
    'cuadre', case
      when p_corte is not null then
        jsonb_build_object('diaria', null::numeric, 'detalle', null::numeric, 'diferencia', null::numeric)
      else (
        select jsonb_build_object(
                 'diaria', v.diaria,
                 'detalle', v.detalle,
                 'diferencia', v.diaria - v.detalle
               )
          from (
            -- Sin filas en la vista diaria la suma da 0, no null (C4, 3/12/2026): si tampoco hay
            -- detalle no hay nada que cuadrar (diferencia 0); si el detalle sí tiene filas, la
            -- diferencia es la real. Null solo con corte.
            select coalesce((select sum(vd.venta_base)::numeric
                               from public.venta_diaria vd
                              where vd.dia >= p_desde and vd.dia < p_hasta), 0) as diaria,
                   (select coalesce(sum(r.base), 0) from r) as detalle
          ) v
      )
    end,
    'por_clasificar_detalle', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'estacion', c.estacion, 'usuario', c.usuario, 'facturas', c.facturas, 'base', c.base)), '[]'::jsonb)
        from pcd c
    ),
    'origen_comparable', p_desde >= public.facturado_inicio_origen(),
    'ultimo_documento_en', (
      select max(d.fechae)::timestamptz
        from public.ventas_por_documento d
       where d.fechae >= (now() at time zone 'America/Caracas') - interval '45 days'
         and d.fechae <= (now() at time zone 'America/Caracas')
    )
  ) into v_res;

  return v_res;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. facturado_online: por asesor (CRM), sin asignar, directo en SAINT
-- ---------------------------------------------------------------------------
create or replace function public.facturado_online(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set timezone = 'America/Caracas'
set plan_cache_mode = force_custom_plan
as $$
declare
  v_res jsonb;
begin
  if public.facturado_alcance() <> 'todo' then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  perform public.facturado_validar_rango(p_desde, p_hasta);
  perform public.facturado_exigir_vistas(array['public.venta_diaria_detalle', 'public.pedidos_crm_estado']);

  with
  d as materialized (
    select public.facturado_modulo(dd.origen::text, dd.tipo_facturacion::text) as modulo,
           dd.origen::text as origen,
           dd.codusua::text as usuario,
           dd.nombre_usuario::text as nombre,
           dd.facturas::bigint as facturas,
           dd.venta_base::numeric as base,
           dd.iva::numeric as iva,
           dd.venta_total::numeric as total,
           public.facturado_divisa_sin_iva(dd.venta_divisa::numeric, dd.venta_base::numeric, dd.venta_total::numeric) as divisa
      from public.venta_diaria_detalle dd
     where dd.dia >= p_desde and dd.dia < p_hasta
  ),
  online as (
    select * from d where d.modulo = 'online'
  ),
  -- Lo facturado de pedidos del CRM contra lo facturado directo en SAINT por un
  -- usuario asesor: son DOS listas, nunca se unen por nombre.
  tot as (
    select k.clave,
           count(o.modulo) as n,
           coalesce(sum(o.facturas), 0) as facturas,
           coalesce(sum(o.base), 0) as base,
           coalesce(sum(o.iva), 0) as iva,
           coalesce(sum(o.total), 0) as total,
           sum(o.divisa) as divisa
      from (values ('crm'), ('directo')) as k(clave)
      left join online o
        on (k.clave = 'crm' and o.origen = 'crm')
        or (k.clave = 'directo' and o.origen is distinct from 'crm')
     group by k.clave
  ),
  -- Una factura puede salir en dos borradores: se cuenta una vez, la del borrador
  -- más reciente. Solo se acota por `p_hasta` (un pedido se crea ANTES de su
  -- factura, así que lo facturado antes de `p_hasta` se creó antes de `p_hasta`);
  -- `p_desde` no, porque un pedido de hace semanas se puede facturar hoy.
  fact as (
    select distinct on (b.factura_numero) b.factura_numero, b.creado_por, b.factura_monto
      from public.facturado_pedidos_base('todo', null, p_hasta) b
     where b.estado = 'facturada'
       and b.factura_numero is not null
       and (b.facturada_en at time zone 'America/Caracas')::date >= p_desde
       and (b.facturada_en at time zone 'America/Caracas')::date < p_hasta
     order by b.factura_numero, b.creado_en desc, b.borrador_id desc
  ),
  lista as (
    select f.creado_por as id,
           a.display_name as nombre,
           count(*) as facturas,
           coalesce(sum(f.factura_monto), 0) as base
      from fact f
      join public.agents a on a.id = f.creado_por
     group by f.creado_por, a.display_name
  ),
  dpu as (
    select coalesce(o.usuario, 'Sin usuario') as id,
           coalesce(max(o.nombre), o.usuario, 'Sin usuario') as nombre,
           sum(o.facturas) as facturas,
           sum(o.base) as base,
           sum(o.divisa) as divisa
      from online o
     where o.origen is distinct from 'crm'
     group by o.usuario
  )
  select jsonb_build_object(
    'por_asesor', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', l.id, 'nombre', l.nombre, 'facturas', l.facturas, 'base', l.base, 'divisa', null::numeric
             ) order by l.base desc, l.nombre), '[]'::jsonb)
        from lista l
    ),
    -- Lo del CRM que no se pudo atribuir a un asesor: se muestra, nunca se esconde.
    -- La divisa no se atribuye por pedido: siempre null.
    'crm_sin_asignar', (
      select jsonb_build_object(
               'facturas', c.facturas - coalesce((select sum(l.facturas) from lista l), 0),
               'base', c.base - coalesce((select sum(l.base) from lista l), 0),
               'divisa', null::numeric
             )
        from tot c
       where c.clave = 'crm'
    ),
    'directo_por_usuario', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', u.id, 'nombre', u.nombre, 'facturas', u.facturas, 'base', u.base, 'divisa', round(u.divisa, 2)
             ) order by u.base desc, u.id), '[]'::jsonb)
        from dpu u
    ),
    'crm', (
      select jsonb_build_object(
               'base', c.base, 'iva', c.iva, 'total', c.total,
               'divisa', case when c.n = 0 then 0::numeric else round(c.divisa, 2) end)
        from tot c where c.clave = 'crm'
    ),
    'directo', (
      select jsonb_build_object(
               'base', c.base, 'iva', c.iva, 'total', c.total,
               'divisa', case when c.n = 0 then 0::numeric else round(c.divisa, 2) end)
        from tot c where c.clave = 'directo'
    )
  ) into v_res;

  return v_res;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. facturado_tienda: por caja, por cajero, por hora
-- ---------------------------------------------------------------------------
create or replace function public.facturado_tienda(p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set timezone = 'America/Caracas'
set plan_cache_mode = force_custom_plan
as $$
declare
  v_res jsonb;
begin
  if public.facturado_alcance() <> 'todo' then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  perform public.facturado_validar_rango(p_desde, p_hasta);
  perform public.facturado_exigir_vistas(array['public.venta_diaria_detalle', 'public.ventas_por_documento']);

  with
  t as materialized (
    select dd.codesta::text as estacion,
           dd.codusua::text as usuario,
           dd.nombre_usuario::text as nombre,
           dd.facturas::bigint as facturas,
           dd.venta_base::numeric as base,
           public.facturado_divisa_sin_iva(dd.venta_divisa::numeric, dd.venta_base::numeric, dd.venta_total::numeric) as divisa
      from public.venta_diaria_detalle dd
     where dd.dia >= p_desde and dd.dia < p_hasta
       and public.facturado_modulo(dd.origen::text, dd.tipo_facturacion::text) = 'tienda'
  ),
  caja as (
    select coalesce(t.estacion, 'Sin estación') as id,
           sum(t.facturas) as facturas,
           sum(t.base) as base,
           sum(t.divisa) as divisa
      from t
     group by coalesce(t.estacion, 'Sin estación')
  ),
  cajero as (
    select coalesce(t.usuario, 'Sin usuario') as id,
           coalesce(max(t.nombre), t.usuario, 'Sin usuario') as nombre,
           sum(t.facturas) as facturas,
           sum(t.base) as base,
           sum(t.divisa) as divisa
      from t
     group by t.usuario
  ),
  horas as (
    select extract(hour from d.fecha)::integer as hora, sum(d.base) as base
      from public.facturado_documentos(p_desde, p_hasta) d
     where d.modulo = 'tienda'
     group by 1
  )
  select jsonb_build_object(
    'por_caja', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', c.id, 'nombre', c.id, 'facturas', c.facturas, 'base', c.base, 'divisa', round(c.divisa, 2)
             ) order by c.base desc, c.id), '[]'::jsonb)
        from caja c
    ),
    'por_cajero', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', c.id, 'nombre', c.nombre, 'facturas', c.facturas, 'base', c.base, 'divisa', round(c.divisa, 2)
             ) order by c.base desc, c.id), '[]'::jsonb)
        from cajero c
    ),
    'por_hora', (
      select jsonb_agg(coalesce(h.base, 0) order by g.h)
        from generate_series(0, 23) as g(h)
        left join horas h on h.hora = g.h
    )
  ) into v_res;

  return v_res;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. facturado_productos: los más vendidos
-- ---------------------------------------------------------------------------
create or replace function public.facturado_productos(
  p_desde date,
  p_hasta date,
  p_modulo text default null,
  p_limite integer default 15
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set timezone = 'America/Caracas'
set plan_cache_mode = force_custom_plan
as $$
declare
  v_limite integer;
  v_ventas numeric;
  v_base numeric;
  v_res jsonb;
begin
  if public.facturado_alcance() <> 'todo' then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  perform public.facturado_validar_rango(p_desde, p_hasta);
  if p_modulo is not null and p_modulo not in ('online', 'tienda', 'por_clasificar') then
    raise exception 'Módulo inválido: %.', p_modulo using errcode = '22023';
  end if;
  -- Además de la vista de productos, la que sirve para cuadrarla (SV003, abajo).
  perform public.facturado_exigir_vistas(array[
    'public.ventas_por_producto',
    case when p_modulo is null then 'public.venta_diaria' else 'public.venta_diaria_detalle' end
  ]);

  -- Por módulo hace falta una vista que `ventas_por_producto` no reemplaza (solo
  -- trae el canal): SV002 distingue «falta esa vista» de «faltan las de SAINT».
  if p_modulo is not null then
    if to_regclass('public.ventas_por_producto_modulo') is null
       or not has_table_privilege(current_user, to_regclass('public.ventas_por_producto_modulo'), 'SELECT') then
      raise exception 'Los productos por módulo necesitan la vista ventas_por_producto_modulo, que todavía no está disponible.'
        using errcode = 'SV002';
    end if;
  end if;

  v_limite := greatest(1, least(coalesce(p_limite, 15), 100));

  -- SV003 (3/12/2026): la vista real `ventas_por_producto` SUMA las devoluciones en vez de
  -- restarlas (el VPS midió `venta_neta` contra `venta_base`: 2 × devoluciones de diferencia, a
  -- veces +150 %; el 1/12/2026 eran 13.184.052 Bs de más). Mostrar ese ranking sería mostrar
  -- un número inflado con cara de verdad, así que antes de devolver la lista se cuadra la suma
  -- de `venta_neta` del rango contra la de `venta_base` —sin módulo, contra `venta_diaria`;
  -- con módulo, contra `venta_diaria_detalle` del mismo módulo— y, si difieren más de
  -- max(1 Bs, 0,1 % de la base), se lanza SV003. No hay interruptor: se cura sola cuando
  -- LiminalReplicant corrija la vista (C2) y el cuadre vuelva a dar. Va DESPUÉS de SV002 (si
  -- falta la vista por módulo, el error es ese).
  -- La vista de productos se recorre UNA sola vez (a un año tarda 2,8 s en producción y el
  -- límite de la app es de 8 s): la misma agregación da la suma del cuadre y la lista.
  if p_modulo is null then
    with t as materialized (
      select v.coditem::text as codigo,
             coalesce(max(v.descripcion::text), v.coditem::text) as descripcion,
             coalesce(sum(v.cantidad_neta), 0) as cantidad,
             coalesce(sum(v.venta_neta), 0) as base
        from public.ventas_por_producto v
       where v.dia >= p_desde and v.dia < p_hasta
       group by v.coditem
    ),
    x as (
      select t.codigo, t.descripcion, t.cantidad, t.base
        from t
       order by t.base desc, t.codigo
       limit v_limite
    )
    select (select coalesce(sum(t.base), 0) from t),
           (select coalesce(jsonb_agg(jsonb_build_object(
                     'codigo', x.codigo, 'descripcion', x.descripcion, 'cantidad', x.cantidad, 'base', x.base
                   ) order by x.base desc, x.codigo), '[]'::jsonb) from x)
      into v_ventas, v_res;
    select coalesce(sum(d.venta_base), 0) into v_base
      from public.venta_diaria d
     where d.dia >= p_desde and d.dia < p_hasta;
  else
    with t as materialized (
      select v.coditem::text as codigo,
             coalesce(max(v.descripcion::text), v.coditem::text) as descripcion,
             coalesce(sum(v.cantidad_neta), 0) as cantidad,
             coalesce(sum(v.venta_neta), 0) as base
        from public.ventas_por_producto_modulo v
       where v.dia >= p_desde and v.dia < p_hasta
         and public.facturado_modulo(v.origen::text, v.tipo_facturacion::text) = p_modulo
       group by v.coditem
    ),
    x as (
      select t.codigo, t.descripcion, t.cantidad, t.base
        from t
       order by t.base desc, t.codigo
       limit v_limite
    )
    select (select coalesce(sum(t.base), 0) from t),
           (select coalesce(jsonb_agg(jsonb_build_object(
                     'codigo', x.codigo, 'descripcion', x.descripcion, 'cantidad', x.cantidad, 'base', x.base
                   ) order by x.base desc, x.codigo), '[]'::jsonb) from x)
      into v_ventas, v_res;
    select coalesce(sum(d.venta_base), 0) into v_base
      from public.venta_diaria_detalle d
     where d.dia >= p_desde and d.dia < p_hasta
       and public.facturado_modulo(d.origen::text, d.tipo_facturacion::text) = p_modulo;
  end if;
  if abs(v_ventas - v_base) > greatest(1, 0.001 * abs(v_base)) then
    raise exception 'La vista de productos de SAINT suma las devoluciones en vez de restarlas: no cuadra con las ventas del rango (productos %, ventas %).',
      round(v_ventas, 2), round(v_base, 2)
      using errcode = 'SV003';
  end if;

  return v_res;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. facturado_pedidos: la lista, con cursor y conteos
-- ---------------------------------------------------------------------------
create or replace function public.facturado_pedidos(
  p_desde date,
  p_hasta date,
  p_estados text[] default null,
  p_creado_por uuid default null,
  p_con_diferencia boolean default null,
  p_limite integer default null,
  p_cursor_en timestamptz default null,
  p_cursor_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set timezone = 'America/Caracas'
set plan_cache_mode = force_custom_plan
as $$
declare
  v_alcance text;
  v_limite integer;
  v_res jsonb;
begin
  v_alcance := public.facturado_alcance();
  perform public.facturado_validar_rango(p_desde, p_hasta);
  if p_estados is not null and exists (
    select 1 from unnest(p_estados) as e(estado)
     where e.estado is null
        or e.estado not in ('en_espera', 'por_confirmar', 'facturada', 'descartada', 'error')
  ) then
    raise exception 'Estado de pedido inválido.' using errcode = '22023';
  end if;
  if (p_cursor_en is null) <> (p_cursor_id is null) then
    raise exception 'El cursor necesita su fecha y su id.' using errcode = '22023';
  end if;
  perform public.facturado_exigir_vistas(array['public.pedidos_crm_estado']);

  v_limite := greatest(1, least(coalesce(p_limite, 20), 200));

  with
  -- El período y el asesor acotan todo; el alcance ya viene aplicado y
  -- `p_creado_por` solo estrecha, nunca ensancha. El filtro de estado y el de
  -- diferencias NO tocan los conteos: son la foto del período.
  b as materialized (
    select pb.*
      from public.facturado_pedidos_base(v_alcance, p_desde, p_hasta) pb
     where (p_creado_por is null or pb.creado_por = p_creado_por)
  ),
  pagina as (
    select x.*,
           row_number() over (order by x.creado_en desc, x.borrador_id desc) as rn
      from (
        select b.*
          from b
         where (p_estados is null or cardinality(p_estados) = 0 or b.estado = any (p_estados))
           and (p_con_diferencia is null or (b.productos_con_diferencia > 0) = p_con_diferencia)
           and (p_cursor_en is null or (b.creado_en, b.borrador_id) < (p_cursor_en, p_cursor_id))
         order by b.creado_en desc, b.borrador_id desc
         limit v_limite + 1
      ) x
  )
  select jsonb_build_object(
    'filas', (
      select coalesce(jsonb_agg(p.fila order by p.rn), '[]'::jsonb) from pagina p where p.rn <= v_limite
    ),
    'hay_mas', exists (select 1 from pagina p where p.rn > v_limite),
    'por_estado', (
      select jsonb_build_object(
               'en_espera', count(*) filter (where b.estado = 'en_espera'),
               'por_confirmar', count(*) filter (where b.estado = 'por_confirmar'),
               'facturada', count(*) filter (where b.estado = 'facturada'),
               'descartada', count(*) filter (where b.estado = 'descartada'),
               'error', count(*) filter (where b.estado = 'error'),
               'con_diferencia', count(*) filter (where b.productos_con_diferencia > 0)
             )
        from b
    )
  ) into v_res;

  return v_res;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. facturado_pedido_productos: el pedido frente a lo facturado
-- ---------------------------------------------------------------------------
create or replace function public.facturado_pedido_productos(p_borrador_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set timezone = 'America/Caracas'
set plan_cache_mode = force_custom_plan
as $$
declare
  v_alcance text;
  v_p record;
  v_n integer;
  v_res jsonb;
begin
  v_alcance := public.facturado_alcance();
  perform public.facturado_exigir_vistas(array['public.pedidos_crm_estado', 'public.esperas_crm_productos']);

  -- Un pedido ajeno, uno inexistente y un id nulo dan EL MISMO error y el mismo
  -- texto: la base no revela si el pedido existe.
  select pb.* into v_p
    from public.facturado_pedidos_base(v_alcance, null, null, p_borrador_id) pb
   where pb.borrador_id = p_borrador_id;
  if not found then
    raise exception 'El pedido no existe o no es tuyo.' using errcode = 'P0002';
  end if;

  -- Los renglones de `esperas_crm_productos` se usan SOLO si el pedido está
  -- facturado y trae su número de factura, y se emparejan los DOS números (espera y
  -- factura): SAINT reutiliza números de espera, y un pedido en espera, descartado o
  -- sin factura mostraba los productos de la factura de OTRO (3/12/2026, revisión
  -- del orquestador). En cualquier otro caso —y si esos renglones todavía no llegaron—
  -- salen los ítems del borrador agrupados por código, con nada facturado.
  v_n := 0;
  if v_p.estado = 'facturada' and v_p.factura_numero is not null and v_p.numero_espera is not null then
    select count(*) into v_n
      from public.esperas_crm_productos r
     where r.numero_espera::text = v_p.numero_espera
       and r.factura_numero::text = v_p.factura_numero;
  end if;

  if v_n > 0 then
    select coalesce(jsonb_agg(jsonb_build_object(
             'codigo', x.codigo, 'descripcion', x.descripcion, 'pedido', x.pedido, 'facturado', x.facturado
           ) order by x.codigo), '[]'::jsonb)
      into v_res
      from (
        select r.coditem::text as codigo,
               coalesce(max(r.descripcion::text), r.coditem::text) as descripcion,
               coalesce(sum(r.cantidad_pedida), 0) as pedido,
               coalesce(sum(r.cantidad_facturada), 0) as facturado
          from public.esperas_crm_productos r
         where r.numero_espera::text = v_p.numero_espera
           and r.factura_numero::text = v_p.factura_numero
         group by r.coditem
      ) x;
  else
    select coalesce(jsonb_agg(jsonb_build_object(
             'codigo', x.codigo, 'descripcion', coalesce(x.descripcion, x.codigo), 'pedido', x.pedido,
             -- Facturada sin renglones emparejados: SAINT todavía no los envió, no «0 facturado»
             -- (C3, 3/12/2026). Para un pedido sin facturar, nada facturado sí es 0.
             'facturado', case when v_p.estado = 'facturada' then null::numeric else 0::numeric end
           ) order by x.codigo), '[]'::jsonb)
      into v_res
      from (
        select it.codprod as codigo,
               (select min(pr.name) from public.products pr where pr.saint_code = it.codprod) as descripcion,
               sum(it.cantidad) as pedido
          from jsonb_to_recordset(v_p.items) as it(codprod text, cantidad numeric)
         group by it.codprod
      ) x;
  end if;

  return v_res;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. facturado_alertas: los cuatro tipos, con su conteo y hasta 50 filas
-- ---------------------------------------------------------------------------
create or replace function public.facturado_alertas()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set timezone = 'America/Caracas'
set plan_cache_mode = force_custom_plan
as $$
declare
  v_alcance text;
  v_res jsonb;
begin
  v_alcance := public.facturado_alcance();
  perform public.facturado_exigir_vistas(array['public.pedidos_crm_estado']);

  with
  -- `t` es todo; `b`, lo que el usuario puede ver. Los «ya corregido» se miran
  -- contra `t` porque el reintento pudo ser de otra persona.
  t as materialized (
    select pb.* from public.facturado_pedidos_base('todo') pb
  ),
  b as (
    select t.* from t where v_alcance = 'todo' or t.creado_por = auth.uid()
  ),
  -- Esperando en SAINT más de 24 horas, sin tope de antigüedad.
  a1 as (
    select b.* from b
     where b.estado = 'en_espera'
       and b.creado_en <= now() - interval '24 hours'
  ),
  -- Descartados (30 días) sin que ese pedido se haya facturado por OTRO envío
  -- DESPUÉS del descarte y del mismo origen. `origen_id` es la conversación o el
  -- presupuesto: sin mirar fechas, una venta vieja del mismo chat tapaba para siempre
  -- un descarte nuevo (3/12/2026, revisión del orquestador); y un presupuesto y un
  -- carrito pueden compartir id sin ser el mismo pedido.
  a2 as (
    select b.* from b
     where b.estado = 'descartada'
       and b.creado_en >= now() - interval '30 days'
       and not exists (
         select 1 from t o
          where o.origen_id = b.origen_id
            and o.origen = b.origen
            and o.estado = 'facturada'
            and o.facturada_en > b.creado_en
       )
  ),
  -- Facturados con productos distintos a los pedidos (30 días). La espera de 10 minutos
  -- (las líneas del replicador llegan unos instantes después de la cabecera) ya la aplica
  -- `facturado_pedidos_base`: un `productos_con_diferencia > 0` es siempre de una factura
  -- de más de 10 minutos (C6, 3/12/2026).
  a3 as (
    select b.* from b
     where b.estado = 'facturada'
       and b.productos_con_diferencia > 0
       and b.facturada_en >= now() - interval '30 days'
  ),
  -- Error al crear la espera (30 días) y sin un envío posterior, del mismo origen y
  -- de la misma conversación o presupuesto, que haya salido bien o siga en curso: si
  -- no, la alerta sería por algo corregido.
  a4 as (
    select b.* from b
     where b.estado = 'error'
       and b.creado_en >= now() - interval '30 days'
       and not exists (
         select 1 from t o
          where o.origen_id = b.origen_id
            and o.origen = b.origen
            and o.creado_en > b.creado_en
            and o.estado_borrador in ('creado', 'pendiente', 'procesando')
       )
  )
  select jsonb_build_array(
    jsonb_build_object(
      'tipo', 'en_espera_24h',
      'cuenta', (select count(*) from a1),
      'filas', (select coalesce(jsonb_agg(f.fila order by f.creado_en, f.borrador_id), '[]'::jsonb)
                  from (select x.fila, x.creado_en, x.borrador_id from a1 x order by x.creado_en, x.borrador_id limit 50) f)
    ),
    jsonb_build_object(
      'tipo', 'descartado_sin_factura',
      'cuenta', (select count(*) from a2),
      'filas', (select coalesce(jsonb_agg(f.fila order by f.creado_en, f.borrador_id), '[]'::jsonb)
                  from (select x.fila, x.creado_en, x.borrador_id from a2 x order by x.creado_en, x.borrador_id limit 50) f)
    ),
    jsonb_build_object(
      'tipo', 'productos_distintos',
      'cuenta', (select count(*) from a3),
      'filas', (select coalesce(jsonb_agg(f.fila order by f.creado_en, f.borrador_id), '[]'::jsonb)
                  from (select x.fila, x.creado_en, x.borrador_id from a3 x order by x.creado_en, x.borrador_id limit 50) f)
    ),
    jsonb_build_object(
      'tipo', 'error_al_crear',
      'cuenta', (select count(*) from a4),
      'filas', (select coalesce(jsonb_agg(f.fila order by f.creado_en, f.borrador_id), '[]'::jsonb)
                  from (select x.fila, x.creado_en, x.borrador_id from a4 x order by x.creado_en, x.borrador_id limit 50) f)
    )
  ) into v_res;

  return v_res;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Permisos: las siete a authenticated y service_role; las auxiliares, a nadie
-- ---------------------------------------------------------------------------
revoke execute on function public.facturado_totales(date, date, time without time zone) from public;
revoke execute on function public.facturado_totales(date, date, time without time zone) from anon, authenticated;
grant execute on function public.facturado_totales(date, date, time without time zone) to authenticated, service_role;

revoke execute on function public.facturado_online(date, date) from public;
revoke execute on function public.facturado_online(date, date) from anon, authenticated;
grant execute on function public.facturado_online(date, date) to authenticated, service_role;

revoke execute on function public.facturado_tienda(date, date) from public;
revoke execute on function public.facturado_tienda(date, date) from anon, authenticated;
grant execute on function public.facturado_tienda(date, date) to authenticated, service_role;

revoke execute on function public.facturado_productos(date, date, text, integer) from public;
revoke execute on function public.facturado_productos(date, date, text, integer) from anon, authenticated;
grant execute on function public.facturado_productos(date, date, text, integer) to authenticated, service_role;

revoke execute on function public.facturado_pedidos(date, date, text[], uuid, boolean, integer, timestamptz, uuid) from public;
revoke execute on function public.facturado_pedidos(date, date, text[], uuid, boolean, integer, timestamptz, uuid) from anon, authenticated;
grant execute on function public.facturado_pedidos(date, date, text[], uuid, boolean, integer, timestamptz, uuid) to authenticated, service_role;

revoke execute on function public.facturado_pedido_productos(uuid) from public;
revoke execute on function public.facturado_pedido_productos(uuid) from anon, authenticated;
grant execute on function public.facturado_pedido_productos(uuid) to authenticated, service_role;

revoke execute on function public.facturado_alertas() from public;
revoke execute on function public.facturado_alertas() from anon, authenticated;
grant execute on function public.facturado_alertas() to authenticated, service_role;

-- Auxiliares: solo las ejecutan las siete (su dueño). Sin grant a la API.
revoke execute on function public.facturado_alcance() from public;
revoke execute on function public.facturado_alcance() from anon, authenticated;
revoke execute on function public.facturado_exigir_vistas(text[]) from public;
revoke execute on function public.facturado_exigir_vistas(text[]) from anon, authenticated;
revoke execute on function public.facturado_modulo(text, text) from public;
revoke execute on function public.facturado_modulo(text, text) from anon, authenticated;
revoke execute on function public.facturado_inicio_origen() from public;
revoke execute on function public.facturado_inicio_origen() from anon, authenticated;
revoke execute on function public.facturado_validar_rango(date, date) from public;
revoke execute on function public.facturado_validar_rango(date, date) from anon, authenticated;
revoke execute on function public.facturado_documentos(date, date) from public;
revoke execute on function public.facturado_documentos(date, date) from anon, authenticated;
revoke execute on function public.facturado_pedidos_base(text, date, date, uuid) from public;
revoke execute on function public.facturado_pedidos_base(text, date, date, uuid) from anon, authenticated;
revoke execute on function public.facturado_divisa_sin_iva(numeric, numeric, numeric) from public;
revoke execute on function public.facturado_divisa_sin_iva(numeric, numeric, numeric) from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 10. Autoverificación contra el catálogo real
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
  v_vista text;
  v_rel regclass;
  v_col text;
  v_faltan text;
  v_requeridas jsonb := jsonb_build_object(
    'venta_diaria_detalle', jsonb_build_array('dia', 'origen', 'tipo_facturacion', 'codesta', 'codusua', 'nombre_usuario', 'facturas', 'devoluciones', 'venta_base', 'iva', 'venta_total', 'venta_divisa'),
    'venta_diaria', jsonb_build_array('dia', 'canal', 'venta_base'),
    'ventas_por_producto', jsonb_build_array('dia', 'canal', 'coditem', 'descripcion', 'cantidad_neta', 'venta_neta'),
    'ventas_por_documento', jsonb_build_array('fechae', 'origen', 'tipo_facturacion', 'tipofac', 'codesta', 'codusua', 'monto_neto', 'iva_neto', 'total_neto', 'divisa_neto'),
    'pedidos_crm_estado', jsonb_build_array('borrador_id', 'origen', 'origen_id', 'creado_por', 'creado_en', 'estado_borrador', 'numero_espera', 'estado_espera', 'factura_numero', 'facturada_en', 'facturada_por', 'nombre_facturador', 'factura_monto', 'productos_con_diferencia'),
    'esperas_crm_productos', jsonb_build_array('numero_espera', 'factura_numero', 'coditem', 'descripcion', 'cantidad_pedida', 'cantidad_facturada')
  );
  v_no_estan text[] := array[]::text[];
begin
  -- 10a. Las siete: existen, son definer, anon/PUBLIC no ejecutan, authenticated y
  -- service_role sí.
  foreach f in array array[
    'public.facturado_totales(date,date,time without time zone)',
    'public.facturado_online(date,date)',
    'public.facturado_tienda(date,date)',
    'public.facturado_productos(date,date,text,integer)',
    'public.facturado_pedidos(date,date,text[],uuid,boolean,integer,timestamp with time zone,uuid)',
    'public.facturado_pedido_productos(uuid)',
    'public.facturado_alertas()'
  ]
  loop
    if to_regprocedure(f) is null then
      raise exception '20261203010000: no existe %', f;
    end if;
    if not exists (select 1 from pg_proc where oid = f::regprocedure and prosecdef) then
      raise exception '20261203010000: % debía quedar security definer', f;
    end if;
    if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('public', f, 'EXECUTE') then
      raise exception '20261203010000: anon o PUBLIC pueden ejecutar %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'EXECUTE')
       or not has_function_privilege('service_role', f, 'EXECUTE') then
      raise exception '20261203010000: authenticated y service_role deben poder ejecutar %', f;
    end if;
  end loop;

  -- 10b. Las auxiliares: existen, son invoker y nadie de la API las ejecuta.
  foreach f in array array[
    'public.facturado_alcance()',
    'public.facturado_exigir_vistas(text[])',
    'public.facturado_modulo(text,text)',
    'public.facturado_inicio_origen()',
    'public.facturado_validar_rango(date,date)',
    'public.facturado_documentos(date,date)',
    'public.facturado_pedidos_base(text,date,date,uuid)',
    'public.facturado_divisa_sin_iva(numeric,numeric,numeric)'
  ]
  loop
    if to_regprocedure(f) is null then
      raise exception '20261203010000: no existe %', f;
    end if;
    if exists (select 1 from pg_proc where oid = f::regprocedure and prosecdef) then
      raise exception '20261203010000: % debía quedar security invoker', f;
    end if;
    if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('public', f, 'EXECUTE')
       or has_function_privilege('authenticated', f, 'EXECUTE') then
      raise exception '20261203010000: la API no debe poder ejecutar la auxiliar %', f;
    end if;
  end loop;

  if public.facturado_inicio_origen() <> date '2026-12-03' then
    raise exception '20261203010000: facturado_inicio_origen() debía ser 2026-12-03 y es %', public.facturado_inicio_origen();
  end if;

  -- 10c. Ninguna función del módulo lee la columna de margen de SAINT.
  if exists (
    select 1 from pg_proc
     where pronamespace = 'public'::regnamespace
       and proname like 'facturado\_%'
       and prosrc ~* 'costo'
  ) then
    raise exception '20261203010000: una función facturado_* nombra la columna de margen';
  end if;

  -- 10d. Las vistas de SAINT. Donde no existen (local, CI) solo se avisa: cada
  -- función responde SV001. Donde existen, aborta si falta una columna, si
  -- `postgres` no las lee o si `anon`/`authenticated` sí.
  -- Todo o nada (3/12/2026, revisión del orquestador): sin NINGUNA de las seis
  -- (local, CI) solo se avisa; con ALGUNA y faltando otra, la base del replicador está
  -- a medias o con otros nombres, y las funciones fallarían una por una en producción.
  select coalesce(array_agg(k order by k), array[]::text[]) into v_no_estan
    from jsonb_object_keys(v_requeridas) k
   where to_regclass('public.' || k) is null;
  if cardinality(v_no_estan) > 0 and cardinality(v_no_estan) < (select count(*) from jsonb_object_keys(v_requeridas)) then
    raise exception '20261203010000: existen algunas vistas de SAINT pero faltan: % (¿se corrió completo el script 08 de LiminalReplicant?)', array_to_string(v_no_estan, ', ');
  end if;

  for v_vista in select jsonb_object_keys(v_requeridas) loop
    v_rel := to_regclass('public.' || v_vista);
    if v_rel is null then
      continue;
    end if;
    v_faltan := null;
    for v_col in select jsonb_array_elements_text(v_requeridas -> v_vista) loop
      if not exists (
        select 1 from pg_attribute a
         where a.attrelid = v_rel and a.attname = v_col and a.attnum > 0 and not a.attisdropped
      ) then
        v_faltan := concat_ws(', ', v_faltan, v_col);
      end if;
    end loop;
    if v_faltan is not null then
      raise exception '20261203010000: a la vista % le faltan las columnas: %.%', v_vista, v_faltan,
        case when v_vista = 'ventas_por_documento'
             then ' (esa vista solo la lee facturado_documentos: se corrige ahí, y alcanza con cambiar los nombres de columna de esa función)'
             else '' end;
    end if;
    if not has_table_privilege(current_user, v_rel, 'SELECT') then
      raise exception '20261203010000: % no puede leer public.% (¿se corrió scripts/sql/2026-12-ventas-saint-permisos.sql?)', current_user, v_vista;
    end if;
    if has_table_privilege('anon', v_rel, 'SELECT') or has_table_privilege('authenticated', v_rel, 'SELECT') then
      raise exception '20261203010000: anon o authenticated pueden leer public.%: las ventas de SAINT son solo para las funciones', v_vista;
    end if;
  end loop;

  if to_regclass('public.ventas_por_producto_modulo') is not null then
    if not has_table_privilege(current_user, to_regclass('public.ventas_por_producto_modulo'), 'SELECT') then
      raise warning '20261203010000: % no puede leer public.ventas_por_producto_modulo: los productos por pestaña darán SV002.', current_user;
    end if;
    if has_table_privilege('anon', to_regclass('public.ventas_por_producto_modulo'), 'SELECT')
       or has_table_privilege('authenticated', to_regclass('public.ventas_por_producto_modulo'), 'SELECT') then
      raise exception '20261203010000: anon o authenticated pueden leer public.ventas_por_producto_modulo';
    end if;
  end if;

  -- Las tablas base de SAINT nunca se abren a la API; `esperas_crm_seguimiento` (la vista que
  -- alimenta a las de pedidos) tampoco, si existe: no se exige que exista (3/12/2026).
  for v_vista in select unnest(array['safact', 'saitemfac', 'ssusrs', 'esperas_crm_seguimiento']) loop
    v_rel := to_regclass('public.' || v_vista);
    if v_rel is not null
       and (has_table_privilege('anon', v_rel, 'SELECT') or has_table_privilege('authenticated', v_rel, 'SELECT')) then
      raise exception '20261203010000: anon o authenticated pueden leer public.%', v_vista;
    end if;
  end loop;

  if coalesce(array_length(v_no_estan, 1), 0) > 0 then
    raise notice '20261203010000: faltan en esta base las vistas de SAINT (%); las funciones responderán SV001 hasta que existan.', array_to_string(v_no_estan, ', ');
  end if;

  raise notice '20261203010000: autoverificación de las funciones facturado_* correcta.';
end
$$;

-- Sin esto PostgREST puede seguir sirviendo el esquema cacheado hasta que
-- alguien lo recargue a mano (hallazgo M1, 19/9/2026).
notify pgrst, 'reload schema';
