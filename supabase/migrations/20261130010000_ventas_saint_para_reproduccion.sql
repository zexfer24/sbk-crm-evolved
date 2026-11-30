-- ============================================================================
-- Ventas reales para el generador de casos de reproducción (T6b de «Seba v2
-- entrena 48 h en la sombra», 30/11/2026)
--
-- Qué resuelve. El generador de casos de reproducción del entrenamiento de
-- Seba v2 necesita ventas REALES (qué compró cada cliente) para armar sus
-- casos. La tabla `orders` tiene 0 filas en producción desde siempre: las ventas
-- no se registran ahí sino en `liminal.saint_borradores` (los borradores que el
-- CRM manda a SAINT, «Enviar a SAINT»/«Facturar en SAINT»). PostgREST no expone
-- el esquema `liminal`, así que esta función de `public` es la ÚNICA puerta de
-- lectura para el script, que corre con `service_role`.
--
-- Qué devuelve. Los borradores en estado `creado` (una factura EN ESPERA en
-- SAINT: NO está cobrada) con su conversación, su contacto y sus renglones
-- (`items` tal cual, `[{codprod, cantidad}]`). El precio nunca viaja: lo pone
-- SAINT. Solo mira los últimos 90 días como máximo, sin importar `p_desde`
-- (null = los últimos 90 días), y devuelve a lo sumo 5.000 filas, las más
-- recientes primero.
--
--   * origen = 'carrito':      `origen_id` ES el `conversations.id`; el contacto
--                              sale de la conversación (si ya no existe, el id de
--                              conversación va igual y el contacto va null).
--   * origen = 'presupuesto':  `origen_id` es `presupuestos.id`; conversación y
--                              contacto salen del presupuesto (si se borró, ambos
--                              van null).
--
-- Por qué `security definer`: el rol que la llama (`service_role`) no tiene
-- permiso sobre el esquema `liminal`. Lleva los DOS revokes (el EXECUTE de
-- fábrica a PUBLIC y el del `alter default privileges` de Supabase a
-- anon/authenticated) más el `grant` SOLO a `service_role`, y se autoverifica
-- contra el catálogo real. Un `authenticated` NO puede llamarla: expondría las
-- ventas y los chats de los clientes a cualquier sesión.
--
-- `liminal.saint_borradores` es CONTRATO con LiminalReplicant: esta migración
-- solo la LEE, no la altera.
--
-- ESTA MIGRACIÓN SE APLICA DENTRO DE UNA SOLA TRANSACCIÓN --
-- `psql -1 -v ON_ERROR_STOP=1` -- `set local lock_timeout` fuera de una
-- transacción es un NO-OP silencioso (falla cerrado abajo).
--
-- Idempotente: se puede aplicar dos veces sin fallar.
-- ============================================================================
set local lock_timeout = '5s';

do $$
begin
  if current_setting('lock_timeout') in ('0', '0ms') then
    raise exception 'Esta migración se aplica dentro de una transacción (psql -1 -v ON_ERROR_STOP=1): sin ella, set local lock_timeout es un no-op y el DDL correría sin límite de espera.';
  end if;
end $$;

create or replace function public.ventas_saint_para_reproduccion(p_desde timestamptz)
returns table (
  id uuid,
  creado_en timestamptz,
  origen text,
  conversation_id uuid,
  contact_id uuid,
  items jsonb
)
language sql
stable
security definer
set search_path = public, liminal
as $$
  select
    b.id,
    b.created_at as creado_en,
    b.origen,
    case b.origen when 'carrito' then b.origen_id else p.conversation_id end as conversation_id,
    case b.origen when 'carrito' then c.contact_id else p.contact_id end as contact_id,
    b.items
  from liminal.saint_borradores b
  left join public.conversations c
    on b.origen = 'carrito' and c.id = b.origen_id
  left join public.presupuestos p
    on b.origen = 'presupuesto' and p.id = b.origen_id
  where b.estado = 'creado'
    and b.created_at >= greatest(coalesce(p_desde, now() - interval '90 days'), now() - interval '90 days')
  order by b.created_at desc, b.id desc
  limit 5000
$$;

comment on function public.ventas_saint_para_reproduccion(timestamptz) is
  'Ventas reales para el generador de casos de reproducción del entrenamiento de Seba v2 (T6b, 30/11/2026): los borradores SAINT en estado creado desde p_desde (acotado a 90 días; null = 90 días) con su conversación, contacto y renglones, más recientes primero, tope 5.000. Un creado es una factura EN ESPERA en SAINT (no cobrada); el precio nunca viaja. Solo la llama service_role.';

revoke execute on function public.ventas_saint_para_reproduccion(timestamptz) from public;
revoke execute on function public.ventas_saint_para_reproduccion(timestamptz) from anon, authenticated;
grant execute on function public.ventas_saint_para_reproduccion(timestamptz) to service_role;

-- Autoverificación contra el catálogo real (no contra este archivo).
do $$
declare
  f constant text := 'public.ventas_saint_para_reproduccion(timestamptz)';
begin
  if has_function_privilege('anon', f, 'execute') then
    raise exception '20261130010000: anon todavía puede ejecutar % -- faltó uno de los dos revokes.', f;
  end if;
  if has_function_privilege('authenticated', f, 'execute') then
    raise exception '20261130010000: authenticated todavía puede ejecutar % -- faltó uno de los dos revokes.', f;
  end if;
  if not has_function_privilege('service_role', f, 'execute') then
    raise exception '20261130010000: service_role no puede ejecutar % y es quien la llama.', f;
  end if;
end $$;

-- Sin esto PostgREST sigue sirviendo el esquema cacheado y la RPC da 404
-- hasta que alguien lo recargue a mano.
notify pgrst, 'reload schema';
