-- Contrato con firmas simuladas de GoTrue y filas reales de auth.sessions.
-- Las edades se fijan en las filas para evitar esperas y no quedan al terminar.
begin;

insert into auth.users (id, email) values
  ('e1320000-0000-0000-0000-000000000001', 'inactividad-asesor@example.invalid'),
  ('e1320000-0000-0000-0000-000000000002', 'inactividad-seguridad@example.invalid'),
  ('e1320000-0000-0000-0000-000000000003', 'inactividad-caja@example.invalid');
update public.agents set role = 'seguridad' where id = 'e1320000-0000-0000-0000-000000000002';
update public.agents set role = 'caja' where id = 'e1320000-0000-0000-0000-000000000003';

insert into auth.sessions (id, user_id, created_at, updated_at) values
  ('e1320000-0000-0000-0000-000000000011', 'e1320000-0000-0000-0000-000000000001', now() - interval '3 hours', now()),
  ('e1320000-0000-0000-0000-000000000012', 'e1320000-0000-0000-0000-000000000001', now() - interval '29 minutes', now()),
  ('e1320000-0000-0000-0000-000000000013', 'e1320000-0000-0000-0000-000000000002', now(), now()),
  ('e1320000-0000-0000-0000-000000000014', 'e1320000-0000-0000-0000-000000000003', now() - interval '31 minutes', now()),
  ('e1320000-0000-0000-0000-000000000015', 'e1320000-0000-0000-0000-000000000001', now() - interval '31 minutes', now());

create function pg_temp.como(p_usuario uuid, p_sesion uuid, p_totp_horas integer default null)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_usuario, 'session_id', p_sesion, 'role', 'authenticated',
    'iat', extract(epoch from now())::bigint,
    'exp', extract(epoch from now() + interval '1 hour')::bigint,
    'aal', case when p_totp_horas is null then 'aal1' else 'aal2' end,
    'amr', jsonb_build_array(jsonb_build_object('method', 'totp',
      'timestamp', extract(epoch from now() - make_interval(hours => p_totp_horas))::bigint))
  )::text, true);
  perform set_config('sbk.acceso_clave', '', true);
  perform set_config('sbk.acceso_valor', '', true);
end;
$$;

create function pg_temp.verificar(condicion boolean, descripcion text)
returns void
language plpgsql
as $$
begin
  if condicion is distinct from true then
    raise exception 'Inactividad: %', descripcion;
  end if;
end;
$$;

-- La migración concede la ventana inicial a una sesión ya abierta.
set local role authenticated;
select pg_temp.como('e1320000-0000-0000-0000-000000000001', 'e1320000-0000-0000-0000-000000000011');
select pg_temp.verificar((public.acceso_inactividad() ->> 'vencida')::boolean = false,
  'Una sesión anterior a la migración tiene la ventana inicial');
reset role;

-- Desde aquí se simula que la política lleva un día desplegada.
update public.acceso_config set inactividad_desde = now() - interval '1 day' where id = 1;

set local role authenticated;
select pg_temp.verificar(
  (public.acceso_inactividad() ->> 'vencida')::boolean
  and (public.acceso_inactividad(true) ->> 'vencida')::boolean
  and not public.acceso_ok() and not public.is_agent()
  and (public.estado_de_acceso() ->> 'motivo') = 'sesion_inactiva',
  'Renovación de Auth y actividad posterior al vencimiento no reabren una sesión');
select pg_temp.como('e1320000-0000-0000-0000-000000000001', 'e1320000-0000-0000-0000-000000000012');

do $$
declare
  v_vence timestamptz;
  v_renovada jsonb;
begin
  v_vence := (public.acceso_inactividad() ->> 'vence_en')::timestamptz;
  perform pg_temp.verificar(v_vence = now() + interval '1 minute',
    'Una consulta pasiva conserva el vencimiento calculado desde el login');
  v_renovada := public.acceso_inactividad(true);
  perform pg_temp.verificar((v_renovada ->> 'vence_en')::timestamptz =
    (v_renovada ->> 'ahora')::timestamptz + interval '30 minutes',
    'Solo una interacción agrega otros treinta minutos desde su registro');
  perform pg_temp.verificar((public.acceso_inactividad(false) ->> 'vence_en') = (v_renovada ->> 'vence_en'),
    'La siguiente lectura pasiva conserva el vencimiento compartido de la sesión');
  begin
    perform public.acceso_cambiar_inactividad(40);
    raise exception 'Un asesor cambió el plazo';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

select pg_temp.como('e1320000-0000-0000-0000-000000000001', 'e1320000-0000-0000-0000-000000000013');
do $$
begin
  begin
    perform public.acceso_inactividad(true);
    raise exception 'Se registró actividad en una sesión ajena';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

select pg_temp.como('e1320000-0000-0000-0000-000000000002', 'e1320000-0000-0000-0000-000000000013', 13);
do $$
begin
  begin
    perform public.acceso_cambiar_inactividad(40);
    raise exception 'Se aceptó un código TOTP antiguo';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

select pg_temp.como('e1320000-0000-0000-0000-000000000002', 'e1320000-0000-0000-0000-000000000013', 0);
do $$
begin
  begin
    perform public.acceso_cambiar_inactividad(0);
    raise exception 'Se aceptó un plazo fuera del rango';
  exception when invalid_parameter_value then
    null;
  end;
  perform pg_temp.verificar((public.acceso_panel() ->> 'inactividad_minutos')::int = 30,
    'Seguridad ve el valor inicial');
  perform pg_temp.verificar((public.acceso_cambiar_inactividad(40) ->> 'minutos')::int = 40,
    'Seguridad con TOTP vigente cambia el plazo');
  perform pg_temp.verificar((public.acceso_panel() ->> 'inactividad_minutos')::int = 40,
    'El panel refleja el plazo guardado');
end;
$$;

select pg_temp.como('e1320000-0000-0000-0000-000000000001', 'e1320000-0000-0000-0000-000000000015');
select pg_temp.verificar((public.acceso_inactividad(true) ->> 'vencida')::boolean,
  'Aumentar el plazo no revive una sesión ya vencida aunque ninguna pestaña la haya consultado');
select pg_temp.como('e1320000-0000-0000-0000-000000000003', 'e1320000-0000-0000-0000-000000000014');
select pg_temp.verificar(not public.can_read_inventory() and (public.estado_de_acceso() ->> 'motivo') = 'sesion_inactiva',
  'Caja tampoco recupera acceso al ampliar el plazo');

reset role;
select pg_temp.verificar(exists (
  select 1 from public.acceso_eventos where actor = 'e1320000-0000-0000-0000-000000000002'
    and accion = 'inactividad_cambiar' and detalle = '{"antes":30,"minutos":40}'::jsonb
), 'El cambio de plazo queda auditado');
delete from auth.sessions where id = 'e1320000-0000-0000-0000-000000000015';

set local role authenticated;
select pg_temp.como('e1320000-0000-0000-0000-000000000001', 'e1320000-0000-0000-0000-000000000015');
select pg_temp.verificar(not public.is_agent() and (public.estado_de_acceso() ->> 'motivo') = 'sesion_cerrada',
  'El JWT de una sesión borrada por Auth sigue cerrado');

-- Acortar aplica a la última actividad existente, inclusive otra pestaña.
select pg_temp.como('e1320000-0000-0000-0000-000000000002', 'e1320000-0000-0000-0000-000000000013', 0);
select public.acceso_cambiar_inactividad(1);
reset role;
update public.acceso_inactividad_sesiones set ultima_actividad_en = now() - interval '2 minutes'
where session_id = 'e1320000-0000-0000-0000-000000000012';
set local role authenticated;
select pg_temp.como('e1320000-0000-0000-0000-000000000001', 'e1320000-0000-0000-0000-000000000012');
select pg_temp.verificar(not public.is_agent() and (public.acceso_inactividad() ->> 'vencida')::boolean,
  'Reducir el plazo surte efecto durante una sesión en curso');

reset role;
update auth.sessions set created_at = now() - interval '3 minutes'
where id = 'e1320000-0000-0000-0000-000000000013';
set local role authenticated;
select pg_temp.como('e1320000-0000-0000-0000-000000000002', 'e1320000-0000-0000-0000-000000000013', 0);
select pg_temp.verificar(not public.es_seguridad() and
  not exists (select 1 from public.agents where id = 'e1320000-0000-0000-0000-000000000002'),
  'Seguridad pierde acceso al panel y a su fila aunque tenga TOTP vigente');

reset role;
set local role anon;
do $$
begin
  begin
    perform public.acceso_inactividad(false);
    raise exception 'Anónimo leyó el estado de una sesión';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

rollback;
