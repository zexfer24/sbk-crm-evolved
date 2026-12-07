-- Los casos de redondeo corresponden a precio-venta-paridad.test.ts.
begin;

do $$
declare
  v_caso record;
  v_producto public.products;
  v_obtenido numeric;
begin
  for v_caso in
    select * from (values
      ('VES', 10.35, '40', 12.01),
      ('USD', 5.00, '40', 232.00),
      ('USD', 5.00, '0.025', 0.14),
      ('USD', 2.50, '0.015', 0.04),
      ('USD', 5.00, '0.125', 0.72),
      ('USD', 12.34, null, 14.40),
      ('VES', 10.35, null, 12.01),
      ('USD', 12.34, '0', 14.40),
      ('USD', 12.34, 'NaN', 14.40),
      ('VES', 0, '40', null),
      ('USD', -5, '40', null),
      ('USD', null, '40', null)
    ) as casos(moneda, precio, tasa, esperado)
  loop
    v_producto.currency := v_caso.moneda;
    v_producto.price := v_caso.precio;
    perform set_config('request.headers', jsonb_build_object('x-sbk-inventario-tasa-bcv', v_caso.tasa)::text, true);
    v_obtenido := public.inventario_precio_promocion(v_producto);
    if v_obtenido is distinct from v_caso.esperado then
      raise exception '% % con tasa %: se esperaba %, se obtuvo %',
        v_caso.moneda, v_caso.precio, v_caso.tasa, v_caso.esperado, v_obtenido;
    end if;
  end loop;
end;
$$;

rollback;
