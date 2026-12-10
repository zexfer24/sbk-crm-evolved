-- Contratos del buzón mixto. Los datos de prueba se revierten al terminar.
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('f6f6f6f6-0000-0000-0000-000000000001', 'agente-instagram@sbk.test', '{"display_name":"Agente Instagram"}');

set local role service_role;

insert into public.instagram_channels (id, instagram_account_id, label, status) values
  ('f6f6f6f6-0000-0000-0000-000000000010', '1001001001001', 'Instagram SBK', 'connected'),
  ('f6f6f6f6-0000-0000-0000-000000000020', '1001001001002', 'Instagram alterno', 'connected'),
  ('f6f6f6f6-0000-0000-0000-000000000030', '1001001001003', 'Instagram desconectado', 'disconnected');

do $$
declare
  v_fecha timestamptz := now() - interval '20 minutes';
  v_canal uuid := 'f6f6f6f6-0000-0000-0000-000000000010';
  v_agente uuid := 'f6f6f6f6-0000-0000-0000-000000000001';
  v_contacto uuid;
  v_conversacion uuid;
  v_entrante uuid;
  v_eco uuid;
  v_reintento uuid;
begin
  if public.instagram_registrar_mensaje(
    '1001001001003', '888000', 'ignorado', v_fecha, 'Hola', 'text', null, false
  ) is not null or public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'eco-sin-conversacion', v_fecha, 'Hola', 'text', null, true
  ) is not null then
    raise exception 'Un canal desconectado o un eco sin hilo creó un mensaje';
  end if;

  v_entrante := public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'mid-cliente', v_fecha, 'Necesito una caperuza volcánica', 'text',
    null, false, 'Cliente Instagram', 'cliente.sbktest'
  );
  v_reintento := public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'mid-cliente', v_fecha, 'Necesito una caperuza volcánica', 'text', null, false
  );
  if v_entrante is null or v_reintento is distinct from v_entrante then
    raise exception 'Reentregar un DM debe confirmar la misma fila';
  end if;

  select id into strict v_contacto from public.contacts
    where instagram_channel_id = v_canal and instagram_scoped_id = '888000'
      and phone_number is null and instagram_username = 'cliente.sbktest';
  select id into strict v_conversacion from public.conversations
    where contact_id = v_contacto and instagram_channel_id = v_canal
      and whatsapp_channel_id is null and not ai_enabled
      and awaiting_reply and unread_count = 1;

  if (select count(*) from public.conversation_handoffs
      where conversation_id = v_conversacion and to_kind = 'unassigned') <> 1
  then
    raise exception 'El DM pendiente necesita un traspaso sin duplicarlo en reentregas';
  end if;

  insert into public.messages (conversation_id, direction, sender_type, is_internal_note, content)
  values (v_conversacion, 'outbound', 'agent', true, 'Nota privada');
  update public.conversations set ai_enabled = true where id = v_conversacion;
  if not exists (select from public.conversations where id = v_conversacion and awaiting_reply and not ai_enabled) then
    raise exception 'Una nota no debe apagar el pendiente ni una reactivación habilitar Seba';
  end if;

  v_eco := public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'mid-salida', v_fecha + interval '1 minute', '¿Cuál modelo?', 'text', null, true
  );
  v_reintento := public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'mid-salida', v_fecha + interval '1 minute', '¿Cuál modelo?', 'text', null, true,
    p_agente_id => v_agente, p_conversation_id => v_conversacion
  );
  if v_eco is null or v_reintento is distinct from v_eco
    or (select sender_agent_id from public.messages where id = v_eco) is distinct from v_agente
    or exists (select from public.conversations where id = v_conversacion and awaiting_reply)
  then
    raise exception 'El eco y la confirmación del CRM deben ser la misma respuesta real y quedar atribuidos';
  end if;

  perform public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'mid-fuera-de-orden', v_fecha - interval '1 minute',
    'Caperuza volcánica de ayer', 'text', null, false
  );
  if not exists (
    select from public.conversations where id = v_conversacion and not awaiting_reply
      and last_customer_message_at = v_fecha and last_message_preview = '¿Cuál modelo?'
  ) then
    raise exception 'Una entrega tardía cambió la ventana, el preview o el pendiente';
  end if;

  update public.conversations set status = 'closed' where id = v_conversacion;
  perform public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'mid-salida', v_fecha + interval '1 minute', '¿Cuál modelo?', 'text', null, true
  );
  if (select status from public.conversations where id = v_conversacion) <> 'closed' then
    raise exception 'Un eco repetido reabrió la conversación';
  end if;
  perform public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'mid-cliente', v_fecha, 'Necesito una caperuza volcánica', 'text', null, false
  );
  if (select status from public.conversations where id = v_conversacion) <> 'closed' then
    raise exception 'La reentrega del cliente reabrió la conversación';
  end if;

  perform public.instagram_registrar_mensaje(
    '1001001001001', '888000', 'mid-regreso', v_fecha + interval '2 minutes',
    'Caperuza volcánica para la 200', 'text', null, false
  );
  if not exists (
    select from public.conversations where id = v_conversacion and status = 'open'
      and awaiting_reply and not ai_enabled
  ) or not exists (
    select from public.conversation_handoffs
    where conversation_id = v_conversacion and reason = 'reabierta_por_cliente' and to_kind = 'unassigned'
  ) then
    raise exception 'El DM posterior al cierre debe volver a la bandeja de atención humana';
  end if;

  perform public.instagram_registrar_mensaje(
    '1001001001002', '888000', 'mid-cliente', v_fecha + interval '3 minutes',
    'Escribo desde otro buzón', 'text', null, false
  );
  if (select count(*) from public.contacts where instagram_scoped_id = '888000') <> 2 then
    raise exception 'El mismo id externo no corresponde al mismo contacto entre cuentas';
  end if;

  begin
    insert into public.conversations (contact_id, instagram_channel_id)
    values (v_contacto, 'f6f6f6f6-0000-0000-0000-000000000020');
    raise exception 'Se permitió crear un hilo con un contacto de otra cuenta';
  exception when check_violation then
    null;
  end;
end;
$$;

-- Un hilo de WhatsApp más reciente comparte término con Instagram. El
-- buscador por canal lo elimina antes de aplicar su límite.
insert into public.whatsapp_channels (id, label, phone_number)
values ('f6f6f6f6-0000-0000-0000-000000000050', 'WhatsApp de prueba', '+580000610000');
insert into public.contacts (id, phone_number)
values ('f6f6f6f6-0000-0000-0000-000000000060', '+580000610001');
insert into public.conversations (id, contact_id, whatsapp_channel_id)
values ('f6f6f6f6-0000-0000-0000-000000000070', 'f6f6f6f6-0000-0000-0000-000000000060', 'f6f6f6f6-0000-0000-0000-000000000050');
insert into public.messages (conversation_id, direction, sender_type, content, whatsapp_message_id)
values ('f6f6f6f6-0000-0000-0000-000000000070', 'inbound', 'customer', 'Caperuza volcanica por WhatsApp', 'wamid.prueba-instagram');

reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = 'f6f6f6f6-0000-0000-0000-000000000001';

do $$
declare
  v_whatsapp uuid := 'f6f6f6f6-0000-0000-0000-000000000070';
begin
  if not exists (select from public.instagram_channels where instagram_account_id = '1001001001001')
    or not exists (select from public.conversations where id = v_whatsapp and ai_enabled and awaiting_reply)
  then
    raise exception 'El asesor debe leer el canal y el hilo de WhatsApp debe conservar su comportamiento';
  end if;

  if not exists (
    select from public.search_conversations_by_message('caperuza volcanica', 1, 'instagram') b
      join public.conversations c on c.id = b.conversation_id where c.instagram_channel_id is not null
  ) or (select conversation_id from public.search_conversations_by_message('caperuza volcanica', 1, 'whatsapp')) is distinct from v_whatsapp
    or (select conversation_id from public.search_conversations_by_message('caperuza volcanica', 1)) is distinct from v_whatsapp
  then
    raise exception 'La búsqueda debe recortar después de elegir el canal y conservar la llamada anterior';
  end if;

  begin
    perform public.instagram_registrar_mensaje(
      '1001001001001', '888000', 'mid-no-autorizado', now(), 'No se debe aceptar', 'text', null, false
    );
    raise exception 'El navegador pudo invocar el ingreso de Instagram';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

set local "request.jwt.claim.sub" = 'f6f6f6f6-0000-0000-0000-000000000002';

do $$
begin
  if exists (select from public.instagram_channels)
    or exists (select from public.search_conversations_by_message('caperuza volcanica', 1, 'instagram'))
  then
    raise exception 'Una sesión ajena al equipo pudo leer el buzón de Instagram';
  end if;
end;
$$;

rollback;
\echo 'instagram_buzon.sql: todas las aserciones pasaron.'
