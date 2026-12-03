-- ============================================================================
-- Apagar la exigencia de equipo autorizado (2/12/2026, plan "El CRM solo abre
-- en las computadoras del negocio", T1, decisión D11: la salida de emergencia).
--
-- CUÁNDO: si la exigencia está encendida y el negocio no puede entrar porque
-- la exigencia en sí estorba (se perdió el único equipo aprobado, la cuenta de
-- seguridad no responde). Apagarla devuelve el acceso de las cuentas NO
-- bloqueadas a lo de antes de la migración; no borra equipos, sesiones ni
-- historial, y volver a encenderla es `acceso_exigir(true)` desde /seguridad.
--
-- QUÉ NO CUBRE: un error del PROPIO mecanismo. Este script solo pone
-- `exigir = false`; las puertas (`is_agent()`, `is_supervisor_or_admin()`,
-- `can_read_inventory()`) siguen llamando a `acceso_rol()`/`acceso_ok()`/
-- `acceso_token_cerrado()`, y los triggers de `auth.users` siguen puestos. Si
-- el CRM da error (o va lento) con la exigencia ya apagada, o cambiar una
-- contraseña falla por el trigger, hay que usar `scripts/sql/acceso-revertir.sql`,
-- que devuelve las puertas, las políticas y los triggers a su forma anterior.
--
-- CÓMO: lo corre el Claude del VPS como `postgres`, a mano:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 \
--     -f - < scripts/sql/acceso-apagar.sql
--
-- QUÉ HACE: en una transacción, (1) pone `acceso_config.exigir = false`,
-- (2) deja la fila `exigir_apagar` en `acceso_eventos` con `via =
-- 'script_servidor'` (sin `actor`: no hay sesión de nadie) y (3) imprime el
-- estado resultante. Idempotente: con la exigencia ya apagada solo deja el
-- evento y el estado.
--
-- NO desbloquea cuentas bloqueadas (D6): una cuenta bloqueada sigue sin
-- entrar con la exigencia apagada; se desbloquea desde /seguridad o con
-- `delete from public.acceso_cuentas_bloqueadas where agent_id = '<id>'`.
-- ============================================================================

begin;

do $$
declare
  v_antes boolean;
begin
  select exigir into v_antes from public.acceso_config where id = 1;
  if v_antes is null then
    raise exception 'public.acceso_config no tiene su fila única: ¿se aplicó la migración 20261202010000?';
  end if;

  update public.acceso_config
     set exigir = false, cambiado_en = now(), cambiado_por = null
   where id = 1;

  insert into public.acceso_eventos (actor, accion, detalle)
  values (null, 'exigir_apagar', jsonb_build_object('antes', v_antes, 'via', 'script_servidor'));

  raise notice 'Exigencia de equipo autorizado APAGADA (antes: %).', v_antes;
end $$;

-- Estado resultante.
select exigir, cambiado_en, cambiado_por from public.acceso_config where id = 1;
select count(*) filter (where estado = 'aprobado') as equipos_aprobados,
       count(*) filter (where estado = 'pendiente') as equipos_pendientes,
       count(*) filter (where estado = 'revocado') as equipos_revocados
  from public.acceso_equipos;
select count(*) as cuentas_bloqueadas from public.acceso_cuentas_bloqueadas;
select en, accion, detalle from public.acceso_eventos order by id desc limit 5;

commit;
