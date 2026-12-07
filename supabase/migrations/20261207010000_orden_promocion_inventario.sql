-- El campo calculado ordena los mismos productos que ya pagina PostgREST.
-- Aplicar en una transacción: psql -1 -v ON_ERROR_STOP=1 -f <migración>.
set local lock_timeout = '5s';

create function public.inventario_precio_promocion(public.products)
returns numeric
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_recargo constant numeric := 0.16;
  v_cabecera text;
  v_usd numeric;
  v_bs double precision;
  v_bits bigint;
  v_exponente integer;
  v_significando numeric;
  v_divisor numeric;
begin
  if $1.price is null or $1.price <= 0 or $1.price = 'NaN'::numeric then
    return null;
  end if;

  if $1.currency = 'VES' then
    -- El precio fuente tiene dos decimales; con el recargo no cae en medio céntimo.
    return round($1.price * (1 + v_recargo), 2);
  end if;

  -- Reproduce usdConRecargo: en USD se redondea hacia arriba al siguiente décimo.
  v_usd := ceil($1.price::double precision * (1 + v_recargo::double precision) * 10 - 1e-9)::numeric * 0.1;
  -- La página envía su misma tasa. Una cabecera inválida solo afecta el orden
  -- de esa consulta; no determina permisos ni se guarda en la base.
  v_cabecera := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-sbk-inventario-tasa-bcv';
  if v_cabecera is null or v_cabecera !~ '^[0-9]{1,8}(\.[0-9]{1,20})?$' then
    return v_usd;
  end if;
  if v_cabecera::double precision <= 0 then
    return v_usd;
  end if;

  v_bs := v_usd::double precision * v_cabecera::double precision;
  if v_bs < 0.005 then
    return 0;
  end if;

  -- priceInBs usa toFixed(2) sobre el resultado binario. Convertir primero a
  -- numeric puede mover un importe al otro lado del medio céntimo. Los bits
  -- conservan el entero y la potencia de dos exactos antes de redondear.
  v_bits := ('x' || encode(float8send(v_bs), 'hex'))::bit(64)::bigint;
  v_exponente := ((v_bits >> 52) & 2047)::integer - 1075;
  v_significando := (v_bits & 4503599627370495) + 4503599627370496;
  if v_exponente >= 0 then
    return v_significando * (1::bigint << v_exponente);
  end if;
  v_divisor := 1::bigint << -v_exponente;
  return div(200 * v_significando + v_divisor, 2 * v_divisor) * 0.01;
end;
$$;

comment on function public.inventario_precio_promocion(public.products) is
  'Orden de Precio promoción del inventario. Usa la tasa BCV de la consulta para comparar en bolívares; sin tasa conserva la moneda del producto.';

revoke execute on function public.inventario_precio_promocion(public.products) from public;
revoke execute on function public.inventario_precio_promocion(public.products) from anon, authenticated;
grant execute on function public.inventario_precio_promocion(public.products) to authenticated;

do $$
declare
  v_funcion regprocedure := 'public.inventario_precio_promocion(public.products)'::regprocedure;
begin
  if not exists (
    select 1 from pg_proc
    where oid = v_funcion and not prosecdef and provolatile = 's'
      and prorettype = 'numeric'::regtype
  ) or has_function_privilege('anon', v_funcion, 'execute')
    or not has_function_privilege('authenticated', v_funcion, 'execute') then
    raise exception 'El campo de promoción del inventario tiene un contrato o permisos incorrectos';
  end if;
end;
$$;

notify pgrst, 'reload schema';
