-- Instagram Direct comparte contactos, conversaciones y mensajes con la bandeja.
-- Aplicar con psql -1 -v ON_ERROR_STOP=1. Los cambios de canal son atómicos.
begin;

set local lock_timeout = '5s';

do $$
begin
  if current_setting('lock_timeout') in ('0', '0ms') then
    raise exception 'Aplicar esta migración dentro de una transacción con lock_timeout activo';
  end if;
end $$;

lock table public.messages, public.conversations, public.contacts in access exclusive mode;

create table public.instagram_channels (
  id uuid primary key default gen_random_uuid(),
  instagram_account_id text not null unique check (btrim(instagram_account_id) <> ''),
  label text not null check (btrim(label) <> ''),
  username text,
  status text not null default 'pending' check (status in ('pending', 'connected', 'disconnected'))
);

alter table public.instagram_channels enable row level security;

revoke all on table public.instagram_channels from public, anon, authenticated, service_role;
grant select on table public.instagram_channels to authenticated;
grant select, insert, update, delete on table public.instagram_channels to service_role;

create policy instagram_channels_lectura on public.instagram_channels
  for select to authenticated using (public.is_agent());

alter table public.contacts
  alter column phone_number drop not null,
  add column instagram_channel_id uuid references public.instagram_channels(id),
  add column instagram_scoped_id text,
  add column instagram_username text,
  add constraint contacts_instagram_identidad check (
    (instagram_channel_id is null and instagram_scoped_id is null and instagram_username is null and phone_number is not null)
    or (instagram_channel_id is not null and instagram_scoped_id is not null and btrim(instagram_scoped_id) <> '')
  ),
  add unique (instagram_channel_id, instagram_scoped_id);

alter table public.conversations
  alter column whatsapp_channel_id drop not null,
  add column instagram_channel_id uuid references public.instagram_channels(id),
  add constraint conversations_un_canal check (num_nonnulls(whatsapp_channel_id, instagram_channel_id) = 1),
  add constraint conversations_instagram_manual check (instagram_channel_id is null or not ai_enabled),
  add unique (contact_id, instagram_channel_id);

create index conversations_instagram_channel_id_idx
  on public.conversations (instagram_channel_id) where instagram_channel_id is not null;

alter table public.messages
  add column instagram_message_id text,
  add constraint messages_un_id_externo check (num_nonnulls(whatsapp_message_id, instagram_message_id) <= 1);

create unique index messages_instagram_externo_uidx
  on public.messages (conversation_id, instagram_message_id) where instagram_message_id is not null;

comment on column public.contacts.instagram_scoped_id is
  'Identidad de la persona, entregada por Meta y única dentro de cada cuenta profesional. El usuario visible puede cambiar.';
comment on column public.conversations.instagram_channel_id is
  'Canal que atiende el hilo de Instagram. Exclusivo con whatsapp_channel_id.';

-- No se agrega otra FK de conversaciones a contactos para conservar los embeds
-- existentes de PostgREST. Identidad estable y canal se comprueban al escribir.
create function public.instagram_guardar_identidad()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.instagram_channel_id is not null
    and (old.instagram_channel_id, old.instagram_scoped_id)
        is distinct from (new.instagram_channel_id, new.instagram_scoped_id)
  then
    raise exception 'La identidad de Instagram está vinculada al contacto' using errcode = '23514';
  end if;

  if new.instagram_channel_id is not null and current_user in ('anon', 'authenticated')
    and (tg_op = 'INSERT' or old.instagram_channel_id is null)
  then
    raise exception 'La identidad de Instagram se registra al recibir un mensaje de Meta' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke execute on function public.instagram_guardar_identidad() from public, anon, authenticated;

create trigger instagram_guardar_identidad
  before insert or update of instagram_channel_id, instagram_scoped_id on public.contacts
  for each row execute function public.instagram_guardar_identidad();

create function public.instagram_guardar_conversacion()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.instagram_channel_id is not null then
    -- Una eventual reactivación masiva de Seba debe seguir funcionando para
    -- WhatsApp. Corregir la fila aquí evita rechazar ese UPDATE de todo el lote.
    new.ai_enabled := false;
  end if;

  if tg_op = 'UPDATE'
    and (new.contact_id, new.whatsapp_channel_id, new.instagram_channel_id)
       is not distinct from (old.contact_id, old.whatsapp_channel_id, old.instagram_channel_id)
  then
    return new;
  end if;

  if tg_op = 'UPDATE' and (old.instagram_channel_id is not null or new.instagram_channel_id is not null) then
    raise exception 'La conversación conserva su contacto y buzón originales' using errcode = '23514';
  end if;

  if new.instagram_channel_id is not null and not exists (
    select from public.contacts
    where id = new.contact_id and instagram_channel_id = new.instagram_channel_id
  ) then
    raise exception 'El contacto no pertenece a este buzón de Instagram' using errcode = '23514';
  end if;

  if new.whatsapp_channel_id is not null and not exists (
    select from public.contacts where id = new.contact_id and phone_number is not null
  ) then
    raise exception 'WhatsApp requiere un contacto con teléfono' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke execute on function public.instagram_guardar_conversacion() from public, anon, authenticated;

-- Se ejecuta antes de los triggers que sellan que un asesor devolvió el hilo a Seba.
create trigger a_instagram_guardar_conversacion
  before insert or update of contact_id, whatsapp_channel_id, instagram_channel_id, ai_enabled on public.conversations
  for each row execute function public.instagram_guardar_conversacion();

-- Meta puede entregar mensajes fuera de orden. Para Instagram cada reloj
-- conserva el mayor timestamp de su clase, mientras la burbuja sí se guarda.
-- Conserva sin cambios las reglas de ventana, preview y pendientes de WhatsApp.
create or replace function public.handle_new_message()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  visible boolean;
  respuesta_real boolean;
  entrante_del_cliente boolean;
begin
  visible := new.direction = 'inbound'
    or (new.sender_type in ('agent', 'ai') and not new.is_internal_note);
  respuesta_real := new.direction = 'outbound'
    and visible
    and not new.is_auto_reply
    and new.whatsapp_status is distinct from 'failed';
  entrante_del_cliente := new.direction = 'inbound'
    and (new.message_type <> 'unsupported' or new.instagram_message_id is not null);

  update public.conversations
  set
    last_message_at = case
      when visible and (instagram_channel_id is null or last_message_at is null or new.created_at >= last_message_at)
      then new.created_at else last_message_at end,
    last_message_preview = case
      when visible and (instagram_channel_id is null or last_message_at is null or new.created_at >= last_message_at)
      then left(coalesce(new.content, public.message_preview_label(new.message_type)), 280)
      else last_message_preview end,
    last_message_direction = case
      when visible and (instagram_channel_id is null or last_message_at is null or new.created_at >= last_message_at)
      then new.direction else last_message_direction end,
    last_message_status = case
      when visible and (instagram_channel_id is null or last_message_at is null or new.created_at >= last_message_at)
      then new.whatsapp_status else last_message_status end,
    last_customer_message_at = case
      when entrante_del_cliente and instagram_channel_id is not null
      then greatest(last_customer_message_at, new.created_at)
      when entrante_del_cliente then new.created_at
      when new.direction = 'outbound'
        and new.whatsapp_status = 'failed'
        and new.whatsapp_error_code = 131047
        and last_customer_message_at is not null
        and new.created_at > last_customer_message_at
      then least(last_customer_message_at, new.created_at - interval '24 hours')
      else last_customer_message_at
    end,
    has_reply = has_reply or (
      new.direction = 'outbound'
      and new.sender_type <> 'system'
      and not new.is_internal_note
    ),
    unread_count = case when entrante_del_cliente then unread_count + 1 else unread_count end,
    last_reply_at = case
      when respuesta_real and (instagram_channel_id is null or last_reply_at is null or new.created_at >= last_reply_at)
      then new.created_at else last_reply_at end,
    last_reply_sender = case
      when respuesta_real and (instagram_channel_id is null or last_reply_at is null or new.created_at >= last_reply_at)
      then new.sender_type else last_reply_sender end,
    updated_at = now()
  where id = new.conversation_id;
  return new;
end;
$$;

-- La fila de conversación es el lock común del webhook y del envío. La
-- reentrega confirma la fila ya registrada sin volver a tocar la bandeja.
create function public.instagram_registrar_mensaje(
  p_instagram_account_id text,
  p_instagram_scoped_id text,
  p_instagram_message_id text,
  p_created_at timestamptz,
  p_content text,
  p_message_type text,
  p_payload jsonb,
  p_es_salida boolean,
  p_nombre text default null,
  p_username text default null,
  p_agente_id uuid default null,
  p_conversation_id uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_canal_id uuid;
  v_contacto_id uuid;
  v_conversacion public.conversations%rowtype;
  v_mensaje_id uuid;
  v_reabrir boolean;
begin
  if nullif(btrim(p_instagram_scoped_id), '') is null
    or nullif(btrim(p_instagram_message_id), '') is null
    or p_created_at is null or p_es_salida is null
    or p_message_type is null
    or p_message_type not in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'unsupported')
    or (not p_es_salida and (p_agente_id is not null or p_conversation_id is not null))
    or (p_agente_id is not null and p_conversation_id is null)
  then
    raise exception 'Mensaje de Instagram sin identidad, fecha o tipo válido' using errcode = '22023';
  end if;

  select id into v_canal_id from public.instagram_channels
    where instagram_account_id = p_instagram_account_id and status = 'connected';
  if not found then return null; end if;

  if not p_es_salida then
    insert into public.contacts (instagram_channel_id, instagram_scoped_id, instagram_username, profile_name)
    values (v_canal_id, p_instagram_scoped_id, nullif(btrim(p_username), ''), nullif(btrim(p_nombre), ''))
    on conflict (instagram_channel_id, instagram_scoped_id) do update
      set instagram_username = coalesce(excluded.instagram_username, contacts.instagram_username),
          profile_name = coalesce(excluded.profile_name, contacts.profile_name)
      where (excluded.instagram_username is not null
          and excluded.instagram_username is distinct from contacts.instagram_username)
        or (excluded.profile_name is not null and excluded.profile_name is distinct from contacts.profile_name)
    returning id into v_contacto_id;
    if not found then
      select id into v_contacto_id from public.contacts
        where instagram_channel_id = v_canal_id and instagram_scoped_id = p_instagram_scoped_id;
    end if;

    insert into public.conversations (contact_id, instagram_channel_id, ai_enabled)
    values (v_contacto_id, v_canal_id, false)
    on conflict (contact_id, instagram_channel_id) do nothing;
  else
    select id into v_contacto_id from public.contacts
      where instagram_channel_id = v_canal_id and instagram_scoped_id = p_instagram_scoped_id;
  end if;

  select c.* into v_conversacion from public.conversations c
    where c.contact_id = v_contacto_id and c.instagram_channel_id = v_canal_id
      and (p_conversation_id is null or c.id = p_conversation_id)
    for update;
  if not found then return null; end if;

  select m.id into v_mensaje_id from public.messages m
    where m.conversation_id = v_conversacion.id and m.instagram_message_id = p_instagram_message_id;
  if found then
    if p_es_salida and p_agente_id is not null then
      -- Si el eco llegó antes que la respuesta de Meta al CRM, el mismo
      -- mensaje gana el autor del CRM, sin provocar otro evento de atención.
      update public.messages set sender_agent_id = p_agente_id
        where id = v_mensaje_id and direction = 'outbound' and sender_agent_id is null;
    end if;
    return v_mensaje_id;
  end if;

  v_reabrir := not p_es_salida and v_conversacion.status = 'closed'
    and (v_conversacion.last_message_at is null or p_created_at >= v_conversacion.last_message_at);
  if v_reabrir then
    update public.conversations set status = 'open', assigned_agent_id = null
      where id = v_conversacion.id;
  end if;

  insert into public.messages
    (conversation_id, direction, sender_type, sender_agent_id, message_type, content, payload,
     instagram_message_id, created_at)
  values
    (v_conversacion.id, case when p_es_salida then 'outbound' else 'inbound' end,
     case when p_es_salida then 'agent' else 'customer' end,
     p_agente_id, p_message_type, p_content, p_payload, p_instagram_message_id, p_created_at)
  returning id into v_mensaje_id;

  if not p_es_salida and exists (
    select from public.conversations where id = v_conversacion.id and status <> 'closed' and awaiting_reply
  ) then
    perform public.record_handoff(
      p_conversation_id => v_conversacion.id,
      p_to_kind => case
        when v_reabrir or v_conversacion.assigned_agent_id is null then 'unassigned' else 'human' end,
      p_reason => case when v_reabrir then 'reabierta_por_cliente' else 'pausada' end,
      p_from_kind => case when v_reabrir then 'closed' end,
      p_to_id => case when not v_reabrir then v_conversacion.assigned_agent_id end
    );
  end if;

  return v_mensaje_id;
end;
$$;

revoke execute on function public.instagram_registrar_mensaje(text, text, text, timestamptz, text, text, jsonb, boolean, text, text, uuid, uuid) from public;
revoke execute on function public.instagram_registrar_mensaje(text, text, text, timestamptz, text, text, jsonb, boolean, text, text, uuid, uuid) from anon, authenticated;
grant execute on function public.instagram_registrar_mensaje(text, text, text, timestamptz, text, text, jsonb, boolean, text, text, uuid, uuid) to service_role;

-- El selector acota en la base antes del DISTINCT y del límite. La RPC
-- histórica conserva su firma y su plan para la búsqueda de ambos canales.
create function public.search_conversations_by_message(
  p_query text,
  p_limit integer,
  p_canal text
)
returns table (conversation_id uuid, message_id uuid, content text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  pats text[];
begin
  if public.is_agent() is not true or p_canal is null or p_canal not in ('whatsapp', 'instagram') then
    return;
  end if;

  select array_agg('%' || t || '%') into pats
  from unnest(
    string_to_array(
      regexp_replace(trim(public.immutable_unaccent(lower(p_query))), '\s+', ' ', 'g'),
      ' '
    )
  ) t
  where t <> '';

  if pats is null then return; end if;

  return query
  select h.conversation_id, h.message_id, h.content, h.created_at
  from (
    select distinct on (m.conversation_id) m.conversation_id, m.id as message_id, m.content, m.created_at
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where m.message_type <> 'system_event'
      and m.content is not null
      and m.search_text like all (pats)
      and (c.instagram_channel_id is not null) = (p_canal = 'instagram')
    order by m.conversation_id, m.created_at desc, m.id desc
  ) h
  order by h.created_at desc, h.conversation_id
  limit greatest(p_limit, 0);
end;
$$;

revoke execute on function public.search_conversations_by_message(text, integer, text) from public;
revoke execute on function public.search_conversations_by_message(text, integer, text) from anon, authenticated;
grant execute on function public.search_conversations_by_message(text, integer, text) to authenticated, service_role;

do $$
declare
  v_registro regprocedure :=
    'public.instagram_registrar_mensaje(text,text,text,timestamptz,text,text,jsonb,boolean,text,text,uuid,uuid)'::regprocedure;
  v_busqueda regprocedure := 'public.search_conversations_by_message(text,integer,text)'::regprocedure;
begin
  if has_function_privilege('anon', v_registro, 'execute')
    or has_function_privilege('authenticated', v_registro, 'execute')
    or not has_function_privilege('service_role', v_registro, 'execute')
    or has_function_privilege('anon', v_busqueda, 'execute')
    or not has_function_privilege('authenticated', v_busqueda, 'execute')
  then
    raise exception 'Privilegios incorrectos en las funciones del buzón Instagram';
  end if;

  if not exists (select from pg_class where oid = 'public.instagram_channels'::regclass and relrowsecurity)
    or not exists (select from pg_constraint where conrelid = 'public.conversations'::regclass and conname = 'conversations_un_canal' and convalidated)
    or not exists (select from pg_constraint where conrelid = 'public.conversations'::regclass and conname = 'conversations_instagram_manual' and convalidated)
    or (select count(*) from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename in ('conversations', 'messages')) <> 2
  then
    raise exception 'La bandeja Instagram quedó sin algún resguardo de canal, acceso o Realtime';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
