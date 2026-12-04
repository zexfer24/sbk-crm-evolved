-- ============================================================================
-- Permisos de las vistas de SAINT para las funciones `facturado_*` (3/12/2026),
-- plan «Ventas SAINT», V-T3. SE CORRE EN EL VPS, ANTES de aplicar la migración
-- 20261203010000_ventas_saint_facturado.sql, por el dueño de las vistas o un
-- superusuario (las vistas son de LiminalReplicant; la migración corre como
-- `postgres` y NO otorga nada sobre objetos ajenos a propósito).
--
--   psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f scripts/sql/2026-12-ventas-saint-permisos.sql
--
-- Qué hace (es idempotente: correrlo dos veces deja lo mismo):
--   1. Aborta nombrando lo que falte: el esquema `liminal`, sus dos funciones
--      (`ventas_cfg`, `borrador_de_espera`) o cualquiera de las seis vistas que
--      usan las funciones (`venta_diaria_detalle`, `venta_diaria`,
--      `ventas_por_documento`, `ventas_por_producto`, `pedidos_crm_estado`,
--      `esperas_crm_productos`).
--   2. Le da a `postgres` (el rol con el que corren las funciones, que son
--      `security definer`) USAGE sobre `liminal`, SELECT sobre esas vistas y
--      EXECUTE sobre TODAS las sobrecargas de las dos funciones de `liminal`.
--   3. Les quita todo a `public`, `anon` y `authenticated` sobre esas vistas
--      y sobre `safact`, `saitemfac`, `ssusrs` y `esperas_crm_seguimiento` (las que
--      existan): quien las lea
--      ve TODAS las ventas y sus márgenes. El CRM las lee solo por las funciones.
--      `ventas_por_producto_modulo` (la que se le pide a LiminalReplicant para los
--      productos por pestaña) se trata igual si ya existe; si no, se avisa.
--   4. Verifica el resultado y lanza una excepción si `anon`/`authenticated`
--      siguen leyendo algo o si `postgres` no lee todo.
--
-- Hallazgo del 3/12/2026 (al probarlo contra la base local): `postgres` es
-- miembro de `pg_read_all_data` en Supabase, así que `has_table_privilege(
-- 'postgres', vista, 'SELECT')` y el USAGE de `liminal` dan `true` aunque
-- nadie los haya otorgado. Lo que SÍ puede faltar de verdad es el EXECUTE de
-- las funciones de `liminal` (no lo cubre esa membresía). Los grants de abajo
-- se hacen igual: no cuestan nada y mantienen el script correcto en una base
-- sin esa membresía.
--
-- Cuidado: volver a correr `vps_2` o el script 08 de LiminalReplicant devuelve
-- el SELECT a `authenticated`. Si se hace, hay que correr este script otra vez
-- (la migración 20261203010000 y `scripts/sql/2026-12-ventas-saint-verificacion.sql`
-- lo detectan).
-- ============================================================================
\set ON_ERROR_STOP on

do $$
declare
  v_vistas text[] := array['venta_diaria_detalle', 'venta_diaria', 'ventas_por_documento',
                           'ventas_por_producto', 'pedidos_crm_estado', 'esperas_crm_productos'];
  v_opcionales text[] := array['ventas_por_producto_modulo'];
  -- `esperas_crm_seguimiento` (la vista que alimenta a las dos de pedidos) quedó fuera del
  -- cierre en la primera versión (3/12/2026, revisión de seguridad): se cierra igual que las
  -- tablas base, SI existe. No se exige que exista y `postgres` no necesita leerla.
  v_tablas text[] := array['safact', 'saitemfac', 'ssusrs', 'esperas_crm_seguimiento'];
  v_n text;
  v_rel regclass;
  v_fun text;
  v_oid oid;
  v_hay boolean;
  v_total int := 0;
begin
  -- 1. Lo que tiene que existir ----------------------------------------------
  if to_regnamespace('liminal') is null then
    raise exception 'permisos: no existe el esquema liminal (¿está instalado LiminalReplicant?)';
  end if;
  foreach v_fun in array array['ventas_cfg', 'borrador_de_espera'] loop
    if not exists (select 1 from pg_proc p where p.pronamespace = 'liminal'::regnamespace and p.proname = v_fun) then
      raise exception 'permisos: no existe liminal.% (¿se corrió el script 08 de LiminalReplicant?)', v_fun;
    end if;
  end loop;
  foreach v_n in array v_vistas loop
    if to_regclass('public.' || v_n) is null then
      raise exception 'permisos: no existe public.% (¿se corrió el script 08 de LiminalReplicant?)', v_n;
    end if;
  end loop;

  -- 2. Lo que necesita `postgres` ----------------------------------------------
  execute 'grant usage on schema liminal to postgres';
  foreach v_n in array v_vistas loop
    execute format('grant select on public.%I to postgres', v_n);
  end loop;
  foreach v_n in array v_opcionales loop
    if to_regclass('public.' || v_n) is not null then
      execute format('grant select on public.%I to postgres', v_n);
    else
      raise notice 'permisos: public.% todavía no existe (los productos por pestaña darán SV002 hasta que LiminalReplicant la publique).', v_n;
    end if;
  end loop;
  foreach v_fun in array array['ventas_cfg', 'borrador_de_espera'] loop
    for v_oid in select p.oid from pg_proc p where p.pronamespace = 'liminal'::regnamespace and p.proname = v_fun loop
      execute format('grant execute on function %s to postgres', v_oid::regprocedure);
    end loop;
  end loop;

  -- 3. Lo que NO puede ver la API -------------------------------------------------
  foreach v_n in array v_vistas || v_opcionales loop
    v_rel := to_regclass('public.' || v_n);
    if v_rel is not null then
      execute format('revoke all on public.%I from public, anon, authenticated', v_n);
    end if;
  end loop;
  foreach v_n in array v_tablas loop
    v_rel := to_regclass('public.' || v_n);
    if v_rel is not null then
      execute format('revoke all on public.%I from public, anon, authenticated', v_n);
    end if;
  end loop;

  -- 4. Comprobación final ------------------------------------------------------------
  foreach v_n in array v_vistas || v_opcionales || v_tablas loop
    v_rel := to_regclass('public.' || v_n);
    continue when v_rel is null;
    v_total := v_total + 1;
    if has_table_privilege('anon', v_rel, 'SELECT') or has_table_privilege('authenticated', v_rel, 'SELECT') then
      raise exception 'permisos: public.% sigue abierta a anon o authenticated', v_n;
    end if;
    if v_n = any (v_vistas || v_opcionales) and not has_table_privilege('postgres', v_rel, 'SELECT') then
      raise exception 'permisos: postgres no puede leer public.%', v_n;
    end if;
  end loop;
  if not has_schema_privilege('postgres', 'liminal', 'USAGE') then
    raise exception 'permisos: postgres no tiene USAGE sobre liminal';
  end if;
  foreach v_fun in array array['ventas_cfg', 'borrador_de_espera'] loop
    v_hay := false;
    for v_oid in select p.oid from pg_proc p where p.pronamespace = 'liminal'::regnamespace and p.proname = v_fun loop
      v_hay := true;
      if not has_function_privilege('postgres', v_oid, 'EXECUTE') then
        raise exception 'permisos: postgres no puede ejecutar %', v_oid::regprocedure;
      end if;
    end loop;
    if not v_hay then
      raise exception 'permisos: desapareció liminal.%', v_fun;
    end if;
  end loop;
  raise notice 'permisos: listo. % objetos revisados; anon y authenticated no leen ninguno, postgres sí.', v_total;
end;
$$;
