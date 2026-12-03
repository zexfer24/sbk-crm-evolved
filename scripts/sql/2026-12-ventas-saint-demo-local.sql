-- ============================================================================
-- Datos de demostración de «Ventas SAINT» (3/12/2026), plan «Ventas SAINT», V-T3.
-- SOLO PARA LA BASE LOCAL: nunca se corre contra producción ni contra el CI.
--
-- Por qué existe: las vistas de LiminalReplicant (`venta_diaria_detalle`,
-- `ventas_por_documento`, `pedidos_crm_estado`…) solo existen en el VPS; en local
-- las siete funciones `facturado_*` responden SV001 y las pantallas de
-- /ventas-saint dirían «No disponible». Este script arma, con datos INVENTADOS de
-- los últimos 60 días, un sustituto de esas vistas para poder ver las pantallas
-- y validar el jsonb real contra `parse.ts`.
--
-- Cómo corre (como postgres; abre y cierra su propia transacción):
--   docker exec -i supabase_db_Liminal_CRM psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f - < scripts/sql/2026-12-ventas-saint-demo-local.sql
--
-- Cómo se quita (lo hace el MISMO script: al empezar borra lo suyo, así que
-- correrlo dos veces deja una sola copia). Para quitarlo sin volver a cargarlo:
--   docker exec -i supabase_db_Liminal_CRM psql -U postgres -d postgres -v ON_ERROR_STOP=1 -v quitar=1 -f - < scripts/sql/2026-12-ventas-saint-demo-local.sql
-- (con `-v quitar=1` borra todo y no carga nada).
--
-- Qué crea y cómo lo marca (el borrado es exacto, por la marca):
--   · el esquema `vsdemo` con las tablas fuente (documentos, renglones, esperas…);
--   · las vistas `public.venta_diaria_detalle`, `venta_diaria`, `ventas_por_documento`,
--     `ventas_por_producto`, `pedidos_crm_estado`, `esperas_crm_productos`, todas
--     con `comment on view … is 'DEMO-VENTAS-SAINT'`;
--   · `liminal.ventas_cfg()` y `liminal.borrador_de_espera(int)` de mentira, con el
--     mismo comentario (las vistas reales las llaman; las funciones facturado_* las
--     piden en su guarda);
--   · borradores en `liminal.saint_borradores` con apellido 'DEMO-VENTAS-SAINT' y
--     cédula `DEMOVS…`, y las fotos de `public.ventas_saint` que el trigger les
--     escribe (se borran por el id del borrador).
--   NO crea `ventas_por_producto_modulo` a propósito: así se ve el SV002 real
--   («Los productos por pestaña necesitan una vista que LiminalReplicant todavía no
--   tiene») que hoy ve el VPS.
--
-- Con los NOMBRES REALES de las vistas (3/12/2026, confirmados por el VPS el 3/12/2026):
--   · `ventas_por_documento` trae `monto_neto`, `iva_neto`, `total_neto` y `divisa_neto`
--     (ya netos: la devolución viene en negativo), más `codsucu`, `numerod`, `dia`, `canal`…;
--     `venta_diaria` y `venta_diaria_detalle` se DERIVAN de ella como en producción y sí usan
--     `venta_base`, `iva`, `venta_total` y `venta_divisa`.
--   · la divisa es `total / 1200` (la tasa interna de SAINT, no la BCV): trae IVA, y los
--     documentos de «otro» y «sin_clasificar» no tienen IVA, para que la prueba sea real.
--   · los renglones de cada documento SUMAN su base: `ventas_por_producto` cuadra con
--     `venta_diaria` y el ranking de productos se ve en Resumen. La vista real hoy suma
--     las devoluciones en vez de restarlas (SV003) y no se puede mostrar; esta demo
--     representa la vista YA corregida por LiminalReplicant.
--
-- Guarda dura: ABORTA si existe el rol `liminal_replicator` (es una base con el
-- replicador de verdad) o si alguna de esas vistas/funciones ya existe sin la
-- marca (sería la real: no se pisa nunca).
--
-- Qué NO toca: `supabase/seed.sql` (esto jamás va ahí), migraciones, `safact`,
-- `saitemfac`, `ssusrs`. Las vistas se cierran a `anon`/`authenticated` (las
-- funciones facturado_* las leen como postgres, igual que en producción).
-- ============================================================================
\set ON_ERROR_STOP on
\if :{?quitar}
\else
\set quitar 0
\endif

begin;
set local timezone = 'America/Caracas';
set local lock_timeout = '5s';

-- 1. Guarda dura ------------------------------------------------------------
do $$
declare
  v text;
  v_rel regclass;
begin
  if exists (select 1 from pg_roles where rolname = 'liminal_replicator') then
    raise exception 'demo-local: existe el rol liminal_replicator, esta es una base con el replicador real. No se carga la demo.';
  end if;
  foreach v in array array['venta_diaria_detalle', 'venta_diaria', 'ventas_por_documento',
                           'ventas_por_producto', 'pedidos_crm_estado', 'esperas_crm_productos'] loop
    v_rel := to_regclass('public.' || v);
    if v_rel is not null and coalesce(obj_description(v_rel, 'pg_class'), '') <> 'DEMO-VENTAS-SAINT' then
      raise exception 'demo-local: public.% ya existe y no es de la demo: no se pisa.', v;
    end if;
  end loop;
  foreach v in array array['liminal.ventas_cfg()', 'liminal.borrador_de_espera(integer)'] loop
    if to_regprocedure(v) is not null and coalesce(obj_description(to_regprocedure(v), 'pg_proc'), '') <> 'DEMO-VENTAS-SAINT' then
      raise exception 'demo-local: % ya existe y no es de la demo: no se pisa.', v;
    end if;
  end loop;
end;
$$;

-- 2. Borra lo propio (idempotente) -------------------------------------------
drop view if exists public.esperas_crm_productos;
drop view if exists public.pedidos_crm_estado;
drop view if exists public.ventas_por_producto;
drop view if exists public.venta_diaria;
drop view if exists public.venta_diaria_detalle;
drop view if exists public.ventas_por_documento;
drop function if exists liminal.ventas_cfg();
drop function if exists liminal.borrador_de_espera(integer);
drop schema if exists vsdemo cascade;
delete from public.ventas_saint
 where borrador_id in (select id from liminal.saint_borradores where apellido = 'DEMO-VENTAS-SAINT');
delete from liminal.saint_borradores where apellido = 'DEMO-VENTAS-SAINT';

\if :quitar
commit;
\echo 'demo-local: demo de Ventas SAINT quitada.'
\quit
\endif

-- 3. Tablas fuente ------------------------------------------------------------
create schema vsdemo;
comment on schema vsdemo is 'DEMO-VENTAS-SAINT';

create table vsdemo.usuarios (codusua text primary key, nombre text not null);
create table vsdemo.documentos (
  numdoc int primary key,
  fechae timestamp not null,
  tipofac text not null check (tipofac in ('A', 'B')),
  origen text not null,
  tipo_facturacion text not null,
  codesta text not null,
  codusua text not null,
  monto_neto numeric(14, 2) not null,
  iva_neto numeric(14, 2) not null,
  total_neto numeric(14, 2) not null,
  -- `total / 1200` (CON IVA), sin redondear a centavos: así se parece más a `montomex` de SAINT.
  divisa_neto numeric(18, 8) not null
);
create table vsdemo.renglones (
  numdoc int not null,
  coditem text not null,
  descrip text not null,
  cantidad numeric not null,
  venta_neta numeric(14, 2) not null,
  costo numeric(14, 2) not null
);
create table vsdemo.esperas (
  borrador_id uuid primary key,
  numero_espera int,
  estado_espera text not null,
  factura_numero text,
  facturada_en timestamp,
  facturada_por text,
  nombre_facturador text,
  codesta_factura text,
  tipo_facturacion text,
  monto_espera numeric(14, 2),
  factura_monto numeric(14, 2),
  factura_mtototal numeric(14, 2),
  productos_con_diferencia int not null default 0
);
create table vsdemo.espera_renglones (
  codsucu text,
  numero_espera int,
  factura_numero text,
  facturada_por text,
  facturada_en timestamp,
  coditem text,
  descripcion text,
  cantidad_pedida numeric,
  cantidad_facturada numeric,
  precio_facturado numeric,
  total_facturado numeric,
  resultado text
);

-- 4. Datos inventados ----------------------------------------------------------
do $$
declare
  v_ahora timestamp := (now() at time zone 'America/Caracas');
  v_hoy date := v_ahora::date;
  v_prod text[][] := array[
    ['DEMO-V01', 'ACEITE 20W50 4T 1L'], ['DEMO-V02', 'PASTILLAS DE FRENO DELANTERAS'], ['DEMO-V03', 'CADENA 428H 120L'],
    ['DEMO-V04', 'CASCO INTEGRAL NEGRO MATE'], ['DEMO-V05', 'BATERIA 12V 7AH'], ['DEMO-V06', 'BUJIA NGK'],
    ['DEMO-V07', 'CAUCHO 90/90-18 TRASERO'], ['DEMO-V08', 'KIT DE ARRASTRE'], ['DEMO-V09', 'FILTRO DE AIRE'],
    ['DEMO-V10', 'GUAYA DE EMBRAGUE'], ['DEMO-V11', 'LUZ DELANTERA LED'], ['DEMO-V12', 'GUANTES DE CUERO']
  ];
  v_n int := 0;
  v_dia date;
  v_k int;
  v_hora int;
  v_min int;
  v_fecha timestamp;
  v_origen text;
  v_tipo text;
  v_esta text;
  v_user text;
  v_base numeric;
  v_iva numeric;
  v_total numeric;
  v_resto numeric;
  v_sig int;
  v_tipofac text;
  v_i int;
  v_p int;
  v_cant numeric;
  v_prec numeric;
  v_perfil text[];
  -- perfiles: origen, tipo, estación, usuario
  v_perfiles text[][] := array[
    ['crm', 'asesor', 'PC-ASE1', 'ASE01'], ['crm', 'asesor', 'PC-ASE2', 'ASE02'], ['crm', 'asesor', 'PC-ASE3', 'ASE03'],
    ['crm', 'caja', 'CAJA1', 'CAJ01'],
    ['directa', 'caja', 'CAJA1', 'CAJ01'], ['directa', 'caja', 'CAJA2', 'CAJ02'],
    ['directa', 'asesor', 'PC-ASE1', 'ASE01'], ['directa', 'asesor', 'PC-ASE2', 'ASE02'],
    ['directa', 'otro', 'SERVIDOR', 'ADM01'], ['directa', 'sin_clasificar', 'EQUIPO-X', 'ADM01']
  ];
  -- cuántos documentos por perfil por día (laborable)
  v_pesos int[] := array[2, 2, 1, 1, 14, 11, 2, 1, 1, 1];
  v_cuantos int;
begin
  perform setseed(0.42);
  insert into vsdemo.usuarios values
    ('ASE01', 'ANA ASESORA'), ('ASE02', 'BRUNO ASESOR'), ('ASE03', 'CARLA ASESORA'),
    ('CAJ01', 'DIEGO CAJERO'), ('CAJ02', 'ELENA CAJERA'), ('ADM01', 'ADMINISTRACION');

  for v_dia in select d::date from generate_series(v_hoy - 59, v_hoy, interval '1 day') d loop
    -- los domingos casi no se vende
    for v_i in 1 .. array_length(v_perfiles, 1) loop
      v_cuantos := v_pesos[v_i];
      if extract(dow from v_dia) = 0 then v_cuantos := v_cuantos / 4; end if;
      -- ruido de ±30 %
      v_cuantos := greatest(0, round(v_cuantos * (0.7 + random() * 0.6))::int);
      -- el perfil sin clasificar y el de «otro» salen solo algunos días
      if v_i >= 9 and (extract(doy from v_dia)::int % 3) <> 0 then v_cuantos := 0; end if;
      for v_k in 1 .. v_cuantos loop
        v_hora := 8 + floor(random() * 10)::int;
        v_min := floor(random() * 60)::int;
        v_fecha := v_dia + make_interval(hours => v_hora, mins => v_min);
        continue when v_fecha > v_ahora;
        v_n := v_n + 1;
        v_origen := v_perfiles[v_i][1];
        v_tipo := v_perfiles[v_i][2];
        v_esta := v_perfiles[v_i][3];
        v_user := v_perfiles[v_i][4];
        v_base := round((800 + random() * 60000)::numeric, 2);
        -- Los documentos de «otro» y «sin_clasificar» (perfiles 9 y 10) no llevan IVA: la divisa
        -- sin IVA NO se saca dividiendo entre 1,16.
        v_iva := case when v_i >= 9 then 0 else round(v_base * 0.16, 2) end;
        v_total := v_base + v_iva;
        insert into vsdemo.documentos
        values (v_n, v_fecha, 'A', v_origen, v_tipo, v_esta, v_user, v_base, v_iva, v_total, v_total / 1200);
        -- renglones: 1 a 3 productos que suman EXACTAMENTE la base (el último se lleva el resto)
        v_sig := 1 + floor(random() * 3)::int;
        v_resto := v_base;
        for v_p in 1 .. v_sig loop
          v_cant := 1 + floor(random() * 3);
          v_prec := case when v_p = v_sig then v_resto else round(v_base / v_sig, 2) end;
          v_resto := v_resto - v_prec;
          insert into vsdemo.renglones
          values (v_n, v_prod[1 + floor(random() * 12)::int][1], '', v_cant, v_prec, round(v_prec * 0.6, 2));
        end loop;
      end loop;
    end loop;

    -- una devolución cada cuatro días, en caja (monto negativo: viene neto)
    if (extract(doy from v_dia)::int % 4) = 0 then
      v_fecha := v_dia + make_interval(hours => 14, mins => 20);
      if v_fecha <= v_ahora then
        v_n := v_n + 1;
        v_base := round((500 + random() * 8000)::numeric, 2);
        insert into vsdemo.documentos
        values (v_n, v_fecha, 'B', 'directa', 'caja', 'CAJA1', 'CAJ01',
                -v_base, -round(v_base * 0.16, 2), -round(v_base * 1.16, 2), -round(v_base * 1.16, 2) / 1200);
        insert into vsdemo.renglones values (v_n, 'DEMO-V02', '', -1, -v_base, -round(v_base * 0.6, 2));
      end if;
    end if;
  end loop;

  -- la descripción de cada renglón sale de la tabla de productos de la demo
  for v_i in 1 .. 12 loop
    update vsdemo.renglones set descrip = v_prod[v_i][2] where coditem = v_prod[v_i][1];
  end loop;
end;
$$;

-- 5. Las vistas, con la misma forma que las del replicador -----------------------
create view public.ventas_por_documento as
  select '00'::text as codsucu, d.tipofac, d.numdoc::text as numerod, d.fechae, d.fechae::date as dia, d.codusua, d.codesta,
         null::text as codclie,
         case when d.origen = 'crm' or d.tipo_facturacion = 'asesor' then 'online' else 'tienda' end as canal,
         null::text as numero_espera, d.codusua as facturada_por,
         d.monto_neto, d.iva_neto, d.total_neto, d.divisa_neto,
         0::numeric as contado_neto, d.total_neto as credito_neto,
         d.origen, d.tipo_facturacion, u.nombre as nombre_usuario
    from vsdemo.documentos d
    left join vsdemo.usuarios u on u.codusua = d.codusua;

-- Igual que en producción: las dos vistas diarias se derivan de `ventas_por_documento`.
create view public.venta_diaria_detalle as
  select dia, origen, tipo_facturacion, codesta, codusua, nombre_usuario,
         count(*) filter (where tipofac = 'A') as facturas,
         count(*) filter (where tipofac = 'B') as devoluciones,
         sum(monto_neto) as venta_base, sum(iva_neto) as iva, sum(total_neto) as venta_total,
         sum(divisa_neto) as venta_divisa, sum(contado_neto) as contado, sum(credito_neto) as credito
    from public.ventas_por_documento
   group by dia, origen, tipo_facturacion, codesta, codusua, nombre_usuario;

create view public.venta_diaria as
  select dia, canal,
         count(*) filter (where tipofac = 'A') as facturas,
         count(*) filter (where tipofac = 'B') as devoluciones,
         sum(monto_neto) as venta_base, sum(iva_neto) as iva, sum(total_neto) as venta_total,
         sum(divisa_neto) as venta_divisa, sum(contado_neto) as contado, sum(credito_neto) as credito
    from public.ventas_por_documento
   group by dia, canal;

-- Trae `costo_neto` a propósito, como la real: ninguna función facturado_* debe leerla.
create view public.ventas_por_producto as
  select d.fechae::date as dia,
         case when d.origen = 'crm' or d.tipo_facturacion = 'asesor' then 'online' else 'tienda' end as canal,
         r.coditem, max(r.descrip) as descripcion, count(*) as lineas,
         sum(r.cantidad) as cantidad_neta, sum(r.venta_neta) as venta_neta, sum(r.costo) as costo_neto
    from vsdemo.renglones r
    join vsdemo.documentos d on d.numdoc = r.numdoc
   group by d.fechae::date, 2, r.coditem;

-- 6. Funciones de `liminal` de mentira ---------------------------------------------
create function liminal.ventas_cfg() returns int language sql as $$ select 1 $$;
create function liminal.borrador_de_espera(p_numero int) returns uuid language sql as $$ select null::uuid $$;
comment on function liminal.ventas_cfg() is 'DEMO-VENTAS-SAINT';
comment on function liminal.borrador_de_espera(integer) is 'DEMO-VENTAS-SAINT';
revoke execute on function liminal.ventas_cfg() from public;
revoke execute on function liminal.borrador_de_espera(integer) from public;
grant execute on function liminal.ventas_cfg() to postgres;
grant execute on function liminal.borrador_de_espera(integer) to postgres;

-- 7. Pedidos enviados a SAINT (borradores reales de la tabla, esperas de la demo) ------
do $$
declare
  v_ahora timestamptz := now();
  v_agentes uuid[] := array(select id from public.agents order by id);
  v_prod text[][] := array[
    ['DEMO-V01', 'ACEITE 20W50 4T 1L'], ['DEMO-V02', 'PASTILLAS DE FRENO DELANTERAS'], ['DEMO-V03', 'CADENA 428H 120L'],
    ['DEMO-V04', 'CASCO INTEGRAL NEGRO MATE'], ['DEMO-V05', 'BATERIA 12V 7AH'], ['DEMO-V06', 'BUJIA NGK']
  ];
  v_i int;
  v_id uuid;
  v_creado timestamptz;
  v_estado text;
  v_borr text;
  v_items jsonb;
  v_p1 int;
  v_p2 int;
  v_c1 int;
  v_c2 int;
  v_monto numeric;
  v_num int := 880000;
  v_fnum int := 120000;
  v_dif int;
  v_fact_en timestamp;
begin
  if coalesce(array_length(v_agentes, 1), 0) = 0 then
    raise exception 'demo-local: no hay asesores en public.agents (¿se cargó el seed?)';
  end if;
  perform setseed(0.43);
  for v_i in 1 .. 70 loop
    v_creado := v_ahora - make_interval(mins => floor(random() * 30 * 24 * 60)::int);
    v_p1 := 1 + floor(random() * 6)::int;
    v_p2 := 1 + floor(random() * 6)::int;
    v_c1 := 1 + floor(random() * 3)::int;
    v_c2 := 1 + floor(random() * 2)::int;
    v_items := case when v_p1 = v_p2
                    then jsonb_build_array(jsonb_build_object('codprod', v_prod[v_p1][1], 'cantidad', v_c1))
                    else jsonb_build_array(jsonb_build_object('codprod', v_prod[v_p1][1], 'cantidad', v_c1),
                                           jsonb_build_object('codprod', v_prod[v_p2][1], 'cantidad', v_c2)) end;
    v_monto := round((2000 + random() * 50000)::numeric, 2);
    -- reparto de estados; los últimos 3 días no tienen descartados (SAINT los decide tras 10 min)
    v_estado := case
      when v_i % 20 = 0 then 'error'
      when v_i % 10 = 0 then 'sin_espera'
      when v_i % 9 = 0 then 'descartada'
      when v_i % 7 = 0 then 'en_espera'
      else 'facturada' end;
    v_borr := case when v_estado = 'error' then 'error' when v_estado = 'sin_espera' then 'pendiente' else 'creado' end;
    insert into liminal.saint_borradores
      (origen, origen_id, creado_por, cedula_tipo, cedula_numero, nombre, apellido, telefono, items,
       estado, intentos, numero_saint, error, created_at)
    values ('carrito', gen_random_uuid(), v_agentes[1 + (v_i % array_length(v_agentes, 1))], 'V', 'DEMOVS' || lpad(v_i::text, 4, '0'),
            'Cliente ' || v_i, 'DEMO-VENTAS-SAINT', '', v_items,
            v_borr, case when v_borr = 'error' then 3 else 1 end, null,
            case when v_borr = 'error' then 'SAINT rechazó el pedido (demo)' end, v_creado)
    returning id into v_id;

    if v_estado in ('error', 'sin_espera') then
      continue;
    end if;
    v_num := v_num + 1;
    if v_estado = 'en_espera' then
      insert into vsdemo.esperas (borrador_id, numero_espera, estado_espera, monto_espera)
      values (v_id, v_num, 'en_espera', v_monto);
    elsif v_estado = 'descartada' then
      insert into vsdemo.esperas (borrador_id, numero_espera, estado_espera, monto_espera)
      values (v_id, v_num, 'descartada', v_monto);
    else
      v_fnum := v_fnum + 1;
      v_fact_en := (v_creado at time zone 'America/Caracas') + make_interval(mins => 8 + floor(random() * 240)::int);
      -- uno de cada cuatro facturados trae un producto distinto
      v_dif := case when v_i % 4 = 0 then 1 else 0 end;
      insert into vsdemo.esperas
      values (v_id, v_num, 'facturada', 'A' || v_fnum, v_fact_en,
              case when v_i % 2 = 0 then 'CAJ01' else 'ASE01' end,
              case when v_i % 2 = 0 then 'DIEGO CAJERO' else 'ANA ASESORA' end,
              case when v_i % 2 = 0 then 'CAJA1' else 'PC-ASE1' end,
              case when v_i % 2 = 0 then 'caja' else 'asesor' end,
              v_monto, v_monto, round(v_monto * 1.16, 2), v_dif);
      insert into vsdemo.espera_renglones
      values ('00', v_num, 'A' || v_fnum, 'ASE01', v_fact_en, v_prod[v_p1][1], v_prod[v_p1][2], v_c1,
              case when v_dif = 1 then v_c1 + 1 else v_c1 end, round(v_monto / 2, 2), round(v_monto / 2, 2),
              case when v_dif = 1 then 'cantidad_distinta' else 'igual' end);
      if v_p1 <> v_p2 then
        insert into vsdemo.espera_renglones
        values ('00', v_num, 'A' || v_fnum, 'ASE01', v_fact_en, v_prod[v_p2][1], v_prod[v_p2][2], v_c2, v_c2,
                round(v_monto / 2, 2), round(v_monto / 2, 2), 'igual');
      end if;
    end if;
  end loop;
  -- Un pedido en espera de hace 30 horas y uno descartado de hace 4 días: las alertas.
  update liminal.saint_borradores
     set created_at = v_ahora - interval '30 hours'
   where id = (select borrador_id from vsdemo.esperas where estado_espera = 'en_espera' order by numero_espera limit 1);
end;
$$;

create view public.pedidos_crm_estado as
  select b.id as borrador_id, b.origen, b.origen_id, b.creado_por, b.created_at as creado_en, b.estado as estado_borrador,
         coalesce(e.numero_espera::text, b.numero_saint) as numero_espera,
         coalesce(e.estado_espera, 'sin_espera') as estado_espera, e.factura_numero, e.facturada_en,
         e.facturada_por, e.nombre_facturador, e.codesta_factura, e.tipo_facturacion, e.monto_espera, e.factura_monto,
         e.factura_mtototal, coalesce(e.productos_con_diferencia, 0) as productos_con_diferencia
    from liminal.saint_borradores b
    left join vsdemo.esperas e on e.borrador_id = b.id
   where b.apellido = 'DEMO-VENTAS-SAINT';

create view public.esperas_crm_productos as
  select r.codsucu, r.numero_espera, r.factura_numero, r.facturada_por, r.facturada_en, r.coditem, r.descripcion,
         r.cantidad_pedida, r.cantidad_facturada, r.precio_facturado, r.total_facturado, r.resultado
    from vsdemo.espera_renglones r;

-- 8. Marcas y permisos ---------------------------------------------------------------
comment on view public.ventas_por_documento is 'DEMO-VENTAS-SAINT';
comment on view public.venta_diaria_detalle is 'DEMO-VENTAS-SAINT';
comment on view public.venta_diaria is 'DEMO-VENTAS-SAINT';
comment on view public.ventas_por_producto is 'DEMO-VENTAS-SAINT';
comment on view public.pedidos_crm_estado is 'DEMO-VENTAS-SAINT';
comment on view public.esperas_crm_productos is 'DEMO-VENTAS-SAINT';

-- Los privilegios por defecto de Supabase le darían ALL a anon/authenticated a toda
-- vista nueva de `public`: las vistas reales están cerradas, y la migración aborta si
-- estas no lo están.
revoke all on public.ventas_por_documento, public.venta_diaria_detalle, public.venta_diaria,
              public.ventas_por_producto, public.pedidos_crm_estado, public.esperas_crm_productos
  from public, anon, authenticated, service_role;
revoke all on all tables in schema vsdemo from public, anon, authenticated, service_role;
revoke all on schema vsdemo from public, anon, authenticated, service_role;

do $$
declare
  v_docs int;
  v_ped int;
begin
  select count(*) into v_docs from public.ventas_por_documento;
  select count(*) into v_ped from public.pedidos_crm_estado;
  if has_table_privilege('anon', 'public.venta_diaria_detalle', 'SELECT')
     or has_table_privilege('authenticated', 'public.venta_diaria_detalle', 'SELECT') then
    raise exception 'demo-local: las vistas demo quedaron abiertas a la API';
  end if;
  raise notice 'demo-local: % documentos y % pedidos de demostración cargados.', v_docs, v_ped;
end;
$$;

commit;
