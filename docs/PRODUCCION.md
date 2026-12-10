# Puesta en producción

Estado del código: listo. Lo que falta es infraestructura y credenciales, que
solo puede poner quien tenga las cuentas.

Este documento es la lista de lo que hay que hacer, en orden, con la forma de
comprobar cada paso. Nada de "debería funcionar": cada punto trae cómo se
verifica.

---

## 1. Variables de entorno

Para producción, copia `.env.production.example`. Las que **no pueden faltar**:


| Variable | Por qué |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Instancia de producción, no la local |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clave pública del cliente |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo servidor. **Nunca** en el navegador |
| `WHATSAPP_APP_SECRET` | Sin ella el webhook responde 503 y no procesa nada |
| `WHATSAPP_ACCESS_TOKEN` | Token permanente de System User, no el temporal del panel |
| `WHATSAPP_PHONE_NUMBER_ID` | Del número de WhatsApp Business |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | De la cuenta WABA |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | El que registres en Meta |
| `OPENAI_API_KEY` | O `GOOGLE_GENERATIVE_AI_API_KEY` según el proveedor |
| `AI_AGENT_PROVIDER` / `AI_AGENT_MODEL` | Proveedor y modelo del agente |
| `AI_AGENT_REASONING` | `on`/`off`/`none`, default `on`. **Corregido el 22/9/2026** (antes esta fila decía que `gpt-5.6-luna` "no soporta razonamiento" — falso, medido en contra): `off` NO apaga el razonamiento de Luna — solo deja de mandar el parámetro `reasoningEffort`, y el proveedor razona igual con su propio default (58,5 % de la salida medida el 21/9/2026 con `off` puesto). `none` es el apagado REAL (`reasoningEffort: "none"` → el SDK lo traduce a `reasoning: { effort: "none" }`). `on`/ausente/basura mandan el esfuerzo de siempre (`medium`/`low`). Producción corre hoy en `off`; decidir si pasar a `none` DESPUÉS de leer `agent_turn_calls.reasoning_tokens` por fase (tabla nueva, ver §12) — no a ciegas |
| `AI_HUMAN_GRACE_MINUTES` | Default 30. Minutos que un asesor "conserva" un chat después de escribir, aunque el cliente ya haya vuelto a escribir después de él. Súbela sin redeploy (solo cambiar la variable) si aparece `turno_persona_se_adelanto` sobre una conversación que un asesor está atendiendo ahora mismo |
| `AGENT_MAX_CONCURRENT_TURNS` | Default 8 (antes 3, hasta el 7/9/2026). Turnos con el modelo abierto a la vez, en todo el sistema. Ver "Rampa de los topes" más abajo. Vuelta atrás: bajarla en Dokploy y redesplegar (~20 s de corte, sin rebuild si no cambió el código) |
| `AGENT_MAX_TURNS_PER_MINUTE` | Default 30 (antes 4). El freno real de la cola: la espera de un cliente es cola ÷ este número. Medido el 7/9/2026: con 4, hasta 90 min de espera con 360 turnos acumulados. Ver "Rampa de los topes". Vuelta atrás: bajarla en Dokploy — es la palanca más rápida que hay, se lee en cada pasada |
| `AGENT_QUEUE_MAX_PER_RUN` | Default 30 (antes fijo en diez, sin variable). Turnos que una sola pasada de la cola atiende. Ver "Rampa de los topes" |
| `AI_MAX_CONCURRENT_REQUESTS` | Default 12 (antes 3). Peticiones al proveedor en vuelo a la vez. Tiene que subir junto con `AGENT_MAX_TURNS_PER_MINUTE`, ver "Rampa de los topes" |
| `AI_MAX_REQUESTS_PER_MINUTE` | Default 120 (antes 15). El "15 contra 20" viejo era el techo de la cuenta gratuita de OpenRouter; en producción `is_free_tier: false` y `limit: null`. Tiene que subir junto con `AGENT_MAX_TURNS_PER_MINUTE`, ver "Rampa de los topes" |
| `AI_TRANSCRIBE_MODEL` | Modelo de transcripción de las notas de voz de los clientes (16/11/2026, "Seba lee fotos y audios"). Default `openai/whisper-1`. Alternativa probada: `openai/gpt-4o-transcribe`. |
| `AI_VISION_MODEL` | Modelo que lee las imágenes de los clientes (16/11/2026). Default `openai/gpt-5.4`. Su costo se calcula con la fila de `model_pricing` cuya clave es EXACTAMENTE este valor: si se cambia el modelo sin cargar su tarifa, la lectura se hace igual pero no cuenta para el tope de gasto. |
| `AI_MEDIA_READING` | Interruptor de emergencia (16/11/2026). `off` apaga la lectura de fotos y audios (el webhook no escribe `message_readings` y el turno no espera lecturas). Cualquier otro valor, o la variable ausente, la deja encendida. No depende del interruptor global de la IA. |

**El token de Meta caduca.** El que da el panel de desarrollo dura 24 horas.
Genera uno permanente desde un System User en Business Manager, o la IA dejará
de responder al día siguiente sin decir por qué.

**Verificación:** arranca la app y entra a `/agent-control`. La etiqueta del
modelo arriba a la derecha debe mostrar el proveedor y modelo que configuraste.

---

## 2. Base de datos

```bash
supabase link --project-ref <ref-de-produccion>
supabase db push
```

`db push` aplica las migraciones. **No corras `db reset` contra producción**:
borra todo.

El seed (`supabase/seed.sql`) crea tres usuarios con una contraseña que está
escrita en el propio archivo. Tiene un freno que aborta si detecta una base
real, pero la regla simple es: **el seed no se toca en producción**.

**`20260905070000_auto_reply_recalcula`** (anexo B1, "Bandeja que no
pierde", 5/9/2026): su backfill marca `is_auto_reply = true` en la despedida
de las escalaciones sin asesor guardadas ANTES del anexo A1 —conversaciones
que hoy `awaiting_reply` da en `false` porque esa despedida quedó registrada
como si fuera una respuesta real, cuando el cliente seguía esperando a una
persona. Tras aplicarla van a REAPARECER en "Pendientes" y "Sin dueño"
escalaciones viejas sin asesor, y **eso es lo correcto**: avísale al equipo
antes de aplicarla, para que no lea el salto en esas píldoras como un bug.
Para medir cuántas filas va a tocar antes de aplicarla:

```sql
select count(*)
from public.messages m
join public.conversations c on c.id = m.conversation_id
where c.journey_stage = 'assigned'
  and not c.ai_enabled
  and c.assigned_agent_id is null
  and c.status <> 'closed'
  and not c.awaiting_reply
  and c.last_reply_sender = 'ai'
  and m.direction = 'outbound' and m.sender_type = 'ai'
  and not m.is_internal_note and not m.is_auto_reply
  and m.created_at = c.last_reply_at;
```

**Verificación:**

```sql
select count(*) from supabase_migrations.schema_migrations;  -- 60
select public from storage.buckets where id = 'whatsapp-media';  -- false
select public.agent_can_run();  -- true
```

**`20260907010000_ventana_24h_dice_la_verdad`** (corrida "La ventana de 24 h
dice la verdad", 7/9/2026): corrige el caso de la conversación `aa75ef33…`
(+593987317372), que mostraba la caja de texto habilitada y "quedan 11 h"
mientras Meta rechazaba todo con el código 131047 (ventana de 24 h cerrada).
`create or replace` de `handle_new_message()` y `handle_message_status_change()`
con dos candados sobre `last_customer_message_at` (lcma): un entrante
`message_type = 'unsupported'` deja de mover lcma/`unread_count` (sigue
visible en el chat y la lista); un saliente `failed` con 131047 cierra lcma a
`created_at − 24 h`. Sin función `security definer` nueva, sin revokes ni
grants. Trae un backfill idempotente en tres pasos — mide cuántas filas toca
cada uno ANTES de aplicarla:

```sql
-- Paso (a): mensajes históricos (anteriores a T3.2, 5/9/2026) que se
-- reclasifican de 'text' a 'unsupported'
select count(*)
from public.messages
where direction = 'inbound'
  and message_type = 'text'
  and content like 'El cliente envió un mensaje que el CRM todavía no sabe mostrar%';

-- Paso (b): conversaciones cuyo last_customer_message_at apunta al
-- created_at de un entrante unsupported (real o recién reclasificado en (a))
-- y se recalcula contra el último entrante que sí cuenta (puede quedar null)
select count(*)
from public.conversations c
where exists (
  select 1
  from public.messages m
  where m.conversation_id = c.id
    and m.direction = 'inbound'
    and m.message_type = 'unsupported'
    and m.created_at = c.last_customer_message_at
);

-- Paso (c): conversaciones con lcma no nulo (tras (b)) que tienen salientes
-- failed/131047 posteriores a esa fecha, y se atrasan a
-- least(lcma, min(created_at de esos) - 24h)
select count(*)
from public.conversations c
where c.last_customer_message_at is not null
  and exists (
    select 1
    from public.messages m
    where m.conversation_id = c.id
      and m.direction = 'outbound'
      and m.whatsapp_status = 'failed'
      and m.whatsapp_error_code = 131047
      and m.created_at > c.last_customer_message_at
  );
```

`unread_count` NO se recalcula en el backfill (deuda declarada: no hay forma
fiable de saber cuántos de los no leídos actuales vinieron de un
`unsupported` sin reconstruir el historial de lecturas).

**Verificación después de aplicarla:**

```sql
select last_customer_message_at
from public.conversations
where id = 'aa75ef33-38e8-4ff4-8422-7e7f49615795';
-- 2026-08-31 16:50:35+00
```

**`20260908010000_traspaso_sin_contenido_legible`** (corrida "La IA ve lo
que llega", 8/9/2026): corrige el caso de la conversación `cea69118…`, un
audio del cliente sin texto previo que dejaba el turno salir por historial
vacío SIN escribir traspaso (violaba "ningún lead invisible") y que el
reconciliador reencoló 30 veces hasta que un asesor contestó a mano. Amplía
el CHECK de `conversation_handoffs.reason` con `sin_contenido_legible` (los
24 valores vigentes desde 20260905030000, más este). Sin función `security
definer` nueva, sin revokes ni grants. Trae un backfill único (no en pasos,
a diferencia de `20260907010000`): limpia `journey_stage`/`active_tool` a
`null` en las conversaciones que el bug de `journey_stage='classifying'`
dejó congeladas, sin lock vigente. Para medir cuántas filas va a tocar
antes de aplicarla:

```sql
select count(*) from conversations
where journey_stage in ('classifying','tool_running')
  and (ai_turn_lock_until is null or ai_turn_lock_until < now());
-- 17 el 7/9/2026
```

**Verificación después de aplicarla:**

```sql
select count(*) from conversations
where journey_stage in ('classifying','tool_running')
  and (ai_turn_lock_until is null or ai_turn_lock_until < now());
-- 0
```

El CHECK admite `sin_contenido_legible` como valor válido de
`conversation_handoffs.reason`; el código de esta misma corrida
(`src/lib/ai/agent.ts`) lo usa cuando el turno queda sin nada legible que
contestar tras describir la media con `historyLine`.

**`20260916010000_devolucion_a_la_ia`** (revisión del plan "La IA no vuelve
a pedir lo que ya pidió", 16/9/2026). Caso reportado: un cliente pide un
asesor, la IA escala y se despide ("te paso con un asesor"); un asesor
desasigna la conversación y reactiva la IA a mano; en menos de un minuto el
reconciliador la reencolaba y la IA repetía la misma promesa sobre el MISMO
mensaje viejo — el mecanismo que el 13/9 volvió a escalar 63 casos.

**Regla dura, sin excepción: esta migración va ANTES del código, nunca
junto ni después.** El código nuevo de `src/lib/ai/agent.ts`,
`src/lib/ai/reconciler.ts` y `src/lib/data.ts` (`unansweredFreeWork`) lee
`ai_resume_cutoff_at`/`new_since_ai_resume` en su `select`/`.eq()`. Sin las
columnas: el `select` de `runAgentTurn` falla y se caen TODOS los turnos de
IA (no solo los que pasarían por la guarda nueva), `reconcileOrphanTurns`
devuelve vacío EN SILENCIO para quien lo llama (PostgREST responde con un
error 42703 por la columna desconocida, el reconciliador lo registra como
`reconciliador_consulta_fallida` y devuelve el resultado vacío en vez de
lanzar — `reconcileOrphanTurns` en `reconciler.ts`) y el botón "encender la
IA" de la bandeja LANZA (`fetchBacklogConversationIds`, `data.ts`).
Desplegar el código antes que la migración deja la cola de IA muda: el
único rastro es ese evento en el log y las filas que dejan de aparecer en
`agent_turns`.

**`lock_timeout` corto, y qué hacer si falla.** La migración fija `set
local lock_timeout = '5s'` antes de crear `new_since_ai_resume`: agregar
una columna GENERADA reescribe `conversations` entera con un lock `ACCESS
EXCLUSIVE` (a diferencia de una columna común con default, que desde PG11
es solo metadato) — `conversations` es la tabla del camino caliente de
cada mensaje de WhatsApp, así que es mejor que la migración falle y se
reintente a que un `ACCESS EXCLUSIVE` prolongado encole detrás suyo a los
webhooks entrantes. **Si `db push` falla por bloqueo, reintentar en un
momento de menos tráfico — no quitar el `lock_timeout` ni subirlo "para
que pase".** Aplicada a mano, tiene que ir con `psql -1 -v
ON_ERROR_STOP=1` (ver "En Dokploy" → "Aplicarla a mano", §7) — sin `-1` el
`set local` de esta sección no aplica a nada.

Sin backfill: `ai_resume_cutoff_at` nace `null` en todas las conversaciones
existentes —ninguna "acaba de ser devuelta" al momento de desplegar esta
migración—, así que no hay nada que medir antes de aplicarla como sí hacía
falta con `20260907010000`/`20260908010000`.

**Verificación después de aplicarla** (solo lectura):

```sql
-- Las dos columnas, y que la segunda sea GENERADA
select column_name, is_generated
from information_schema.columns
where table_schema = 'public' and table_name = 'conversations'
  and column_name in ('ai_resume_cutoff_at', 'new_since_ai_resume');
-- new_since_ai_resume debe dar is_generated = 'ALWAYS'

-- Los dos triggers
select tgname from pg_trigger
where tgrelid = 'public.conversations'::regclass
  and tgname in (
    'conversations_ai_resume_before_trigger',
    'conversations_ownership_change_handoff_trigger'
  )
  and not tgisinternal;
-- deben salir las dos filas

-- El CHECK de conversation_handoffs.reason trae los dos valores nuevos
select pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'public.conversation_handoffs'::regclass
  and conname = 'conversation_handoffs_reason_check';
-- debe contener 'desasignada_por_asesor' y 'mensaje_previo_a_devolucion'

-- anon no puede ejecutar ninguna de las dos funciones de esta migración
-- (la consulta única de la sección "Permisos de las funciones security
-- definer", más abajo, ya las incluye — esta es la específica de esta
-- migración, mismo criterio que usan awaiting_reply.sql/ventana_24h.sql)
select
  has_function_privilege('anon', 'public.handle_conversation_ai_resume()', 'execute') as ai_resume,
  has_function_privilege('anon', 'public.handle_conversation_ownership_change()', 'execute') as ownership_change;
-- las dos en false

select count(*) from supabase_migrations.schema_migrations;  -- 71
```

**Consulta de la Verificación · 5 del plan** (solo lectura, para decidir con
el operador si el número no da ~0): cuenta conversaciones con la IA
encendida, sin asesor, esperando respuesta y con una escalada posterior a
su último mensaje del cliente — casos devueltos ANTES de esta migración que
no van a tener sello (el reconciliador ya los habrá vuelto a escalar, así
que se espera un número mínimo):

```sql
select count(*) from public.conversations c
where c.ai_enabled
  and c.assigned_agent_id is null
  and c.awaiting_reply
  and c.last_customer_message_at is not null
  and exists (
    select 1 from public.conversation_handoffs h
    where h.conversation_id = c.id
      and h.reason in ('escalada', 'escalada_sin_asesor')
      and h.created_at > c.last_customer_message_at
  );
```

Test: `tests/devolucion_a_la_ia.sql` (doce casos, transacción con rollback),
cableado al job `migraciones` del CI.

**`20260917010000_seba_y_escalada_viva`** (T0 del plan "Seba atiende el
mostrador", `docs/planes/2026-09-17-seba-atiende-el-mostrador.md`,
18/9/2026). Va DESPUÉS de `20260916010000` (reusa `new_since_ai_resume` en
`handle_conversation_ownership_change`) y ANTES del código de la misma
corrida, con la misma regla dura de siempre: aplicada a mano con `psql -1
-v ON_ERROR_STOP=1` (§7 → "En Dokploy" → "Aplicarla a mano"), en su propio
paso, después de `20260916010000` y antes de `20260917020000` (la
siguiente de la cadena, `ai_lessons`). **Errata corregida el 19/9/2026
(T9, plan "Seba sale sin pisar a nadie"):** esta línea decía "antes de
`20260915010000` si esa tampoco estuviera aplicada todavía", que no tiene
sentido — `20260915010000` es POSTERIOR en fecha a esta migración solo en
apariencia de número de commit, pero su timestamp (15/9) es ANTERIOR al de
`20260917010000` (17/9) y ya estaba aplicada en producción desde antes
(confirmado en `3802fad`, medición del 18/9/2026); nunca podría ir
"después" de una migración más vieja que ella misma. Trae:

- Backfill de `welcome_sent_at` (deja de ser "última vez que se mandó la
  plantilla de bienvenida" — nunca se usó, `WHATSAPP_WELCOME_TEMPLATE` está
  vacía desde siempre — y pasa a ser el sello de "Seba ya se presentó").
- `conversation_handoffs.reason` suma `silenciada_por_asesor`.
- `handle_conversation_ownership_change()` (`create or replace`, ACL
  intacto): la rama `reclamado` gana `auth.uid() is not null`, y una rama
  nueva escribe `silenciada_por_asesor` cuando `ai_enabled` se apaga SIN que
  `assigned_agent_id` cambie en el mismo UPDATE (la escalada de hoy sigue
  cambiando las dos juntas hasta que una tarea futura de la misma corrida la
  reforme).
- `handle_agent_message_silences_ai()` nueva + trigger `AFTER INSERT ON
  messages` (`messages_agent_silences_ai_trigger`): apaga la IA en cuanto un
  asesor manda su primer mensaje real al cliente.

**El código de esta misma corrida que todavía no existe al escribir esta
migración depende de dos cosas de acá:** la columna `welcome_sent_at` con
la semántica nueva (el turno la usará para decidir si Seba saluda) y la
razón `silenciada_por_asesor` en el CHECK (el código no la escribe — la
escribe el trigger solo —, pero si el CHECK no la admitiera el INSERT del
trigger fallaría en silencio, como cualquier `conversation_handoffs`
roto). No hay guarda de "el `select` falla sin la columna" como en
`20260916010000`: `welcome_sent_at` ya existía desde `20260819030000`, así
que desplegar el código de esta corrida antes que la migración no rompe
ningún `select`.

**Errata corregida el 19/9/2026 (T9, plan "Seba sale sin pisar a nadie",
hallazgo A1): esto NO "deja el saludo de Seba mudo hasta que la migración
entre" — es justo lo contrario, y es la ventana de saludo real que hay que
cuidar.** Bajo la semántica VIEJA, `welcome_sent_at` solo se llenaba al
mandar la plantilla de bienvenida de WhatsApp, y
`WHATSAPP_WELCOME_TEMPLATE` está vacía desde siempre — esa plantilla nunca
se mandó, así que `welcome_sent_at` es `null` en prácticamente TODAS las
conversaciones que existen hoy, tengan un mensaje o quinientos. Si el
código de esta corrida llega a producción ANTES que la migración (o antes
que su backfill), el turno lee esa misma columna, la encuentra en `null`
para cualquier conversación —nueva o con meses de historial— y hace que
Seba se presente a mitad de charla en cada una que reciba un turno: no hay
ningún estado "mudo" intermedio. Por eso el orden importa tanto: la
migración (con su backfill de `coalesce(last_reply_at, last_message_at,
created_at)` para todo lo que tenga `has_reply`) tiene que estar aplicada
ANTES del código, nunca al revés — y el paso 4 del orden de once pasos
(§11) agrega un backfill acotado DESPUÉS del deploy para las conversaciones
que recibieron su primera respuesta humana justo en el hueco entre la
migración y el código.

**Verificación después de aplicarla** (solo lectura):

```sql
-- El CHECK trae el valor nuevo
select pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'public.conversation_handoffs'::regclass
  and conname = 'conversation_handoffs_reason_check';
-- debe contener 'silenciada_por_asesor'

-- El trigger de silencio existe
select tgname from pg_trigger
where tgrelid = 'public.messages'::regclass
  and tgname = 'messages_agent_silences_ai_trigger'
  and not tgisinternal;
-- debe salir la fila

-- anon y authenticated no pueden ejecutar la función nueva
select
  has_function_privilege('anon', 'public.handle_agent_message_silences_ai()', 'execute') as anon,
  has_function_privilege('authenticated', 'public.handle_agent_message_silences_ai()', 'execute') as authenticated;
-- las dos en false

select count(*) from supabase_migrations.schema_migrations;  -- 72 (73 con la de ai_lessons, abajo)
```

**`20260917020000_ai_lessons`** (T1 del mismo plan, 18/9/2026). Va DESPUÉS
de `20260917010000`, también con `psql -1 -v ON_ERROR_STOP=1` y ANTES del
código de la corrida (la interfaz y el turno de la IA la leen; sin la tabla
el `select` de lecciones falla y el turno sigue con lecciones vacías, pero
el menú "Enseñar a Seba…" no puede guardar nada). Crea la tabla
`public.ai_lessons` con RLS (cualquier agente lee; inserta solo con
`created_by = auth.uid()`; edita y borra el autor o un supervisor), sus
CHECK, índices parciales, `set_updated_at` y la publica en
`supabase_realtime` con autoverificación (`raise exception` si no quedó
publicada). No trae funciones `security definer` nuevas.

**Verificación después de aplicarla** (solo lectura):

```sql
select count(*) from pg_policies where tablename = 'ai_lessons';  -- 4
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and tablename = 'ai_lessons';  -- una fila
select count(*) from supabase_migrations.schema_migrations;  -- 73
```

Test: `tests/seba_y_escalada_viva.sql` (ocho casos, transacción con
rollback), cableado al job `migraciones` del CI. Aplicar esta migración
también rompía (antes de corregirlo) dos supuestos de
`tests/devolucion_a_la_ia.sql`: su caso 1 ("escalada simulada no deja
fila") y sus casos 13/14/15 de `reclamado` — ver el comentario al final de
la cabecera de ese archivo, corregido en la misma tanda.

**`20260918010000_catalog_links`** (M1 del plan "Nada sin leer, un solo
catálogo y la factura Saint", 18/9/2026). Va DESPUÉS de las dos migraciones
de Seba (`20260917010000`/`20260917020000`) y ANTES del código de esta
misma corrida: el turno (T3, `agent.ts`/`send.ts`/`playbooks.ts`) y el
shell de la bandeja (T4b) leen `catalog_links` con `fetchActiveCatalogLinks`
— a diferencia de `20260916010000`, acá NO hay guarda dura de "el `select`
falla sin la tabla": esa función NUNCA lanza (T7 la reforzó con un
`try/catch` propio para que tampoco lo haga ante una excepción de red, no
solo ante un `error` devuelto) y cae a `[]` si la tabla todavía no existe,
así que desplegar el código antes que la migración no tumba nada — solo
deja sin resolver cualquier marcador `{{catalogo:...}}` hasta que la
migración entre. Aplicar de todos modos con `psql -1 -v ON_ERROR_STOP=1`,
mismo criterio de higiene que las anteriores. Trae: tabla
`public.catalog_links` (`key`/`label`/`url`/`sort_order`/`is_active`/
`updated_by`), RLS (`is_agent()` lee, `is_supervisor_or_admin()` escribe),
índice parcial `(sort_order) where is_active`, trigger de `updated_at`,
publicada en `supabase_realtime` con autoverificación (`raise exception` si
no quedó publicada). Sin funciones `security definer`: la RLS de la tabla
alcanza, no hacen falta revokes.

Verificación después de aplicarla (solo lectura):

```sql
select count(*) from pg_policies where tablename = 'catalog_links';  -- 2
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and tablename = 'catalog_links';  -- una fila
select count(*) from supabase_migrations.schema_migrations;  -- 74
```

Test: `tests/catalog_links.sql` (nueve casos, transacción con rollback),
cableado al job `migraciones` del CI.

**`20260918020000_factura_saint`** (M2 del mismo plan). Va DESPUÉS de
`20260918010000` (mismo `ci.yml`, tablas distintas, coordinado en el mismo
commit) y ANTES del código: el modal "Cerrar venta" (T5) y
`closeSaleWithContactInfo` (`mutations.ts`) escriben
`orders.saint_invoice_number` en cada venta nueva — sin la columna, el
`insert` de `orders` falla y ninguna venta se puede cerrar mientras el
código nuevo esté arriba. Trae: `orders.saint_invoice_number text`
(nullable — las ventas cerradas antes del 18/9/2026 no lo tienen) con
`orders_saint_invoice_number_check` (recortado, 1-40 caracteres cuando no
es `null`), sin restricción de unicidad a propósito. Sin funciones
`security definer`, sin RLS nueva (`orders_all` ya alcanza).
`database.types.ts` gana la columna en `Row`/`Insert`/`Update` de `orders`.

Verificación después de aplicarla (solo lectura):

```sql
select column_name, is_nullable from information_schema.columns
where table_schema = 'public' and table_name = 'orders'
  and column_name = 'saint_invoice_number';
-- is_nullable = 'YES'

select pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'public.orders'::regclass
  and conname = 'orders_saint_invoice_number_check';

select count(*) from supabase_migrations.schema_migrations;  -- 75
```

Test: `tests/factura_saint.sql` (cinco casos, transacción con rollback),
cableado al job `migraciones` del CI justo después de `catalog_links.sql`.

### El lease del lock de turno de la IA

La migración `20260829020000_conversations_turn_lock_lease.sql` agrega dos
columnas a `conversations` (`ai_turn_lock_until`, `ai_turn_lock_token`) y tres
funciones — `ai_turn_lock_acquire`, `ai_turn_lock_renew`, `ai_turn_lock_release`
—, todas `security definer`: ningún camino con sesión de usuario debe poder
trabar ni destrabar la IA de un chat ajeno. Esta migración las dejó
revocadas a `public` y concedidas a `service_role`, pero eso solo, por sí
solo, **no** las cerraba — ver "Permisos de las funciones `security
definer`" más abajo. Lo que hoy las cierra de verdad es
`20260830010000_security_definer_revoke_roles.sql`.

**Regla dura: esta migración tiene que estar aplicada y visible en PostgREST
antes de desplegar el código que la usa** (commit "El lock de turno de la IA
vence solo: un proceso muerto ya no deja muda una conversación"). Si
PostgREST no recargó el esquema, cada turno de IA falla al intentar tomar el
lock. La migración termina en `notify pgrst, 'reload schema'`, así que
normalmente se entera sola — pero verifícalo, no lo des por hecho:

```sql
-- Las dos columnas existen
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'conversations'
  and column_name in ('ai_turn_lock_until', 'ai_turn_lock_token');

-- Las tres funciones existen
select routine_name from information_schema.routines
where routine_schema = 'public'
  and routine_name in ('ai_turn_lock_acquire', 'ai_turn_lock_renew', 'ai_turn_lock_release');
```

Los permisos de estas tres (y de toda otra función `security definer` de
`public`) se verifican con la consulta única de la sección siguiente — no con
`has_function_privilege` función por función. Esta misma página llegó a
afirmar acá que `ai_turn_lock_acquire` le daba `false` a `authenticated`;
hasta el 30/8/2026 el resultado real era `true`, y ese check daba una
tranquilidad que no existía (ver más abajo).

Y una llamada real por PostgREST, con la service key, contra un uuid que no
existe:

```bash
curl -X POST "https://<tu-proyecto>.supabase.co/rest/v1/rpc/ai_turn_lock_acquire" \
  -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"p_conversation_id":"00000000-0000-0000-0000-000000000000","p_token":"chequeo","p_lease_seconds":90}'
```

Debe responder `false` (el `update` no encontró la fila) — **no un 404**. Un
404 acá es la señal de que PostgREST todavía no recargó el esquema.

**Lo que NO hace falta:** ningún `UPDATE` de reparación sobre
`ai_turn_running`. Esa columna queda (obsoleta, se elimina en una migración
posterior), el mecanismo nuevo la ignora, y las conversaciones que hoy estén
trabadas por un turno zombi se descongelan solas al desplegar — sin acción
manual.

### Permisos de las funciones `security definer`

Auditoría en el VPS el 30/8/2026: las **17 funciones `security definer`** del
esquema `public` eran ejecutables por `anon` y `authenticated`.
`security definer` salta RLS — no hay política que frene una llamada así — y
la anon key es pública: viaja al navegador. Con la anon key y sin sesión,
`POST /rest/v1/rpc/agent_metrics {"p_days":1}` devolvía HTTP 200 con métricas
por asesor, ventas y montos; `ai_turn_lock_acquire` dejaba tomar el lock de
una conversación real y silenciarla para la IA; `claim_agent_turn(integer,
integer)`, que no tiene argumentos obligatorios, dejaba robar turnos de la
cola de IA.

**Causa raíz — dos vías de privilegio, no una:** Postgres —no Supabase—
concede de fábrica `EXECUTE` a toda función nueva al pseudo-rol `PUBLIC`.
Encima, Supabase deja puesto en `public` un `alter default privileges ...
grant execute on functions to anon, authenticated, service_role` (visible en
`pg_default_acl`; lo tienen los roles `postgres` y `supabase_admin`), que le
da a `anon`/`authenticated` un grant explícito, aparte del de `PUBLIC`.
Mientras cualquiera de las dos vías siga abierta, `has_function_privilege
('anon', ...)` da `true` — `anon` hereda de `PUBLIC` — así que **hacen falta
los dos revokes, y ninguno alcanza solo**:
`revoke execute ... from public` corta la primera vía pero deja la segunda
intacta; `revoke execute ... from anon, authenticated` corta la segunda pero
deja la primera intacta. Las migraciones que quisieron cerrar esto
probaron una vía cada una y ninguna cerró nada:
`20260829020000_conversations_turn_lock_lease.sql:113-115` solo tenía el
revoke de `public` (por eso las tres funciones del lock sí quedaron cerradas
a `anon` — les faltaba la otra mitad, pero esa mitad ya la tenían);
`20260822040000_agent_turn_queue.sql:115-119` ni siquiera tiene un `revoke`,
solo grants. La primera versión de
`20260830010000_security_definer_revoke_roles.sql`, aplicada contra una
base real el 30/8/2026, cometió el error inverso: solo tenía el revoke de
`anon, authenticated` y por eso catorce de las diecisiete funciones
siguieron abiertas a `anon` pese a "verse" cerrada en el `.sql` — un revoke
incompleto se lee igual de bien que uno completo, así que **la verificación
tiene que medir `has_function_privilege` contra la base, nunca leer el
archivo**.

Lo cerraron tres migraciones del 30/8/2026:

- `20260830010000_security_definer_revoke_roles.sql` — los dos revokes por
  firma (`public` y `anon, authenticated`) más el `grant` explícito a quien
  conserva el acceso, para las 18 funciones que toca, y
  `notify pgrst, 'reload schema'`.
- `20260830020000_funciones_denegar_por_defecto.sql` — cambia el default de
  `public` para que las funciones futuras nazcan cerradas. No repara ninguna
  función existente; eso lo hace la anterior.
- `20260830030000_agent_metrics_guarda.sql` — `agent_metrics` verifica
  `is_agent()` desde adentro, como segunda línea de defensa detrás del
  revoke, por si un `grant` futuro la vuelve a abrir.
- `20260910010000_resumen_del_dia_del_asesor.sql` — nace `agent_day_summary`
  (resumen del día del asesor que llama, con los dos revokes y el grant a
  `authenticated`) y `agent_metrics` pasa a atribuir las ventas a quien
  cerró (`deal_closed_by`). No crea columnas: `assigned_at` existe desde
  20260822080000.

**No verifiques función por función.** Una sola consulta recorre todas las
`security definer` de `public` y muestra qué puede ejecutar cada rol:

```sql
select
  p.proname as funcion,
  pg_get_function_identity_arguments(p.oid) as argumentos,
  has_function_privilege('anon', p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
  has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.prosecdef
order by anon desc, authenticated desc, p.proname;
```

Qué se espera ver:

- **`anon` en `false` en todas las filas salvo `is_agent` e
  `is_supervisor_or_admin`.** Esas dos tienen que seguir en `true` para los
  tres roles a propósito: 49 políticas de RLS vivas las invocan y 48 no
  llevan cláusula `TO` (o sea que corren `TO public`, para todos los roles
  incluido `anon`). Revocarle `EXECUTE` a `anon` sobre `is_agent` convierte
  una consulta anónima a `contacts` (que hoy devuelve 0 filas) en un `42501
  permission denied for function is_agent`; revocárselo a `authenticated`
  tumba el CRM para todo el equipo. Si aparecen en `true`, es lo correcto —
  no las "arregles".
- **`authenticated` en `false`** para `ai_turn_lock_acquire`,
  `ai_turn_lock_renew`, `ai_turn_lock_release`, `claim_agent_turn`,
  `enqueue_agent_turn`, `finish_agent_turn` y `rate_limit_allow`: el grupo
  que solo llama `service_role` vía `createAdminClient()`.
- **`authenticated` en `true`** para `agent_metrics`, `agent_day_summary`, `agent_can_run` y
  `agent_spend_today`: el navegador sí las llama, siempre con sesión de
  asesor. Que una ruta corra en el servidor no basta para service_role —
  `src/app/api/agent/backlog/route.ts:50` arma su cliente con
  `createClient()` de `@/lib/supabase/server` (anon key + cookie de sesión),
  así que viaja como `authenticated`, y por eso `agent_can_run` no se pudo
  cerrar del todo.
- **`service_role` en `true` en todas las filas**, sin excepción.

### Datos que sí van en producción

- `supabase/seeds/moto_catalog_seed.sql` — catálogo de motos. Va.
- `supabase/seeds/ai_playbooks.sql` — las cinco respuestas de la IA. Va, pero
  revisa los textos desde el panel antes de encender la IA: son un borrador.
- `supabase/seed.sql` — **no va.**

### Tarifas del modelo

`model_pricing` viene con precios de ejemplo. Ajústalos desde
`/agent-control` con los reales de tu proveedor, o el costo que muestre el
panel será ficción y el tope de gasto no protegerá lo que crees.

---

## 3. Usuarios reales

Crea las cuentas del equipo desde Supabase Auth (invitación por correo). La
fila en `public.agents` se crea sola al registrarse.

Asigna los roles a mano:

```sql
update public.agents set role = 'supervisor' where id = '<uuid>';
```

Los roles importan: `supervisor`/`admin` son los únicos que pueden verificar
ventas, revertirlas, cambiar tarifas, mover el tope de gasto y editar las
respuestas de la IA. Un `agent` no puede, y eso está respaldado en RLS, no
solo en la interfaz.

**Verificación:** entra con una cuenta `agent` y comprueba que en
`/agent-control > Respuestas` no aparecen los botones de editar.

---

## 4. Canal de WhatsApp

```sql
insert into public.whatsapp_channels (display_name, phone_number, phone_number_id, waba_id, status)
values ('Principal', '+58...', '<phone_number_id>', '<waba_id>', 'connected');
```

Mientras `status` no sea `'connected'`, el CRM simula los envíos: guarda el
mensaje pero no lo manda. Sirve para probar sin gastar.

El doble check azul y "escribiendo…" (T3.1, 4/9/2026) usan el mismo
`WHATSAPP_ACCESS_TOKEN` y el mismo `phone_number_id` que un envío normal —no
hace falta ninguna variable nueva— y **no consumen cupo de conversación**:
Meta no las factura como los mensajes de plantilla/texto.

---

## 5. Webhook

Registra en Meta: `https://<tu-dominio>/api/webhooks/whatsapp`, con el
`verify_token` que pusiste en la variable.

Necesita **HTTPS y dominio público**. No funciona con `localhost`; en
desarrollo se usa un túnel (`cloudflared tunnel --url http://localhost:3000`).

**Verificación:** el handshake de Meta debe dar verde al registrar. Después,
manda un mensaje real al número y comprueba que aparece en la bandeja.

**Salud del número y estado de plantillas (T3.4, paso manual del operador):**
en el panel de Meta for Developers, dentro de la app → WhatsApp →
Configuration → Webhook fields, suscribir además de `messages` estos tres
campos: `message_template_status_update`, `phone_number_quality_update` y
`account_update`. Sin suscribirlos, el CRM sigue funcionando igual —son
puramente informativos— pero la tarjeta "Salud del número" de Control de IA
(`/agent-control`) se queda en "sin datos" para siempre, y una plantilla
pausada o un número en riesgo de perder límite de mensajería no se van a
notar hasta que un cliente reclame.

---

## 6. Antes de encender la IA

La IA arranca encendida. Antes de que hable con un cliente real:

1. **Revisa las cinco respuestas** en `/agent-control > Respuestas`. Los
   textos del seed son un borrador.
2. **Configura los links** de catálogo y niveles de Cashea, que quedaron
   vacíos a propósito.
3. **Pon un tope de gasto diario.** Sin tope, una ráfaga de mensajes gasta sin
   límite. Empieza conservador; el panel muestra cuánto se lleva consumido.
4. **Prueba con el simulador** de `/agent-control`, que corre sobre una
   conversación de prueba y nunca toca un número real.
5. **Ten a mano el interruptor global**, que apaga la IA en todo el CRM de una
   vez.

Si un turno se cae a mitad de camino (crash, redeploy), la conversación queda
bloqueada como máximo 90 segundos —`TURN_LOCK_LEASE_SECONDS` en
`src/lib/ai/conversation-lock.ts`— y no para siempre como con el booleano de
antes. Mientras el turno sigue vivo, un latido renueva ese lease cada 30
segundos (`TURN_LOCK_RENEW_SECONDS`), así que un turno normal nunca lo deja
vencer.

---

## 7. Desplegar la aplicación

### Requisito: Node 22 o más

`whatwg-url`, que entra como dependencia transitiva, exige `>=22.14`. Con
Node 20 la instalación avisa `EBADENGINE`. Está declarado en `engines` del
`package.json` y fijado en el Dockerfile y en el CI.

### Desde tu máquina, a un servidor por SSH (lo más corto)

```bash
cp .env.production.example .env.production   # y complétalo
./scripts/deploy.sh usuario@tu-servidor
```

`deploy.sh` valida la configuración **antes de tocar el servidor**, comprueba
que allá haya Docker y que el dominio le resuelva, copia el proyecto —sin
`node_modules` ni `.git` ni respaldos—, levanta el stack, espera a que el CRM
responda sano y verifica el TLS desde fuera. Si algo falla, para y dice qué
mirar. Volver a correrlo actualiza el despliegue.

El `.env.production` viaja aparte y queda en el servidor con permisos `600`.

### En el propio servidor

```bash
cp .env.production.example .env.production   # y complétalo
./scripts/preflight.sh                       # revisa antes de arrancar
docker compose --env-file .env.production up -d
```

El `--env-file` no sobra: sin él Compose lee `.env` para resolver los `${...}`
del archivo, `DOMAIN` llega vacío y Caddy no pide certificado para ningún
dominio.

`preflight.sh` no deja pasar lo que se puede detectar sin encender nada: una
variable que falta, la anon key puesta donde va el service role, la URL de
Supabase apuntando todavía a localhost, un `CRON_SECRET` de juguete o una
versión de Node insuficiente. Sale con error si algo de eso pasa.

`docker compose` levanta tres cosas:

- **app** — el CRM, con `HEALTHCHECK` contra `/api/health`.
- **caddy** — TLS automático de Let's Encrypt, más cabeceras de seguridad. Por
  eso el dominio tiene que resolver a este servidor **antes** de arrancar: si
  no, el certificado no se emite.
- **cron** — procesa cada minuto lo que quede pendiente en la cola de turnos
  (cada 5 minutos hasta el 7/9/2026: ver "Rampa de los topes" más abajo).
  Desde el plan "La tasa BCV se lee cuatro veces al día" (25/9/2026) el mismo
  bucle también pregunta cada minuto si toca releer el BCV (`/api/cron/bcv-refresh`):
  el shell no calcula horarios, la ruta decide contra `BCV_READ_HOURS`
  (00/06/12/16/17/18 hora de Venezuela, `shouldRefetchBcv` en `bcv-schedule.ts`) si
  de verdad hace falta salir a la red o si la llamada es solo una lectura de
  la base.

**Verificación:**

```bash
docker compose --env-file .env.production ps   # los tres arriba, app en "healthy"
curl https://<tu-dominio>/api/health    # 200
```

### En Dokploy

Dokploy despliega desde un repositorio Git, así que el proyecto tiene que estar
en uno. Privado: el `.env.production` no se versiona, pero el código sí es del
negocio.

Create Service → **Compose**, Provider **Git**, Compose Path
`./docker-compose.dokploy.yml`. Lo de `.env.production` se pega en la pestaña
**Environment** —de ahí Dokploy arma el `.env` que lee el stack—, y el dominio
va en **Domains**, apuntando al servicio `app`, puerto 3000, con Let's Encrypt.

Ese compose es este mismo stack menos Caddy: Dokploy ya trae Traefik en los
puertos 80 y 443, y dejar Caddy no es redundante sino que impide que el stack
levante. Las cabeceras de seguridad que ponía el Caddyfile las pone ahora la
propia aplicación, en `headers()` de `next.config.ts`, así que ya no dependen
de qué proxy haya delante.

El DNS tiene que apuntar al servidor **antes** de desplegar, igual que con
Caddy: el certificado se emite al arrancar.

`preflight.sh` no corre en Dokploy —no hay `.env.production` allá—, así que
pásalo localmente contra tu copia antes de pegar las variables en el panel.

**Dokploy NO aplica migraciones.** El `compose.deploy` solo reconstruye y
levanta la imagen de `app`; no hay ningún paso de `supabase db push` ni
equivalente en el pipeline de Dokploy. Si el commit que se despliega trae una
migración nueva (título con `[migración]`), el orden es:

1. Respaldo (`scripts/backup.sh`, ver §8).
2. Aplicarla a mano contra el contenedor `supabase-db`, con `psql -1 -v
   ON_ERROR_STOP=1` (desde el 16/9/2026, migración `20260916010000`: sin
   `-1` cada sentencia corre en su propia transacción implícita y un `set
   local lock_timeout` queda en un NO-OP silencioso; sin `ON_ERROR_STOP=1`,
   si una sentencia de en medio falla psql sigue con las siguientes y sale
   con código 0, dejando el esquema a medias. Con `-1`: o entra la
   migración ENTERA, o no entra nada):
   ```bash
   docker exec -i supabase-db psql -U postgres -d postgres \
     -1 -v ON_ERROR_STOP=1 \
     < supabase/migrations/<archivo>.sql
   ```
3. Registrarla en `supabase_migrations.schema_migrations` (la migración no se
   registra sola) para que `supabase db push` no intente reaplicarla
   más adelante:
   ```sql
   insert into supabase_migrations.schema_migrations (version, name)
   values ('<timestamp>', '<nombre_del_archivo_sin_extension>');
   ```
4. Solo entonces `compose.deploy` (o el redeploy desde el panel de Dokploy)
   para que el código que asume la migración ya aplicada no corra contra un
   esquema viejo.

**CORRECCIÓN del 25/9/2026 (plan "La búsqueda encuentra lo que el cliente
pide"): "push a `main` NO despliega" era FALSO — desde el 21/9/2026 esta
sección lo daba por cierto (y una corrección anterior, también del
21/9/2026, ya lo había escrito así), pero el operador lo verificó contra el
VPS el 25/9/2026: el commit `34a5b65` se pusheó a las 05:40:18 UTC y
Dokploy desplegó SOLO, sin que nadie lo lanzara a mano, a las 05:42
(contenedor recreado, dominio respondiendo 200). Push a `main` SÍ
despliega — Dokploy está configurado para redesplegar en cada push a esa
rama. Por eso una entrega con migración (o que necesite verificarse ANTES
de que el código llegue a producción) no se pushea a `main`: se pushea a
una rama `entrega/<nombre>`, el VPS aplica la migración contra la base
real y recién después hace `git checkout main && git merge --ff-only
entrega/<nombre> && git push origin main` — ese fast-forward es lo que
dispara el deploy. Los pasos de abajo (de antes de esta corrección) siguen
describiendo bien EL ORDEN entre migración/variable/código; lo único que
cambió es CUÁNDO se pushea a `main`: nunca antes de que la migración ya
esté aplicada.**

**Cuando el deploy lleva migración Y una variable de entorno nueva**
(caso de la corrida "La IA ve lo que llega", 8/9/2026, migración
`20260908010000` + `AI_AGENT_REASONING`): la variable va ANTES que el
código, porque el contenedor nuevo lee el Environment al arrancar y el
código llegaría antes que la base y que la variable si no se ordena así.
Orden completo (con la corrección de arriba: el paso 4 es el push/merge a
`main`, no un redeploy manual aparte):

1. Respaldo (`scripts/backup.sh`, ver §8).
2. La variable nueva (`AI_AGENT_REASONING=off` en el caso de esa corrida)
   en la pestaña **Environment** de Dokploy, **sin desplegar todavía**.
3. Migración a mano contra `supabase-db` (pasos 2-3 de arriba) y su
   registro en `supabase_migrations.schema_migrations`.
4. Recién ahora, el fast-forward de `main` a la rama de la entrega (o el
   redeploy desde el panel si el código ya estaba en `main`): ESO es lo que
   dispara el deploy.
5. Verificar en los logs del contenedor nuevo que NO aparece el warning
   `reasoningEffort is not supported` (confirma que la variable llegó antes
   que el código que la lee) y que `reconciliador_encolo_huerfanas`
   aparece con `encoladas` alto UNA sola vez en los primeros minutos —las
   conversaciones mudas que la corrida libera de golpe: esperado, no un
   bug.

**Verificación:**

```bash
curl -I https://<tu-dominio>          # 200, con strict-transport-security
curl https://<tu-dominio>/api/health  # 200
```

**Los logs del contenedor sobreviven al deploy desde el 22/9/2026** (T8, plan
"Nada se pierde en un corte ni en un deploy"). El servicio `app` de
`docker-compose.dokploy.yml` trae `logging: { driver: journald, options: {
tag: "sbk-crm-app" } }`. El driver por defecto (`json-file`) guarda los logs
DENTRO del contenedor, y Dokploy recrea el contenedor en cada deploy — se
lleva los logs con él; el 21/9/2026 esto impidió comparar la tasa de cortes
app↔PostgREST entre dos versiones desplegadas el mismo día, no había con qué.
Con journald los logs quedan en el propio VPS (`/var/log/journal`,
persistente) y sobreviven al recreate:

```bash
journalctl -o cat CONTAINER_TAG=sbk-crm-app --since "2h" | jq
```

`docker logs <contenedor>` sigue funcionando igual que siempre con este
driver — nada se pierde, journald es un destino adicional, no un reemplazo.
**No hay nada que fusionar a mano.** Dokploy REGENERA el `docker-compose`
completo en cada deploy a partir del archivo del repo, inyectando los labels
de Traefik desde su pestaña Domains — lo que en el servidor puede parecer
"un compose editado a mano" es en realidad una reserialización de YAML hecha
por la propia Dokploy; el bloque `logging:` viaja con el resto del archivo,
sin ningún paso extra.

Lo que sí conviene verificar tras el PRIMER deploy con este cambio:

- Que el dominio sigue respondiendo (`curl -I https://<tu-dominio>`, arriba).
- Que el contenedor conserva los labels de Traefik que Dokploy le inyecta:
  ```bash
  docker inspect <contenedor-app> --format '{{json .Config.Labels}}' | jq
  ```
  Si faltan los `traefik.*`, el dominio cae a 502 — volver a desplegar desde
  el panel de Dokploy (no a mano) suele bastar.

**Un `git reset --hard` A MANO en el servidor, fuera de un deploy real de
Dokploy, sí tira los labels de Traefik** — el dominio cae a 502 hasta el
próximo despliegue desde el panel, porque esa reserialización de YAML solo la
hace Dokploy al desplegar, no algo que viva en el repo. No tocar el checkout
del servidor a mano; si hace falta revertir, revertir el commit en Git y
dejar que Dokploy redespliegue.

Prerrequisitos de journald ya verificados por el VPS el 21/9/2026:
`/var/log/journal` existe y es persistente, 422 MB usados, 162 GB libres, sin
tocar `journald.conf`.

### Solo la imagen, sin compose

```bash
docker build -t sbk-motorcycles-crm \
  --build-arg NEXT_PUBLIC_SUPABASE_URL="https://<proyecto>.supabase.co" \
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY="<anon-key>" .

docker run -d -p 3000:3000 --env-file .env.production --restart unless-stopped sbk-motorcycles-crm
```

Las `NEXT_PUBLIC_*` van como `--build-arg` **y** en el `.env.production`: se
incrustan en el bundle al compilar, así que en tiempo de arranque ya es tarde.
No son secretos — la anon key está pensada para viajar al navegador y la
protege RLS. Lo que **nunca** va en un build-arg es la `SUPABASE_SERVICE_ROLE_KEY`.

La imagen corre como usuario sin privilegios y trae `HEALTHCHECK` contra
`/api/health`, así que el orquestador reinicia el contenedor solo si el CRM
deja de alcanzar la base.

### Sin Docker

```bash
npm ci && npm run build
node .next/standalone/server.js     # con las variables en el entorno
```

Detrás de un reverse proxy (Caddy, nginx) que termine TLS. El webhook de Meta
exige HTTPS.

### El stack ya se probó entero

No solo la sintaxis del compose: se levantaron los tres servicios juntos
contra una base real y se comprobó de punta a punta.

| Comprobación | Resultado |
|---|---|
| `app` alcanza la base y queda `healthy` | ✅ |
| HTTPS a través de Caddy | 200 |
| HTTP redirige a HTTPS | 308 |
| HSTS, `X-Frame-Options`, `nosniff` | presentes |
| Cabecera `Server` oculta | ✅ |
| El login no filtra credenciales | ✅ |
| El cron procesa la cola con su token | `{"ok":true}` |
| El cron sin token | 401 |
| El cron relee el BCV con su token | 200, `refreshed` según toque o no |
| El cron de BCV sin token | 401 |

De ahí salió `extra_hosts`, que hace falta si Supabase corre en el mismo
servidor: en Linux `host.docker.internal` no existe sin esa línea.

### Ráfagas de mensajes

Meta entrega casi siempre **un POST por mensaje**. Sin nada que lo modere, un
cliente que escribe «hola» / «quiero un carburador» / «para una Bera» recibía
tres respuestas sueltas, cada una sin el contexto de las siguientes.

La cola espera **6 segundos de silencio** antes de atender: cada mensaje nuevo
corre esa ventana hacia adelante, así que una ráfaga termina siendo un solo
turno con el hilo completo. Y si el cliente escribe justo mientras la IA está
respondiendo, el turno vuelve a la cola en vez de descartarse.

El valor está en `DEBOUNCE_SECONDS` (`src/lib/ai/queue.ts`). Por debajo de 5
casi no agrupa; por encima de 15 el cliente cree que lo ignoraste.

### Cron de la cola de turnos

Los turnos de la IA se encolan y se procesan aparte, para que un reinicio a
mitad de camino no se lleve la respuesta de un cliente. El camino normal es
que el propio webhook procese lo que encola; el cron es la red de seguridad
para lo que ese camino no cubre — el proceso que murió a mitad, o el turno
que falló y espera otro intento.

Define `CRON_SECRET` (una cadena larga y aleatoria) y llama cada minuto:

```cron
* * * * * curl -fsS -X POST https://<tu-dominio>/api/cron/process-queue -H "Authorization: Bearer $CRON_SECRET" > /dev/null
```

Desde el plan "La tasa BCV se lee cuatro veces al día" (25/9/2026), sumar
otra línea de cron con el mismo `CRON_SECRET` contra `/api/cron/bcv-refresh`
(en Dokploy ya lo hace el propio servicio `cron` del compose, ver más
arriba): el minuto no fuerza nada, la ruta decide contra
`BCV_READ_HOURS`/`shouldRefetchBcv` (00/06/12/16/17/18 hora de Venezuela) si de
verdad toca salir a bcv.org.ve.

```cron
* * * * * curl -fsS -X POST https://<tu-dominio>/api/cron/bcv-refresh -H "Authorization: Bearer $CRON_SECRET" > /dev/null
```

Cada 5 minutos hasta el 7/9/2026: con los topes de turnos calibrados a ~4/min
esa lentitud se creía el freno de emergencia, pero no lo era — ver "Rampa de
los topes" más abajo. Desde T3 de esta corrida la cola se despierta sola a
los 3-30 s cuando una pasada difiere un turno por ritmo (20 s), por cupo (3 s)
o por lock tomado (30 s) — el reintento de un turno que FALLÓ (30 s) queda
afuera a propósito: reintentar un error en caliente tiende a pegarle al mismo
muro, y ese caso lo sigue cubriendo el cron. El cron también sigue siendo la
única red para lo que la continuación no puede ver: el proceso que murió
antes de reencolarse, el turno que Redis perdió del todo, y un atraso más
grande que lo que una sola pasada intenta de una vez (`AGENT_QUEUE_MAX_PER_RUN`,
30 por defecto) cuando esa pasada logra procesar su cupo entero sin que nada
se rechace — ahí no queda ningún turno "frenado" que la continuación pueda
registrar, así que no se programa nada y el resto de la cola espera al cron o
al próximo mensaje entrante. El freno de emergencia real sigue siendo
`agent_can_run()` (interruptor global + tope de gasto diario), consultado en
CADA turno.

Sin `CRON_SECRET` el endpoint responde 503 y no procesa nada: dispara turnos
de IA, o sea gasto, así que falla cerrado siempre.

Para ver qué quedó atascado:

```sql
select conversation_id, status, attempts, last_error from public.agent_turn_queue;
```

Una fila en `failed` con 3 intentos ya no se reintenta sola: revisa
`last_error` y, si corresponde, vuelve a encolarla con
`select public.enqueue_agent_turn('<conversation_id>')`.

### Rampa de los topes

Medido en producción el 7/9/2026 (88 turnos): el turno completo tarda 7,2 s
de mediana. Lo que espera el cliente no es el modelo, es la cola —11,2 min de
mediana, p90 32 min, hasta 90 min— porque tres frenos estaban calibrados a
~4 turnos/min contra una demanda real de 2,54 conversaciones/min de media
(picos de 6): `AGENT_MAX_TURNS_PER_MINUTE=4`, `AI_MAX_REQUESTS_PER_MINUTE=15`
sin subir junto con él (15 peticiones/min son 4,4 turnos/min, no 15, porque un
turno gasta ≈3,4 peticiones) y el cron cada 5 minutos con tope 10 por pasada
(2 turnos/min de red de seguridad). El techo de 20/min que justificaba el 15
no existe: era de la cuenta gratuita de OpenRouter.

El operador sube las cinco variables a mano en la pestaña Environment de
Dokploy, un escalón a la vez, verificando las señales de abajo entre uno y
el siguiente:

| Variable | Escalón 1 | Escalón 2 |
|---|---|---|
| `AGENT_MAX_TURNS_PER_MINUTE` | 10 | 30 |
| `AI_MAX_REQUESTS_PER_MINUTE` | 40 | 120 |
| `AI_MAX_CONCURRENT_REQUESTS` | 6 | 12 |
| `AGENT_MAX_CONCURRENT_TURNS` | 4 | 8 |
| `AGENT_QUEUE_MAX_PER_RUN` | 30 | 30 |

Señales a vigilar en cada escalón, antes de subir al siguiente:

- `cola_ritmo_al_tope` baja de frecuencia (si no baja, el tope de turnos
  sigue por debajo de la demanda real).
- `ia_ritmo_al_tope` NUNCA aparece (si aparece, `AI_MAX_REQUESTS_PER_MINUTE`/
  `AI_MAX_CONCURRENT_REQUESTS` quedaron por debajo de lo que
  `AGENT_MAX_TURNS_PER_MINUTE` ahora permite pedir).
- Cero respuestas 429 del proveedor en los logs.
- `redis-cli zcard liminal:agent:turns` tiende a 0 entre ráfagas (la cola no
  se queda con un remanente permanente).

Vuelta atrás en cualquier momento: bajar `AGENT_MAX_TURNS_PER_MINUTE` en
Dokploy. Se lee en cada pasada de la cola, así que no hace falta tocar código
ni base — pero el Environment de Dokploy solo llega al contenedor con un
redeploy (~20 s de corte, sin rebuild de imagen si no cambió el código). El
freno de emergencia real —`agent_can_run()`, interruptor global + tope de
gasto diario, consultado en CADA turno— no depende de ninguno de estos
números.

### Monitoreo

Apunta un monitor externo —UptimeRobot, Better Stack, el que uses— a
`https://<tu-dominio>/api/health` cada minuto. Devuelve **200** solo si el CRM
alcanza la base y tiene sus variables; **503** en cualquier otro caso, con el
detalle de qué falló. No expone versiones ni credenciales.

---

## 8. Respaldos

Los scripts están hechos y **probados restaurando de verdad**:

```bash
export DATABASE_URL="postgresql://usuario:clave@host:5432/postgres"

./scripts/backup.sh                     # deja backups/sbk-<fecha>.sql.gz
./scripts/restore.sh backups/sbk-20260822-030000.sql.gz
```

En cron, un respaldo diario a las 3 de la mañana:

```cron
0 3 * * * cd /ruta/al/crm && DATABASE_URL='...' BACKUP_DIR=/var/backups/sbk ./scripts/backup.sh >> /var/log/sbk-backup.log 2>&1
```

`RETENTION_DAYS` (30 por defecto) controla cuántos días se guardan.

### Prueba de restauración

Se verificó el ciclo entero contra la base local: respaldar, **tirar el
esquema `public` completo** y restaurar. Todo volvió — 5 conversaciones, 18
mensajes, 31 familias de motor, 3 usuarios, 12 funciones, 40 políticas RLS,
9 triggers, y el bucket seguía privado.

De esa prueba salieron tres fallas que ningún script sin probar detecta:

1. Volcar los esquemas `auth` o `storage` completos aborta con *"must be
   owner of table"* por tablas internas de Supabase.
2. El `--clean` de `pg_dump` aborta a mitad porque un trigger de `auth.users`
   depende de una función de `public`, y deja la base **peor que antes**.
3. El volcado ya trae su `CREATE SCHEMA public`, así que el restore debe
   tirar el esquema sin recrearlo.

**Repite esta prueba contra una base de repuesto cada tanto.** Un respaldo que
nunca se restauró no es un respaldo.

### Lo que los scripts NO respaldan

Los **archivos del bucket** (fotos, audios, comprobantes). `storage.objects`
guarda las rutas, no el contenido. Para eso:

- Supabase gestionado: los respaldos del plan ya lo cubren.
- Self-hosted: incluye el volumen de Storage en el respaldo del servidor.

---

## 9. Lo que todavía no existe

Honestidad sobre el estado, para que nadie se lleve una sorpresa:

- **Sigue sin haber agregador de registros ni alertas — lo que cambió el
  22/9/2026 (T8, plan "Nada se pierde en un corte ni en un deploy") es que
  los logs YA NO se pierden en cada deploy.** El código emite una línea JSON
  por evento (`{"level","event","ts",...}`), lista para que Loki, Datadog o
  CloudWatch la indexen sin parsear texto, y oculta solo los valores
  sensibles; con `logging: driver: journald` (ver §7 → "En Dokploy") esa
  salida ahora vive en `/var/log/journal` del propio VPS y sobrevive al
  `recreate` del contenedor en cada deploy — antes se iba con el contenedor
  viejo, y comparar la tasa de un evento entre dos versiones desplegadas el
  mismo día era imposible por falta de datos, no de análisis. Sigue faltando
  apuntar un recolector de verdad (Loki/Datadog/CloudWatch) a
  `journalctl`/`docker logs` y armar las alertas — hoy la única forma de
  mirar estos eventos es un `journalctl ... | jq` a mano (§12). Los eventos
  que merecen una alerta real: `cola_encolar_fallido`, `cola_turno_fallido`,
  `webhook_sin_secreto_en_produccion`, `webhook_firma_invalida`,
  `identidad_reescrita` (una reescritura de la guarda de identidad funcionó:
  vale la pena contarlas), `identidad_bloqueada` (un turno terminó escalado
  por esta guarda) y, desde el 22/9/2026, `webhook_mensaje_no_guardado`/
  `webhook_contacto_no_guardado`/`webhook_conversacion_no_creada`
  (persistencia perdida, con o sin reintento de Meta), `base_agotada` (un
  corte de la base que ni el reintento del cliente admin pudo resolver) y
  `turno_llamadas_no_escritas` (la telemetría de un turno no se pudo volcar
  — no afecta al cliente, pero sí a la visibilidad de §12).
- **Un solo token de WhatsApp** para todos los canales. Con más de un número
  hay que extender `whatsapp_channels`.
- **La PII no está cifrada en reposo.** Cédula, dirección y teléfono se
  guardan en claro. Están protegidos por RLS y por la sesión, pero quien
  tenga acceso a la base los ve.

---

## 10. Lista operativa de v1.1 (14/9/2026, actualizada el 15/9)

Lo que el código de la corrida "La voz cercana y la espera visible" NO
reemplaza: son tareas del operador desde el panel (`/agent-control`, la
bandeja y Dokploy). Nacen de la auditoría "72 horas en el buzón" (727
conversaciones, 11/9 → 14/9) y del reporte directo del cliente. Sin
O1–O6 hechas no se etiqueta `v1.1`.

| # | Qué | Por qué | Cómo se verifica |
|---|---|---|---|
| O1 | Contactar a los 80 leads sin respuesta (CSV de la auditoría), empezando por los 11 del viernes y los 29 del domingo. | 3 ventas perdidas y 47 en riesgo ya contadas. | Píldora "Pendientes" baja; los 80 tienen respuesta de asesor. |
| O2 | **Encender "Consulta de productos"** en Control IA tras confirmar que el inventario del 11/9 está al día. | 99 de 151 preguntas sin respuesta propia son precio/existencia; es la causa principal del tono "te paso con un asesor". Desde el 25/8 nunca estuvo encendida. | Un turno de consulta muestra `buscarRepuesto` en `agent_turns`; la tasa de escaladas por `intencion_compra` baja de 438/480. |
| O3 | **Ya no hace falta reemplazar los escenarios de saludo**: desde el 15/9 la IA los ignora (fase 0 descarta todo escenario cuyo texto empiece con hola/buenas/bienvenid…) y saluda sola, por franja, una vez por conversación. Opcional: apagar los tres escenarios de saludo (quitan ruido del log). **Obligatorio:** a cualquier escenario que deba seguir saliendo y cuyo texto empiece saludando, quitarle el saludo del inicio (si no, la IA lo ignora); unificar a "tú" los escenarios con "usted"; estrechar el disparador de la despedida ("Gracias por preferirnos") a *cuando el cliente se despide y no queda nada pendiente*. Antes del push: `select name, left(response_text, 40) from ai_playbooks where is_active` para ver cuáles empiezan saludando. | Decisiones 1, 2 y 4 del plan del 14/9 y 5 del 15/9. El cliente configuró escenarios de saludo y "la IA no funcionaba": el texto y la franja escritos a mano fallaban por hora. | `agent_turns.playbook_id` nunca apunta a un escenario cuyo `response_text` empiece saludando; el log `escenarios_saludo_ignorados` nombra solo escenarios de saludo. |
| O4 | Confirmar el horario del domingo (¿9:30–16:00 o 9:00–16:30?) y corregir `business_hours` en el panel. | La IA dice el horario tal cual está cargado, y desde T7 lo responde ella misma sin escalar. | `turnClockLine` en un turno de domingo. |
| O5 | Cargar la biblioteca con las respuestas validadas de la sección 2 de la auditoría: horario, taller y precios de referencia, métodos de pago aceptados/rechazados (Binance sí, Zelle no), compatibilidades frecuentes, guía MRW y tiempos, Cashea (error de envío gratis), garantía y cambios, RCV. Revisar los enlaces de Drive del catálogo (fallaron 12/9 y 13/9). | 52 preguntas de política sin respuesta propia; hoy la biblioteca tiene 6 entradas. | `consultarBiblioteca` devuelve resultados en esos turnos. |
| O6 | Roster: marcar "Fuera del reparto" a quien no está de turno (fin del día, domingo). No devolver conversaciones a la IA en masa mientras tengan escalada abierta: reasignar. | `claim-agent.ts` reparte por esa bandera; la devolución masiva del 13/9 re-escaló 63 casos y quitó el asesor a 11 leads del viernes. Desde T4 un "gracias" con escalada abierta ya no recibe despedida, pero el lead sigue sin dueño. | Escaladas fuera de horario caen en "Sin dueño" (visibles) en vez de en un asesor ausente. |
| O7 | Rampa de ritmo: pasar `AGENT_MAX_TURNS_PER_MINUTE` 30→40 y `AI_MAX_REQUESTS_PER_MINUTE` 120→160 juntas en Dokploy (las cinco variables suben juntas, ver "Rampa de los topes"; redeploy). | 138 topes de 30/min en 72 h. | `ia_ritmo_al_tope` desaparece en hora pico; `cola_ritmo_al_tope` baja. |
| O8 | Pedir al Claude del VPS revisar los cortes de conexión con la base: `docker logs` del contenedor de la app y de PostgREST/pooler alrededor de los 13 `turno_interruptor_no_consultable` y los 41 `webhook_error_actualizar_estado`; límites de conexiones del pooler; reinicios de contenedores. | Hallazgo 10 de la auditoría. Con T5 el síntoma deja de disfrazarse de "IA apagada", pero la causa es del VPS. | Cero `turno_interruptor_no_consultable` en 48 h. |

### Despliegue de v1.1 (15/9/2026, antes del push y en este orden)

**Corrección del 25/9/2026: "el push a main no despliega" era falso (ver la
corrección grande en §7 → "En Dokploy"); esta sección describe un deploy que
ya ocurrió el 15/9/2026 y se deja tal cual, pero el orden real desde el
25/9/2026 en adelante es aplicar la migración ANTES de pushear a `main` (o
pushear a una rama `entrega/<nombre>` y hacer fast-forward recién con la
migración ya aplicada), no pushear y esperar a un deploy manual aparte.**

Todo lo que necesita la base va ANTES del deploy, que es un paso aparte
desde Dokploy (el push a `main` no despliega).

1. Confirmar que producción sigue en `38a540e` (`git log --oneline
   38a540e..HEAD` da los commits del 14/9 y del 15/9).
2. Respaldo (`scripts/backup.sh`, §8).
3. Aplicar y registrar en `supabase_migrations.schema_migrations`, en este
   orden: `20260914010000_intenciones_y_traspasos_completos.sql` y
   `20260915010000_marca_sbk_motors.sql`. Verificar por efecto, no por
   registro: `pg_get_constraintdef` de `agent_turns_intent_check`,
   `conversations_intent_check` y `conversation_handoffs_reason_check`
   contiene `fuera_de_tema`/`cortesia_tras_escalada`; `select description
   from knowledge_categories where name = 'La tienda'` dice SBK Motors;
   `select count(*) from supabase_migrations.schema_migrations` → 70. Los
   dos tests SQL (`tests/intenciones_y_traspasos_completos.sql`,
   `tests/marca_sbk_motors.sql`) revierten su transacción y pueden
   correrse contra producción.
4. `select name, left(response_text, 40) from ai_playbooks where is_active`
   y avisar al operador cuáles empiezan saludando: la IA los va a ignorar
   (O3).
5. O7 en Dokploy → Environment (`AGENT_MAX_TURNS_PER_MINUTE=40`,
   `AI_MAX_REQUESTS_PER_MINUTE=160`), sin desplegar: el deploy del paso
   siguiente las carga.
6. `git push origin main`. Mirar el CI (API de Actions: `head_sha`,
   `conclusion`) y `docker logs` del contenedor nuevo: el primer turno
   nuevo deja `escenarios_saludo_ignorados` si quedan escenarios de saludo;
   no deben aparecer `turno_bitacora_no_escrita` ni
   `turno_intencion_no_guardada` (si aparecen, la migración del 14/9 no
   está aplicada).


### Verificación en producción a 48 h y etiqueta v1.1

A las 48 h del despliegue, repetir sobre la base de producción (solo
lectura) las cifras de la auditoría y compararlas:

| Métrica | Antes (72 h al 14/9) | Meta |
|---|---|---|
| **Saludo con la franja correcta y una sola vez por conversación** (invierte la métrica del 14/9, que pedía cero saludos por franja): primer mensaje de la IA por conversación creada en la ventana que NO abre con el saludo de su franja (hora Caracas de `created_at`); y mensajes de la IA posteriores al primero que abren con `buen*`/`hola` | 3 con franja mal; saludos a mitad de conversación | 0 y 0 (excluir turnos con `playbook_id`, que no saludan por diseño) |
| Mensajes de la IA con "SBK Motorcycles" | todos los saludos | 0 |
| `identidad_bloqueada` con fragmento "agente" | no medido | 0 |
| Despedidas de la IA con escalada abierta | no medidas | 0; `cortesia_tras_escalada` > 0 solo si hubo el caso |
| Objetos de audio nuevos en `whatsapp-media` terminados en `.bin` | 100 % | 0 |
| Promesas "un asesor te atiende" que apagaron `awaiting_reply` | 170 ≥ 30 min invisibles | 0 (todas `is_auto_reply`) |
| Repeticiones de "¿qué repuesto buscas?" ante adjuntos sin texto | hasta 10 por chat | ≤ 1 por racha |
| `agent_turns` con `intent = 'fuera_de_tema'` | 0 (rechazados) | = a los turnos fuera de tema del log |
| Escaladas por `intencion_compra` (con catálogo encendido, O2) | 438 / 480 | < 250 |
| Lectura de tono: 20 respuestas de la IA elegidas al azar | "tajante" | ≥ 16 con reconocimiento + explicación (rúbrica de "CÓMO SUENAS") |

Consultas de apoyo (solo lectura):

```sql
-- 15/9/2026: primer mensaje de la IA por conversación creada en 48 h,
-- ¿abre con el saludo de su franja? (meta: saludo_mal = 0)
with primeras as (
  select distinct on (m.conversation_id) m.conversation_id, m.content,
         (m.created_at at time zone 'America/Caracas') as hora_local
  from messages m join conversations c on c.id = m.conversation_id
  where m.sender_type = 'ai' and c.created_at > now() - interval '48 hours'
  order by m.conversation_id, m.created_at
)
select count(*) filter (where content !~* ('^\s*[¡!]?\s*' || case
  when extract(hour from hora_local) < 12 then 'buenos d[ií]as'
  when extract(hour from hora_local)*60 + extract(minute from hora_local) <= 19*60 then 'buenas tardes'
  else 'buenas noches' end)) as saludo_mal, count(*) as total
from primeras;
-- saludos repetidos: mensajes de la IA que no son el primero y abren saludando (meta: 0)
select count(*) from messages m
 where m.sender_type = 'ai' and m.created_at > now() - interval '48 hours'
   and m.content ~* '^\s*[¡!]?\s*(hola|buen[oa]s)'
   and exists (select 1 from messages p where p.conversation_id = m.conversation_id
               and p.sender_type = 'ai' and p.created_at < m.created_at);
-- el nombre viejo (meta: 0)
select count(*) from messages where sender_type = 'ai'
   and created_at > now() - interval '48 hours' and content ilike '%SBK Motorcycles%';
-- saludos por franja que todavía salen (meta: 0)
select count(*) from messages
 where sender_type = 'ai' and created_at > now() - interval '48 hours'
   and content ~* '^\s*[¡!]?\s*buen[ao]s? (d[ií]as|tardes|noches)';
-- textos de la IA en el turno que escaló que NO quedaron como auto_reply (meta: 0)
select count(*) from messages m
  join agent_turns t on t.conversation_id = m.conversation_id
 where m.sender_type = 'ai' and m.is_auto_reply = false
   and t.action = 'escalated'
   and m.created_at between t.created_at and t.created_at + interval '2 minutes'
   and m.created_at > now() - interval '48 hours';
-- fuera de tema registrados (meta: igual a los del log)
select count(*) from agent_turns where intent = 'fuera_de_tema'
   and created_at > now() - interval '48 hours';
-- cortesías calladas con escalada abierta y escaladas
select reason, count(*) from conversation_handoffs
 where created_at > now() - interval '48 hours'
   and reason in ('cortesia_tras_escalada', 'escalada', 'escalada_sin_asesor')
 group by reason;
```

Con eso en verde y O1–O6 hechas: `git tag -a v1.1 -m "SBK CRM v1.1
estable: la voz de mostrador con nombre propio"` sobre el commit desplegado, y
push del tag.

---

## 11. Entrega de "Seba atiende el mostrador" + "Nada sin leer, un solo catálogo y la factura Saint" + "Seba sale sin pisar a nadie" (19/9/2026)

Producción se midió por última vez en `3802fad` el 18/9/2026 (base en
`20260915010000`, árbol y base coincidían). Todo lo commiteado después —las
tres migraciones de "La IA no vuelve a pedir lo que ya pidió"/Seba
(`20260916010000`, `20260917010000`, `20260917020000`), la corrida completa
de "Seba atiende el mostrador", "Nada sin leer, un solo catálogo y la
factura Saint" (migraciones `20260918010000`/`20260918020000`) y las
correcciones de "Seba sale sin pisar a nadie" (T1-T3, T5, T6, T7, T8, T10,
sin migración propia — solo TOCA las cinco de arriba, editadas antes de que
ninguna saliera de la máquina) — sigue pendiente de entrega. **Antes de
calcular qué falta por entregar, confirmar en qué commit está producción de
verdad** (`produccion..HEAD`, nunca el HEAD local): puede haber cambiado
desde el 18/9 si otra sesión ya entregó parte de esto. El reporte por
commit de "Nada sin leer, un solo catálogo y la factura Saint" ya está
escrito aparte —
`docs/entregas/2026-09-19-nada-sin-leer-un-solo-catalogo-y-la-factura-saint.md`—
y el de "Seba sale sin pisar a nadie" en
`docs/entregas/2026-09-19-seba-sale-sin-pisar-a-nadie.md`: esta sección da
el ORDEN operativo completo, los dos documentos dan el detalle commit por
commit.

**Nota de estado (19/9/2026, al escribir esta sección): T4 ("El job
`migraciones` del CI vuelve a verde") estaba en curso al empezar a
documentar este orden y terminó su cambio de código mientras tanto —
verificar en el reporte de entrega (`docs/entregas/2026-09-19-seba-sale-sin-pisar-a-nadie.md`)
si ya confirmó la suite completa de `supabase/tests/` en verde sobre una
base reconstruida desde cero antes de dar el paso 6 por bueno.**

**Sumado el 21/9/2026 (T5, plan "El catálogo configurado sale siempre"):
una sexta migración se agrega al final del orden, `20260921010000_escenario_cede_al_inventario.sql`
(columna `ai_playbooks.cede_al_inventario`) — ver el paso 3, más abajo. El
reporte de entrega de esa corrida está en
`docs/entregas/2026-09-19-seba-sale-sin-pisar-a-nadie.md`, sección "El
catálogo configurado sale siempre (21/9/2026)" (agregada ese mismo día).

**Medición de solo lectura, 21/9/2026 (VPS, 00:49 VET):** producción sigue
en `3802fad`, base en `20260915010000` — sin cambios desde el 18/9.
Volumen medido: 5.947 conversaciones, 113.308 mensajes, 50.264 traspasos.
**Ventana recomendada para aplicar las seis migraciones fuera de hora
pico: 03:00–05:00 VET** (1 y 0 mensajes entrantes en los últimos 7 días a
esas horas; el pico del día es a las 11:00, con 1.444 mensajes). El UPDATE
operativo del paso 4 (C1) tocaría **30 conversaciones** con el volumen de
hoy. `buscar_repuesto` sigue **APAGADO en producción desde el 25/8** y,
por decisión del operador, **SE DESPLIEGA APAGADO** — lo enciende él mismo
después desde Control IA → Herramientas, en un horario con asesores
mirando la bandeja; revertirlo es un clic (ver "Al encender la consulta de
productos", después del paso 11).

### Orden corregido, once pasos (inspección pre-despliegue del 19/9/2026)

Nace de tres auditorías de solo lectura sobre `3802fad..HEAD` (ver la
memoria `inspeccion-pre-despliegue-19-9-2026` del operador) que encontraron
dos críticos que el código de "Seba sale sin pisar a nadie" ya corrige
(C1/T10, C2/T1) y varios hallazgos que solo se resuelven con el ORDEN de
esta lista, no con código. Ningún paso se salta ni se reordena.

**1. Medir (solo lectura, antes de tocar nada).** Corre las cuatro consultas
de abajo contra producción y guarda los resultados — son la línea de base
contra la que se compara después de migrar:

```sql
-- C1: cuántos chats asignados hoy corren con la IA todavía encendida (el
-- UPDATE operativo del paso 4 los apaga; sirve para saber cuántas filas
-- tocará antes de correrlo).
select count(*) from public.conversations
where status <> 'closed' and assigned_agent_id is not null and ai_enabled;

-- A1: cuántos chats YA tienen una respuesta real pero welcome_sent_at
-- todavía no existe con la semántica nueva — son los que el backfill de
-- 20260917010000 va a sellar; el número da la magnitud del backfill
-- (M5 lo mide en ~17 mil, hazlo de nuevo contra el volumen real de hoy).
select count(*) from public.conversations
where has_reply and welcome_sent_at is null;

-- Transacciones largas / locks que puedan chocar con las cinco migraciones
-- (todas tocan conversations, messages, orders — tablas calientes del
-- camino de escritura del webhook).
select pid, now() - xact_start as duracion, state, left(query, 100) as query
from pg_stat_activity
where xact_start is not null
order by duracion desc
limit 20;

-- Tope de gasto vigente y consumo del día en curso (M4: con Seba
-- trabajando turnos completos en chats asignados desde D2/T4 de "Seba
-- atiende el mostrador", el gasto sube; mejor saber el margen ANTES de
-- migrar que descubrirlo con el tope ya alcanzado).
select s.daily_spend_cap_usd, public.agent_spend_today() as gasto_hoy
from public.agent_settings s;
```

**2. Respaldo terminado** (`scripts/backup.sh`, §8) — esperar a que termine
de verdad, no lanzarlo en paralelo con el paso 3.

**3. Las seis migraciones, en orden, fuera de hora pico (03:00–05:00 VET,
medición del 21/9/2026 más arriba), avisando al equipo ANTES de migrar.**
Cada una con:

```bash
PGOPTIONS="-c lock_timeout=5s" psql -1 -v ON_ERROR_STOP=1 -f <archivo>.sql "$DATABASE_URL"
```

(o el equivalente `docker exec -i supabase-db psql -U postgres -d postgres
-1 -v ON_ERROR_STOP=1 -f - < <archivo>.sql` si se corre dentro del
contenedor — `PGOPTIONS` no aplica ahí porque `psql` ya corre local; usar
en su lugar `-c "set lock_timeout='5s'"` como primer statement si hiciera
falta un tope adicional al que cada migración ya trae con `set local
lock_timeout = '5s'` (T5 de "Seba sale sin pisar a nadie" para las cinco
primeras; `20260921010000` lo trae con el mismo criterio, T1 de "El
catálogo configurado sale siempre") — las seis lo traen, no hace falta
pasarlo por fuera).

**Corrección post-revisión (`code-review high`, 19/9/2026, hallazgo 10):
las cinco migraciones de esa revisión ABORTAN solas si `-1`/`ON_ERROR_STOP=1`
falta** (la sexta, `20260921010000` del 21/9, no viene de esa revisión pero
sigue el mismo patrón — ver más abajo). Justo después de su propio `set
local lock_timeout = '5s'`, cada una trae un `do $$ … if
current_setting('lock_timeout') in ('0', '0ms') then raise exception … end
if; $$` — si el comando de arriba se corre sin `-1` (o sin el
`PGOPTIONS`/`-c "set lock_timeout=..."` equivalente), el `set local` es un
NO-OP silencioso y esta guarda lo detecta y aborta la migración ENTERA con
un mensaje explícito, en vez de aplicarse igual sin el freno de lock que la
justifica. Si alguna de las seis aborta con ese mensaje, no es un bug de la
migración: falta `-1 -v ON_ERROR_STOP=1` en el comando — repetir el
comando de arriba tal cual, sin quitar ni bajar el `lock_timeout`.
Verificado el 19/9/2026 con `npx supabase db reset` (CLI 2.117.0): las
cinco de entonces aplican sin abortar. `20260921010000` (21/9/2026) trae la
misma guarda por diseño (ver el propio archivo) y ya corrió sin abortar
contra la base local de esta máquina (aplicada a mano con `psql -1 -v
ON_ERROR_STOP=1`, autoverificación interna en verde) — falta que el cierre
del plan la sume a la corrida de `npx supabase db reset` de las seis
juntas, igual que se hizo con las cinco el 19/9.

**Corrección (revisión "El resguardo antes del push", tarea C5,
20/9/2026): la frase de arriba es cierta a medias.** `npx supabase db
reset` SÍ aplica cada migración de forma atómica (sondeado el 20/9/2026:
una migración de prueba `create table …; select 1/0;` falla y la tabla no
queda), pero con una transacción IMPLÍCITA del protocolo (un lote sin
`BEGIN`), no con un BLOQUE de transacción. Para `set local lock_timeout`
alcanza —por eso la guarda nunca disparó ahí—; para `lock table` no:
Postgres exige un bloque explícito ("LOCK TABLE can only be used in
transaction blocks"). Como el arreglo del interbloqueo del punto siguiente
necesita `lock table`, `20260916010000` y `20260917010000` ahora traen su
propio `begin;`/`commit;` dentro del archivo (no dependen de `-1` ni de la
CLI). Consecuencia: en ESAS dos, olvidarse el `-1` ya no aborta —el
archivo trae su transacción—, que es el lado seguro; con `-1` salen dos
WARNING inofensivos ("already a transaction in progress" / "no transaction
in progress"). Las otras tres no lo necesitaban: no tienen el patrón
"candado de fila retenido + candado de tabla pedido después" que produce
el ciclo, y su guarda sigue abortando sin `-1`.

**Candados de tabla nuevos en `20260916010000` y `20260917010000`
(hallazgo B/gemelo, tarea C5, 20/9/2026) — interbloqueo real, no solo
teórico.** Reproducido contra la base local: 20 conexiones concurrentes
imitando al webhook (`INSERT INTO messages` para `20260917010000`,
`select record_handoff(...)` para `20260916010000`) durante la aplicación
de la migración SIN estos candados producían `deadlock detected` de forma
consistente (ver `docs/entregas/` de esta tarea para el texto exacto del
error). Con los candados —`lock table … in share row exclusive mode` al
principio del archivo, antes de tocar una sola fila de `conversations`—
3 corridas seguidas de cada migración, mismo escenario de carga, dieron
`RC=0` sin ningún deadlock:

| Migración | Candados que toma (orden) | Bloquea | Segundos que el generador quedó esperando (3 corridas) |
|---|---|---|---|
| `20260916010000` | `conversation_handoffs` (SHARE ROW EXCLUSIVE) | Escrituras a `conversation_handoffs` (`record_handoff`, todo `INSERT`/`UPDATE`); las LECTURAS de la bitácora (`escalationOpen`, `humanClaimsChat`) siguen sin bloquearse | 4,1 s / 15,2 s / 4,3 s |
| `20260917010000` | `conversation_handoffs`, después `messages` (SHARE ROW EXCLUSIVE, mismo orden alfabético en las dos migraciones) | Escrituras a `messages` (el `INSERT` del webhook) y a `conversation_handoffs`; las LECTURAS de ambas (la bandeja cargando mensajes, la bitácora) siguen sin bloquearse | 6,2 s / 15,6 s / 7,7 s |

Aplicar las seis fuera de hora pico sigue siendo la recomendación (no
cambia con este arreglo): esos segundos son el tiempo que un webhook
entrante para una conversación cualquiera —no solo las que toca el
backfill— queda esperando a que la migración llegue al `commit;`. **Si
cualquiera de las dos aborta por `lock_timeout` (55P03, "no se pudo
obtener el candado en 5 s")**, no quedó nada a medias —la guarda del
`begin;`/`commit;` explícito hace que el archivo sea atómico— así que se
reintenta el mismo comando tal cual; un `lock_timeout` ahí es señal de
tráfico más alto de lo esperado al momento de migrar, no de una migración
rota. Orden estricto:

1. `20260916010000_devolucion_a_la_ia.sql` (si no está aplicada — regla
   dura, columna GENERADA).
2. `20260917010000_seba_y_escalada_viva.sql`.
3. `20260917020000_ai_lessons.sql`.
4. `20260918010000_catalog_links.sql`.
5. `20260918020000_factura_saint.sql`.
6. `20260921010000_escenario_cede_al_inventario.sql` (T1, "El catálogo
   configurado sale siempre", 21/9/2026 — sin relación de dependencia con
   las cinco de arriba, va al final solo porque es la última en llegar).
   Verificar por efecto, no por registro:
   ```sql
   select column_default, is_nullable from information_schema.columns
   where table_name = 'ai_playbooks' and column_name = 'cede_al_inventario';
   -- 'false' | 'NO'
   ```

**Aviso al equipo, justo antes de este paso, no después:** desde que
`20260917010000` entra, CUALQUIER mensaje real que un asesor mande a un
cliente (no una nota interna) apaga a Seba en ese chat —trigger
`handle_agent_message_silences_ai`, ver CLAUDE.md, "La escalada ya NO apaga
a Seba"—. Es el comportamiento nuevo que el cliente pidió (Seba sigue
vendiendo hasta que una persona escriba de verdad), pero el equipo tiene
que saberlo ANTES de que empiece a pasar: un asesor que manda un mensaje
"solo para probar" en un chat que Seba está atendiendo bien lo silencia ahí
mismo, sin aviso en pantalla más allá del interruptor del chat.

Registrar las seis en `supabase_migrations.schema_migrations` (no se
registran solas) — **después de aplicar cada una con éxito** (o las seis
juntas al final, nunca antes de que la migración correspondiente haya
entrado de verdad):

```sql
insert into supabase_migrations.schema_migrations (version, name) values
  ('20260916010000', '20260916010000_devolucion_a_la_ia'),
  ('20260917010000', '20260917010000_seba_y_escalada_viva'),
  ('20260917020000', '20260917020000_ai_lessons'),
  ('20260918010000', '20260918010000_catalog_links'),
  ('20260918020000', '20260918020000_factura_saint'),
  ('20260921010000', '20260921010000_escenario_cede_al_inventario');
```

Verificar con `select count(*) from supabase_migrations.schema_migrations` →
76 (75 con las primeras cinco, tal como decía esta sección antes del
21/9/2026; +1 con `20260921010000`).

**4. UPDATE operativo de C1** (mitigación para los chats que YA están
asignados a mano desde antes de este deploy — el código de T10 solo
protege las asignaciones que ocurran DESPUÉS de que el código esté vivo):

```sql
update public.conversations
set ai_enabled = false
where assigned_agent_id is not null and ai_enabled and status <> 'closed';
```

Corre DESPUÉS de las seis migraciones (necesita el trigger de
`20260917010000` para que la próxima vez que ese chat cambie de manos deje
rastro en `conversation_handoffs`) y ANTES del push del código — si se
corre después del push, hay una ventana donde Seba ya corre turnos
completos en esos chats con la guarda nueva (`if (!convo.ai_enabled)`)
sin que nada la frene todavía. Con el volumen medido el 21/9/2026 (más
arriba), este UPDATE toca **30 conversaciones** — verificar el "UPDATE 30"
que devuelve contra ese número antes de seguir.

Efecto colateral deseado (T11, "Seba sale sin pisar a nadie"): este UPDATE
deja una fila `silenciada_por_asesor` por cada chat que toca (trigger
`handle_conversation_ownership_change`). Para esos chats, un "Desasignar"
posterior desde el panel —si el asesor nunca le escribió de verdad al
cliente— va a reencender a Seba solo (`reenableAiIfAdvisorNeverWrote`,
`mutations.ts`): es lo esperado, no un efecto secundario a corregir.

**5. `notify pgrst` + los dos GET de humo.** Las seis migraciones ya
terminan en `notify pgrst, 'reload schema'` (T5, hallazgo M1 — antes
NINGUNA lo traía y PostgREST seguía sirviendo el esquema cacheado;
`20260921010000` lo suma con el mismo criterio). Antes de pushear el
código, confirmar que el reload surtió efecto con dos GET directos contra
PostgREST, uno por tabla nueva (`20260921010000` no agrega una tabla
nueva —solo una columna a `ai_playbooks`, que ya se sirve por REST—, así
que no hace falta un tercer GET: si el reload no llegó, el síntoma sería
un 400 al mandar `cede_al_inventario` desde el panel, no un 400 en la
tabla entera):

```bash
curl -s -o /dev/null -w "%{http_code}\n" "https://<tu-proyecto>.supabase.co/rest/v1/catalog_links?select=id&limit=1" \
  -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY"
# 200 (con [] o filas) — nunca 400/404

curl -s -o /dev/null -w "%{http_code}\n" "https://<tu-proyecto>.supabase.co/rest/v1/ai_lessons?select=id&limit=1" \
  -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY"
# 200 (con [] o filas) — nunca 400/404
```

Si cualquiera de los dos da 400, `notify pgrst` no alcanzó (o PostgREST
todavía no lo procesó) — esperar unos segundos y repetir antes de seguir;
el código que se va a pushear en el paso 7 golpea estas dos tablas en el
primer turno/carga de panel que le toque.

**6. Comprobación única de tablas/columnas/trigger, ANTES del push.** Una
sola consulta, todas las filas deben dar `ok = true`:

```sql
select 'conversations.ai_resume_cutoff_at' as chequeo,
       exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'conversations'
                 and column_name = 'ai_resume_cutoff_at') as ok
union all
select 'conversation_handoffs CHECK trae silenciada_por_asesor/reabierto',
       pg_get_constraintdef(oid) ilike '%silenciada_por_asesor%'
  from pg_constraint
  where conrelid = 'public.conversation_handoffs'::regclass
    and conname = 'conversation_handoffs_reason_check'
union all
select 'trigger messages_agent_silences_ai_trigger',
       exists (select 1 from pg_trigger
               where tgrelid = 'public.messages'::regclass
                 and tgname = 'messages_agent_silences_ai_trigger'
                 and not tgisinternal)
union all
select 'tabla ai_lessons',
       exists (select 1 from information_schema.tables
               where table_schema = 'public' and table_name = 'ai_lessons')
union all
select 'tabla catalog_links',
       exists (select 1 from information_schema.tables
               where table_schema = 'public' and table_name = 'catalog_links')
union all
select 'orders.saint_invoice_number',
       exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'orders'
                 and column_name = 'saint_invoice_number')
union all
select 'ai_playbooks.cede_al_inventario',
       exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = 'ai_playbooks'
                 and column_name = 'cede_al_inventario')
union all
select 'catalog_links publicada en supabase_realtime',
       exists (select 1 from pg_publication_tables
               where pubname = 'supabase_realtime' and tablename = 'catalog_links')
union all
select 'ai_lessons publicada en supabase_realtime',
       exists (select 1 from pg_publication_tables
               where pubname = 'supabase_realtime' and tablename = 'ai_lessons')
order by chequeo;
```

(Las dos filas de "publicada en supabase_realtime" ya se autoverifican
DENTRO de sus propias migraciones —`raise exception` si el `alter
publication` no surtió efecto—, así que si las migraciones del paso 3
terminaron sin error esas dos filas ya deberían dar `true`; repetirlas acá
es la comprobación de una sola vez que reemplaza mirar cada migración por
separado.)

**7. Deploy del código.** Recién ahora, desde Dokploy (corrección del
25/9/2026: en esta fecha, 19/9/2026, se creía que el push a `main` no
despliega por sí solo; desde el 25/9/2026 se sabe que SÍ — ver §7 → "En
Dokploy" — así que "recién ahora" pasa a significar "recién ahora se
pushea/hace fast-forward a `main`", no "recién ahora se dispara un deploy
aparte"). Mirar el CI antes de desplegar (API pública de
Actions, ver Comandos de `CLAUDE.md`) y reproducir en local cualquier falla
que no quepa en las 10 anotaciones que muestra GitHub por paso.

**8. Backfill acotado de `welcome_sent_at` + `vacuum analyze`.** El
backfill grande ya corrió DENTRO de `20260917010000` (paso 3); este es
el que cierra el hueco entre ESE backfill y el momento en que el código
del paso 7 queda de verdad sirviendo tráfico —cualquier chat que recibió
su primera respuesta humana justo en ese hueco (minutos, no horas) tiene
`has_reply = true` pero `welcome_sent_at` le siguió quedando en `null`, y
sin este segundo backfill Seba lo saludaría a mitad de charla en su
próximo turno (ver la errata corregida sobre esta misma columna, más
arriba en este documento)—. Es la MISMA sentencia del backfill original,
y es segura de repetir: solo toca las filas que el primer backfill no
alcanzó a tocar.

**Advertencia (hallada en el ensayo del 19/9/2026, ver "Ensayo del
despliegue" en el reporte de entrega): el UPDATE y el `vacuum analyze` NO
pueden ir en el mismo comando** — ni en un solo `psql -c "…; …;"` ni
dentro del mismo archivo corrido con `-1`. En los dos casos Postgres agrupa
las sentencias en una transacción implícita (el protocolo "simple query" de
libpq envuelve varias sentencias separadas por `;` en una sola transacción,
y `-1` fuerza lo mismo sobre un archivo entero), y `VACUUM cannot run inside
a transaction block` aborta — **deshaciendo también el UPDATE**, sin dejar
ningún rastro del backfill. Corren como DOS comandos separados:

```bash
# 8a. El UPDATE, solo. Verificar el "UPDATE n" que devuelve contra el
# número de la línea de base del paso 1 (consulta A1) antes de seguir.
psql -v ON_ERROR_STOP=1 "$DATABASE_URL" -c "
update public.conversations
set welcome_sent_at = coalesce(last_reply_at, last_message_at, created_at)
where welcome_sent_at is null and has_reply;
"
```

```bash
# 8b. Aparte, DESPUÉS de confirmar 8a. Nunca junto con el UPDATE de arriba.
psql -v ON_ERROR_STOP=1 "$DATABASE_URL" -c "vacuum analyze public.conversations;"
```

El `vacuum analyze` es porque el backfill grande del paso 3 reescribe
~17 mil filas de `conversations` (M5) — cada una dispara un evento de
Realtime hacia cualquier cliente suscrito, y deja hinchazón (`bloat`) que
conviene limpiar antes de que el planner empiece a decidir mal sobre esa
tabla con estadísticas viejas.

**9. Subir el tope de gasto + lección global.** Con Seba corriendo turnos
completos en chats asignados (D2/T4 de "Seba atiende el mostrador") el
gasto diario sube frente a la línea de base del paso 1 — subir
`daily_spend_cap_usd` (panel Control IA, o `update public.agent_settings
set daily_spend_cap_usd = <nuevo_valor>, updated_at = now();`) ANTES de que
el tope viejo se alcance: con el tope agotado, el cron reencola hasta 50
turnos/min (`AGENT_QUEUE_MAX_PER_RUN`) que vuelven a fallar por
`agente_no_puede_correr`, inflando la bitácora sin que la IA responda nada
(M4).

Lección global del primer día (A7 — texto sugerido, cargarlo desde
`/agent-control > Respuestas > Lecciones` como nota, alcance "global"; no
es código, es la única palanca disponible el día 1 porque `PREGUNTA_FILTRO`
—"Claro, ¿para qué modelo y año de moto las buscas?"— está fija en
`tools.ts`, T3 de "Seba atiende el mostrador"). **Ojo:** `ai_lessons.content`
tiene un CHECK de 1 a 200 caracteres (`char_length(btrim(content)) between 1
and 200`, migración `20260917020000`) — el texto sugerido en la primera
versión de este paso medía 362 caracteres y el INSERT desde el panel habría
fallado con `ai_lessons_content_check` (hallado en el ensayo del 19/9/2026,
ver "Ensayo del despliegue" en el reporte de entrega). El de abajo mide 193:

> Cascos, aceites y maletas no dependen del modelo ni del año de la moto:
> no los preguntes. Pregunta la talla del casco, la viscosidad del aceite o
> el tamaño de la maleta, o muestra las opciones.

**10. (OPCIONAL — ya no es parte del camino obligatorio del despliegue)
Catálogos: el operador los carga a mano desde el panel; el script queda
como alternativa.** Decisión del operador del 21/9/2026 (T1 del plan "Los
catálogos se cargan a mano desde el panel; el script pasa a ser opcional",
literal: *"Los urls los pondremos en la sección que creamos en la sesión,
para eso hay que esperar que esté en producción"*) — hasta esa fecha este
paso era obligatorio (D8 del plan "Nada sin leer, un solo catálogo y la
factura Saint") y dependía de dos respuestas del operador que nunca
llegaron (ver más abajo); ya no bloquea nada. **El despliegue obligatorio
termina en el paso 9** (push en el paso 7, backfill+tope de gasto en 8/9);
este paso 10 queda para cuando el operador decida cargar cada catálogo, y
el paso 11 (vigilar) no depende de él.

**Camino principal — a mano, desde Control IA → Enlaces de catálogo, una
vez que el código de esta corrida ya esté en producción:**

1. Crear el catálogo (clave, etiqueta, URL, activo) ANTES de tocar ningún
   texto. La clave solo admite minúsculas, números y guiones (`[a-z0-9-]+`)
   y **NO se puede editar después** (`catalog-links-panel.tsx`, D del plan
   "Nada sin leer…" — el campo queda de solo lectura al editar): acordarla
   de una vez evita crear una fila que después haya que abandonar para
   "renombrar" con una nueva. Claves sugeridas (las mismas que traía el
   script): `cascos`, `resonadores`, `maletas`, `exploradoras-y-bombillos`,
   `defensas`, `lubricantes` (y `lubricantes-2` si el segundo Drive de
   "Lubricantes" resulta ser un catálogo real y no una URL vieja sin
   borrar — ver la pregunta pendiente, en la descripción del script, abajo).
2. Recién DESPUÉS editar el escenario o el mensaje rápido que hoy lleva la
   URL de Drive pegada a mano y reemplazarla por `{{catalogo:<clave>}}` (o
   `{{catalogos}}` para la lista completa). Al revés —marcador antes que el
   catálogo exista y esté activo— fase 0 descarta el escenario de los
   candidatos (log `escenarios_enlace_sin_resolver`) y el cliente se queda
   sin PDF; en el composer, un mensaje rápido con un marcador sin resolver
   se pega crudo con un `toast.warning` de aviso — el asesor lo ve antes de
   mandarlo, no falla en silencio.
3. `{{catalogos}}` lista TODOS los enlaces ACTIVOS de la tabla —no cargar
   ahí "Ubicación" ni ningún enlace que no sea un catálogo de repuestos
   (mismo motivo por el que el script los deja fuera, ver la descripción
   del script más abajo: `formatCatalogList` mezclaría la ubicación de la
   tienda con la lista de catálogos).
4. Se puede migrar catálogo por catálogo, sin apuro: mientras un
   escenario/mensaje rápido no se edite, sigue mandando la URL pegada a
   mano de siempre — nada se rompe por tardar en migrar el resto. Verificar
   cada uno mandando el escenario/mensaje rápido a un número de prueba
   antes de darlo por migrado.

Este camino resuelve solas, sin que nada quede bloqueado, las dos preguntas
que hasta el 21/9/2026 frenaban el script (detalladas más abajo): el
operador carga la URL que él sabe que es la vigente para "cascos", y decide
si "Lubricantes" son uno o dos catálogos, en el momento en que migra cada
escenario — no hace falta esperar su respuesta para nada más.

Mientras nadie edite los textos, los escenarios y mensajes rápidos siguen
mandando las URLs de Drive pegadas a mano, igual que hoy: no hay ningún
apuro el día del deploy por este paso.

**Sobre `ai_playbooks.cede_al_inventario` de "Catálogo general" (T5, "El
catálogo configurado sale siempre", 21/9/2026): la migración
`20260921010000` crea la columna con `default false` para TODOS los
escenarios — quien la marcaba en `true` para "Catálogo general" era el
`UPDATE` de la sección 5c del script, no la migración.** Si el script no se
corre, "Catálogo general" queda con `cede_al_inventario = false` como
cualquier otro escenario: mientras `buscar_repuesto` se despliega APAGADA
(así se despliega, ver la medición del 21/9/2026 al principio de esta
sección) esto no cambia nada, porque la segunda de las cuatro condiciones
de H1/T5 ya frena la cesión sola. Si el operador enciende `buscar_repuesto`
sin haber corrido el script, marcar la casilla "Cede al inventario cuando
preguntan por un repuesto" a mano desde el editor de ese escenario en
Control IA → Respuestas ANTES de encender la herramienta — ver "Al encender
la consulta de productos", más abajo, que ya lo suma como primer punto a
revisar.

**Alternativa opcional — el script, para una carga masiva de una sola vez.**
`scripts/sql/2026-09-18-catalogos-iniciales.sql` sigue en el repo, sin
tocar, para cuando el operador prefiera migrar TODO de una vez en vez de
catálogo por catálogo desde el panel. **El Claude del VPS no lo corre por
su cuenta como parte de un despliegue — solo si el operador lo pide
expresamente.** Si lo pide, sigue corriendo DESPUÉS del código, nunca antes
(un marcador sin código que lo resuelva es peor que la URL vieja que
reemplaza). El archivo llega con marcadores de relleno `<<...>>` a
propósito ("el contenido es del cliente, no del repo"); el implementador no
inventó ningún valor. Pasos:

1. Correr las dos consultas de ayuda que trae el propio archivo (comentario
   en su cabecera, no se ejecutan solas) contra la base de producción para
   encontrar los `id`/textos reales:
   ```sql
   select id, name, left(response_text, 80) as inicio
     from ai_playbooks
     where response_text ilike '%drive.google.com%' or name ilike '%catalog%'
     order by name;

   select id, label, left(content, 80) as inicio
     from quick_replies
     where content ilike '%drive.google.com%'
     order by label;
   ```
   La consulta de `ai_playbooks` ya NO filtra por `name ilike '%ubicac%'`
   (corrección de la revisión `code-review high`, 19/9/2026, punto 3): el
   escenario "Ubicación" queda FUERA de este script a propósito —ver más
   abajo— así que no hace falta encontrar su fila acá.
2. **Las dos preguntas que hasta el 21/9/2026 frenaban este paso** (medidas
   el 21/9/2026, reporte de solo lectura del VPS) **ya NO bloquean el
   despliegue** —el camino principal es el panel, de arriba— pero siguen
   siendo necesarias para completar el script si el operador elige correrlo:
   - "Lubricantes" aparece DOS VECES en el escenario "Catálogo general",
     con dos archivos de Drive distintos (`1db_N7X…` y `1rwcYTw…`) — ¿son
     dos catálogos reales o quedó uno viejo sin borrar? Uno probablemente
     sea "Aceites", no un segundo "Lubricantes". Hasta que el operador
     responda (o los cargue él mismo desde el panel), el script trae como
     default cargar los dos como `lubricantes`/`lubricantes-2`.
   - Los escenarios de la IA y los mensajes rápidos de los asesores usan
     PDFs DISTINTOS para "cascos": los escenarios de la IA apuntan al
     Drive `1iz77Lc…`, los mensajes rápidos de los asesores al `1fP3yQ5…`
     — ¿cuál de los dos es el vigente? El script carga una sola URL para
     la clave `cascos` (compartida por escenarios y mensajes rápidos vía
     `{{catalogo:cascos}}`), así que cargar el que no es no se nota hasta
     que alguien lo abre y encuentra un PDF viejo.
3. Completar los marcadores `<<...>>` de las tres tablas de relleno con los
   valores reales (URLs de los 7 catálogos de "Catálogo general"; `id` y
   texto YA con el marcador de cada uno de los 2 escenarios —"CATALOGO
   CASCOS" y "Catálogo general"— y los 4 mensajes rápidos que hoy llevan la
   URL pegada a mano). Los huecos de texto usan dollar-quoting
   (`$txt$<<...>>$txt$`, T6, "Seba sale sin pisar a nadie"): pegar el texto
   real, con tildes o apóstrofos sin escapar, ya no rompe el INSERT.
   **"Ubicación" NO entra a ninguna de las tres tablas** (corrección del
   19/9/2026, punto 3 de la revisión): meter el Maps de la tienda en
   `catalog_links` lo colaría dentro de `{{catalogos}}` —la lista completa
   mezclaría la ubicación con los catálogos de repuestos— y el Maps no
   tiene el problema de rotación de IDs que esta tabla resuelve; el
   escenario "Ubicación" conserva su URL escrita a mano tal como está hoy.
4. Correr en una sola transacción:
   ```bash
   docker exec -i supabase-db psql -U postgres -d postgres -1 -v ON_ERROR_STOP=1 \
     -f - < scripts/sql/2026-09-18-catalogos-iniciales.sql
   ```
   Esta es la MISMA forma que trae la cabecera del propio script ("CÓMO
   CORRERLO") — una sola forma recomendada, sin contradicción entre este
   documento y el archivo. **Dos WARNING inofensivos, hallados en el
   ensayo del 19/9/2026 (ver "Ensayo del despliegue" en el reporte de
   entrega):** el script ya trae su propio `begin;`/`commit;`, y corrido
   con `-1` (que abre su propia transacción alrededor de TODO el archivo)
   aparecen "WARNING: there is already a transaction in progress" (al
   llegar al `begin;` del script) y "WARNING: there is no transaction in
   progress" (al final, cuando `-1` intenta cerrar una transacción que el
   `commit;` del script ya cerró). Ninguno de los dos es un error — el
   script sigue corriendo dentro de una sola transacción real, que es lo
   que se busca — y no hay que investigarlos ni cambiar el comando.
   El propio script trae su propia guarda `\set ON_ERROR_STOP on` (T6,
   segunda protección por si el flag de la línea de comandos se olvida),
   aborta solo si queda algún `<<...>>` sin completar, si alguna clave
   `{{catalogo:<key>}}` referenciada en los textos nuevos no existe ni en
   la tabla de relleno ni ya activa en `catalog_links` (sección 2b, T6), si
   algún `update` de la sección 4/5 tocó menos filas de las esperadas
   (corrección del 19/9/2026, punto 2), y falla al final si alguna de las
   filas tocadas todavía contiene `drive.google.com` — no hace falta
   verificar nada de eso a mano. Si una clave ya existía en `catalog_links`
   (un supervisor la creó desde el panel), el script NO la pisa —`on
   conflict (key) do nothing`, decisión D-C— y deja un `NOTICE` con la
   clave, su URL actual y si está ACTIVA o INACTIVA (corrección del
   19/9/2026, hallazgo 7a): leer la salida de `psql` para decidir si hace
   falta actualizarla.

   **Dos secciones más, sumadas en la corrección post-revisión
   (`code-review high`, 19/9/2026, hallazgos 7a y 7b sobre T6) — si el
   script aborta en cualquiera de las dos, NO es un fallo de infraestructura,
   es un dato mal cargado en el propio script:**
   - **Sección 2c** aborta si algún texto nuevo trae un marcador de
     catálogo MAL ESCRITO — `{{catalogo:cascos_nuevos}}` (guion bajo),
     `{{catalogo: exploradoras y bombillos}}` (espacios dentro de la
     clave), sin clave o sin cerrar — porque la aserción 2b (arriba) solo
     mira la forma ESTRICTA del marcador y esos casos se le escapan tal
     cual: el mensaje de la excepción nombra el texto sospechoso. Corregir
     la clave/forma del marcador en el texto de la sección 1 y reintentar
     — `{{Catálogo: cascos}}` (mayúscula, acento, espacios alrededor del
     `:`) NO dispara esta guarda, resuelve normal.
   - **Sección 3b** aborta DESPUÉS del INSERT de la sección 3 si alguna
     clave referenciada por los textos nuevos sigue SIN estar ACTIVA en
     `catalog_links` — pasa cuando esa clave YA existía INACTIVA (creada
     desde el panel, o de una corrida anterior) y el `on conflict (key) do
     nothing` la dejó tal cual: el script NO la activa por su cuenta (D-C,
     es una decisión humana). Si esto aborta: activar la clave desde
     `/agent-control` (panel de enlaces de catálogo) y volver a correr el
     script — el `on conflict do nothing` hace la segunda corrida segura.

**11. Vigilar `escenario_cedido_al_catalogo` y turnos con error**, durante
las primeras horas después del deploy:

- **A8 — "pásame el catálogo" cedido al catálogo de productos.** H1 de
  "Seba atiende el mostrador" hace que un escenario calzado se CEDA al
  flujo de catálogo cuando la intención clasificada es
  `consulta_disponibilidad` — la sospecha es que un pedido genérico de
  catálogo (sin nombrar un repuesto) también clasifique así y se ceda sin
  necesidad, dejando al cliente sin el enlace que un escenario le habría
  dado directo. Medir contra los últimos 100 turnos que tocaron el
  escenario "Catálogo general", de dos maneras que se complementan (el
  cedido NO dice "Catálogo general" en su resumen, así que ninguna de las
  dos sola alcanza):
  ```sql
  -- Turnos donde el escenario "Catálogo general" SALIÓ tal cual (no se
  -- cedió) en los últimos 100 turnos de esa conversación/escenario.
  select count(*) from (
    select summary from public.agent_turns
    where summary = 'Escenario "Catálogo general".'
    order by created_at desc
    limit 100
  ) as recientes;
  ```
  ```bash
  # Turnos donde SÍ se cedió al catálogo (log estructurado, no queda en la
  # base — event: escenario_cedido_al_catalogo, ver src/lib/log.ts).
  # Ajustar al recolector de logs real de Dokploy/el VPS.
  docker logs <contenedor-app> --since 24h 2>&1 | grep '"escenario_cedido_al_catalogo"' | grep '"Catálogo general"' | wc -l
  ```
  Si el número de cedidos es alto frente a los enviados tal cual, y el
  cliente confirma que eran pedidos genéricos de catálogo (no de un
  repuesto puntual), es una señal para revisar la precedencia de H1 en una
  corrida futura — no se toca nada hoy, solo se mide.
- **Turnos con error.** `select action, count(*) from public.agent_turns
  where created_at > now() - interval '24 hours' group by action;` — vigilar
  que `error` no suba frente al día anterior; cruzar con
  `turno_conversacion_no_consultable` (C2/T1: ahora LANZA y la cola
  reintenta, así que un pico ahí es infraestructura, no un bug mudo como
  antes) y `entrega_fallida` en `conversation_handoffs` (T2: nuevo desde
  esta corrida, solo debería aparecer tras un fallo real del proveedor
  DESPUÉS del saludo de Seba).

### Al encender la consulta de productos (T5, "El catálogo configurado sale siempre", 21/9/2026)

`buscar_repuesto` se despliega APAGADO, tal como está en producción desde
el 25/8 (ver la medición del 21/9/2026, al principio de esta sección) — el
operador decide cuándo encenderla, desde Control IA → Herramientas, en un
horario con asesores mirando la bandeja (se revierte con un clic). Con la
herramienta apagada, la cuarta condición de H1/T5 nunca importa: ningún
escenario cede al inventario porque la segunda de las cuatro condiciones
(`buscar_repuesto` encendida) ya falla sola, así que "CATALOGO CASCOS" y
"Catálogo general" siguen mandando su PDF de siempre.

**Antes de encenderla (sumado el 21/9/2026, T1 del plan "Los catálogos se
cargan a mano desde el panel; el script pasa a ser opcional"): verificar
que "Catálogo general" tiene marcada la casilla "Cede al inventario cuando
preguntan por un repuesto" en su editor de escenario.** Esa marca
(`ai_playbooks.cede_al_inventario = true`) la ponía el `UPDATE` de la
sección 5c del script de carga de catálogos (paso 10, arriba) — la
migración `20260921010000` crea la columna con `default false` para TODOS
los escenarios, la marca no es automática. Si el paso 10 se resolvió a mano
desde el panel (el camino principal desde el 21/9/2026) en vez de con el
script, nadie marcó esa casilla todavía: sin ella, la cuarta condición de
H1/T5 falla y "Catálogo general" nunca cede al inventario aunque las otras
tres se cumplan — no es un bug, pero conviene decidirlo a propósito antes
de encender la herramienta, no descubrirlo después mirando por qué nunca
cede. Al encenderla, vigilar durante las primeras horas:

- `turno_tiempos` con `buscarRepuesto` en su columna `herramientas` en TODA
  fila con intención `consulta_disponibilidad` — si falta, la herramienta
  no le está llegando al modelo en ese turno.
- Los logs `escenario_no_cedido` y `escenario_cedido_al_catalogo`, contados
  por motivo — cuántos escenarios calzados terminan cediendo al inventario
  contra cuántos se mandan tal cual (mismas dos consultas del paso 11,
  arriba, ahora con la herramienta encendida de verdad).
- Escaladas por `sin_stock`: con el catálogo real, el volumen medido en la
  auditoría anterior a esta corrida traía maletas (8 con existencia real,
  pese al `sin_stock`), resonadores (3) y lubricantes (1) — revisar si esos
  mismos productos se repiten con la herramienta ya encendida en
  producción, o si eran ruido de una medición hecha con datos de otro
  momento del inventario.

### Verificación posterior completa (secciones 4 y 7 del plan "Nada sin leer…" + criterio de terminado de "Seba sale sin pisar a nadie")

- Un chat con mensaje de "ayer" sin leer aparece en Pendientes y en el
  número de la píldora con la bandeja en "solo hoy"; al abrirlo sigue en la
  lista; al cambiar de chat, desaparece (R1, D1/D2).
- **`EXPLAIN ANALYZE` de la consulta de Pendientes contra producción, con
  volumen real** — el de la base local (28 filas, el 18/9) no fue
  concluyente para saber si el planner hace `BitmapOr` sobre
  `conversations_unread_pill_idx` o cae a `Seq Scan`; si sale `Seq Scan`,
  el plan B (sección 5 del plan) es una segunda consulta "no leídas fuera
  de hoy" unida en memoria, patrón `searchableConversations`.
- Cargar un catálogo con una URL, escribir `{{catalogo:<key>}}` en un
  escenario y `{{catalogos}}` en otro, y `{{catalogo:<key>}}` en un mensaje
  rápido: el simulador de la IA manda la URL resuelta; "Usar" el mensaje
  rápido pega la URL resuelta; cambiar la URL en el panel cambia los tres
  sin tocar nada más; desactivar la clave hace que el escenario deje de ser
  candidato (`escenarios_enlace_sin_resolver`) y el mensaje rápido avise
  con el toast.
- **Solo si se corrió el script de carga inicial** (paso 10, ahora
  OPCIONAL — 21/9/2026, T1): ninguna de las 2 filas de `ai_playbooks` ni
  las 4 de `quick_replies` tocadas conserva `drive.google.com` (el propio
  script ya lo exige para no dejar nada a medias, pero conviene mirarlo de
  nuevo con la consulta del paso 1 de arriba, ahora vacía). Si en cambio el
  operador migró a mano desde el panel, esta verificación se hace escenario
  por escenario a medida que se editan (ver el paso 3 del camino principal
  del paso 10): un escenario sin editar sigue con `drive.google.com` a
  propósito hasta que le toque su turno.
- Cerrar una venta sin factura Saint muestra el error bajo el campo y no
  llama a la mutación; con los nueve datos guarda, el evento de sistema
  nombra la factura y el detalle en Ventas la muestra (o "Sin número de
  factura Saint" en una venta anterior al 18/9).
- Asignarse un chat ("Asignarme"/"Intervenir") apaga la IA en ese chat de
  inmediato (T10); tomar un chat que Seba ya tenía asignado desde antes del
  deploy ya no compite con ella (paso 4, UPDATE operativo de C1).
- Provocar un error en `/agent-control` y en `/ventas` (por ejemplo,
  cortando la red un instante) muestra la pantalla con rail y "Reintentar"
  en vez del 500 genérico de Next (T7) — verificación visual obligatoria en
  Brave, jsdom no calcula layout.

---

## 12. Entrega de "Nada se pierde en un corte ni en un deploy" (22/9/2026)

Origen: el informe de solo lectura del Claude del VPS del 21/9/2026 (tras
desplegar `83bc558`) dejaba abiertos cortes app↔PostgREST sin diagnóstico, un
500 opaco al bajar una imagen, instrumentación pendiente
(`maxOutputTokens`/`toolChoice` sin prueba directa, tokens por fase
inferidos, `agent_token_usage` sin razonamiento), el caché "cacheando cero"
en la mitad de los turnos y que cada deploy destruye los logs. El plan
completo, con las seis objeciones que la revisión del VPS incorporó, está en
`docs/planes/2026-09-21-nada-se-pierde-en-un-corte-ni-en-un-deploy.md`; el
reporte por commit, con marcadores para pegar los hashes reales, está en
`docs/entregas/2026-09-22-nada-se-pierde-en-un-corte-ni-en-un-deploy.md` —
esta sección da el ORDEN operativo, ese documento da el detalle commit por
commit.

### Orden

1. **Confirmar que producción sigue en `83bc558` con 78 migraciones** (lo
   que el informe del VPS del 21/9/2026 midió a las 23:27 UTC): `git -C
   <checkout> rev-parse HEAD` y `select count(*) from
   supabase_migrations.schema_migrations`. El rango de esta entrega es
   `83bc558..HEAD` (7 commits, una sola migración, 78→79). Si producción ya
   no está ahí, recalcular `produccion..HEAD` antes de seguir — nunca sobre
   el HEAD local.
2. Respaldo (`scripts/backup.sh`, §8).
3. **Migración `20260921040000_telemetria_del_turno.sql` ANTES que el
   código** — nace columnas nuevas en `agent_turns`, la tabla
   `agent_turn_calls` (RLS habilitada SIN ninguna política, se lee solo por
   RPC) y recrea `agent_token_usage()`. Aplicarla igual que las anteriores
   de este mismo mes (`20260916010000` en adelante): la cabecera trae `set
   local lock_timeout = '5s'` con una guarda que ABORTA si no corre dentro de
   una transacción, así que hace falta `-1`:
   ```bash
   docker exec -i supabase-db env PGOPTIONS="-c lock_timeout=5s" psql -U postgres -d postgres \
     -1 -v ON_ERROR_STOP=1 \
     < supabase/migrations/20260921040000_telemetria_del_turno.sql
   ```
   Sale con `NOTICE: 20260921040000: autoverificación de agent_turn_calls y
   sus tres RPC correcta.` si entró bien; con `EXCEPTION` si algo quedó a
   medias — no seguir al paso 4 hasta que el NOTICE aparezca. Registrarla en
   `supabase_migrations.schema_migrations` (paso 3 del patrón de §7 → "En
   Dokploy"): el conteo pasa de **78 a 79** sobre lo que ya dejó "La
   escalada se hace una vez y la búsqueda responde" (`20260921020000`,
   `20260921030000`) — si producción todavía no tiene esas dos, aplicarlas
   primero, en su propio orden, antes de esta.
4. Deploy desde Dokploy (esta sección es del 22/9/2026, cuando se creía que
   el push a `main` no despliega; desde el 25/9/2026 se sabe que SÍ — ver
   §7 → "En Dokploy" — así que "deploy desde Dokploy" acá equivale a
   pushear/fast-forward a `main`): el código de T1-T8 no funciona sin
   la migración ya aplicada: `logTurn` pide `.select("id").single()` para
   poder escribir en `agent_turn_calls`, y sin la tabla ese insert falla).
5. **Verificar que el dominio sigue respondiendo y que el contenedor
   conserva los labels de Traefik** tras este deploy en particular (ver §7 →
   "En Dokploy", el bloque nuevo sobre journald) — es el primer deploy con
   `logging: driver: journald` en el compose, y aunque Dokploy regenera el
   YAML solo, vale la pena confirmarlo una vez:
   ```bash
   curl -I https://<tu-dominio>
   docker inspect <contenedor-app> --format '{{json .Config.Labels}}' | jq
   ```
6. **Activar el access log de Traefik** (objeción 3 de la revisión del VPS:
   el 500 real que un asesor vio al bajar una imagen el 21/9/2026 NO fue de
   `/api/media`, ni de Storage, ni de Envoy — Storage registró la subida y
   la firma en 200, y Envoy no vio NINGUNA petición de `facebookexternalua`
   a esa hora. La petición de Meta murió ANTES de Envoy, en Traefik o el
   borde TLS, y Traefik no tenía access log activado: ese es el hueco real,
   no algo que este plan haya podido arreglar en el código). En la
   configuración de Traefik de Dokploy (servicio `dokploy-traefik`), sumar:
   ```yaml
   accessLog:
     filePath: /var/log/traefik/access.log
     format: json
     fields:
       headers:
         names:
           User-Agent: keep
   ```
   y reiniciar Traefik. El próximo `131053` (o cualquier otro fallo de Meta
   al bajar un adjunto saliente) se busca por `facebookexternalua` en ese
   access log, cruzado con la hora del mensaje en `messages.created_at` —
   esto es lo que hace falta para saber si la petición llegó a Traefik y qué
   código le devolvió, cosa que hoy no se puede saber.

### Verificación en producción, 24-48 h después

- **Tokens por fase, la promesa 7.4 del informe del VPS del 21/9/2026**
  ("maxOutputTokens/toolChoice sin prueba directa"):
  ```sql
  select phase, count(*), sum(reasoning_tokens), sum(cached_input_tokens),
         max(max_output_tokens)
  from agent_turn_calls
  group by 1;
  ```
  La fase `escenario` deja de cachear cero (T6 movió el reloj al final del
  prompt); `redactar` trae `1500` en todas (el techo que puso T5/T4b).
- **`tool_choice = 'none'` en toda fila `redactar` posterior a una escalada
  del mismo turno** — la prueba directa que faltaba (7.4 del informe):
  ```sql
  select turn_id, sequence, tool_choice, finish_reason
  from agent_turn_calls
  where phase = 'redactar'
  order by turn_id, sequence;
  ```
  en un turno con dos filas `redactar`, la segunda (posterior a la escalada)
  trae `tool_choice = 'none'`.
- **Conteos de los eventos nuevos del webhook y del cliente admin** (cruzar
  con `journalctl`, ver §7):
  - `webhook_mensaje_no_guardado` con `retry` → cada uno seguido de un
    `23505` (la reentrega de Meta lo encontró ya guardado) o de un guardado
    exitoso — nunca un mensaje que se pierda dos veces seguidas.
  - `webhook_canal_no_consultable` — debería ser rarísimo; si aparece
    seguido, es un corte de la base más largo que lo que el reintento
    cubre.
  - `base_reintento`/`base_agotada` — el primero sin el segundo inmediato
    después es la señal de que el reintento está funcionando; `base_agotada`
    solo debería aparecer en cortes más largos que los ~1,3 s que cubren los
    dos reintentos por defecto.
  - `webhook_error_actualizar_estado` debería BAJAR frente a `base_reintento`
    — los cortes cortos ya no llegan a ese llamador (hallazgo del plan
    original, a confirmar en dato).
- **`telemetria_purgada` una vez al día**, con `filas` creciendo a medida que
  la tabla pasa los 90 días de retención — nunca dos veces el mismo día
  (`journalctl`, evento `telemetria_purgada`, o su ausencia junto con
  `telemetria_purga_lock_no_disponible` si Redis estuvo caído ese día).
- **Tras el SIGUIENTE deploy** (no este, el que viene después):
  ```bash
  journalctl CONTAINER_TAG=sbk-crm-app --since "1 day" | head
  ```
  debe seguir mostrando los turnos del contenedor ANTERIOR — la prueba de
  que journald sí sobrevive al `recreate` (antes de T8, `docker logs` contra
  el contenedor nuevo no traía nada de antes del deploy).
- **El 500 de la imagen**: si se repite, buscarlo primero en el access log
  de Traefik (paso 6 de arriba) por `facebookexternalua`, no en la app —
  ver el hallazgo 1 del plan y la trampa nueva en CLAUDE.md.
- **`agent_turns.wait_ms` cambia de significado en el deploy de T7 del plan
  "Seba no habla de más" (23/9/2026):** hasta ese commit guardaba
  `esperaMs` (ventana de silencio + espera en cola); desde ese commit guarda
  SOLO `colaMs` (la espera en cola, que es lo que el comentario de la
  columna siempre dijo). Cualquier percentil o serie histórica calculado
  sobre `wait_ms` de ANTES de ese deploy mezcla ~7,5 s de debounce (diseño,
  no atraso) que las filas de DESPUÉS ya no traen — no comparar ambos lados
  del corte como si fueran la misma métrica.

### Qué NO cambia para el operador

Ningún interruptor nuevo en Control IA. `AI_AGENT_REASONING=none` es
OPCIONAL — producción sigue en `off` tras este deploy, y pasar a `none` es
una decisión que se toma DESPUÉS de leer `agent_turn_calls.reasoning_tokens`
por fase durante unos días, no algo que este plan decida de antemano (ver
§1, fila de la variable). El resto del comportamiento visible para un
asesor o un cliente no cambia: esta corrida es observabilidad y resiliencia
de infraestructura, no una funcionalidad nueva.

---

## 13. Entrega de "El inventario llega de Saint y no se toca a mano" (25/9/2026)

Origen: `public.products` (5.438 filas) se cargó una sola vez el 24/8/2026 y
quedó congelada mientras la réplica Liminal ya copiaba `SAPROD` de Saint en
vivo a `public.saprod`; el reporte completo con el paso a paso operativo
(permisos a verificar ANTES de aplicar, comando de aplicación, verificación,
la guarda de bajas y su forzado manual, la mudanza de `public.saprod` a
`saint.saprod`, y qué revocar DESPUÉS del deploy del código) está en
`docs/entregas/2026-09-25-inventario-desde-saint.md` — esta sección solo dice
el orden y qué es nuevo en el stack.

**Migración `20260925010000_inventario_desde_saint.sql`, SIEMPRE antes del
código** — el commit de código lee `products.saint_added_at`/`saint_removed_at`,
que no existen hasta que esta migración entra; sin ella, la pantalla de
Inventario se cae al pedirlas en el `select`. Mismo patrón `set local
lock_timeout` + guarda contra el no-op silencioso + `notify pgrst` que el
resto de septiembre — `psql -1 -v ON_ERROR_STOP=1`, ver la entrega para el
comando completo. Medida en local con volumen real (5.438 productos + 6.035
filas de fuente): **0,79 s en total**, `saint.sync_products()` sola 260 ms —
con `psql -1` el `ACCESS EXCLUSIVE` del `ALTER TABLE` dura hasta el COMMIT,
así que la IA no lee `products` durante ese lapso.

**Job de pg_cron nuevo en este stack** — hasta esta entrega, todo lo que
corría "solo" en el servidor era el cron de Linux del VPS (`/api/cron/process-queue`,
§7). Esta migración crea el PRIMER job de **pg_cron dentro de Postgres**:
`saint-sync-products` (`* * * * *`, corre `saint.sync_products()`) y
`saint-sync-log-purge` (`30 3 * * *`, purga `saint.sync_log`/`cron.job_run_details`).
Verificar que la extensión existe y los jobs están agendados y activos:

```sql
select extname from pg_extension where extname = 'pg_cron';
select jobid, jobname, schedule, active from cron.job order by jobname;
```

Reversa de emergencia sin tocar datos: `select cron.unschedule('saint-sync-products');`
(detiene la sincronización; el candado sobre `products` se queda activo
igual, la app sigue sin poder editar el inventario a mano).

**Sin variables de entorno nuevas.** El único paso posterior al deploy del
código es `revoke update (updated_at) on public.products from authenticated;`
(la entrega trae el detalle completo y su verificación con
`has_column_privilege`).

---

## 14. Entrega de "La búsqueda encuentra lo que el cliente pide" (25-26/9/2026)

Origen: `buscar_repuesto` está apagada en producción desde el 25/8/2026; al
simularla contra el catálogo real (6.035 productos que llegan de Saint) la
búsqueda vieja fallaba en casi la mitad de los casos — `.limit(31)` SIN
`order`, subcadenas ("rin" traía ORINGS), sin plurales, sin números cortos
("45", "DT 200"), filtrando por `product_compatibility` (0 filas). El
reporte completo con el paso a paso operativo está en
`docs/entregas/2026-09-26-la-busqueda-encuentra.md` — esta sección solo dice
el orden.

**Esta entrega NO se pushea a `main` directo — llega por la rama
`entrega/busqueda-que-encuentra`.** Desde el 25/9/2026 push a `main` SÍ
despliega (ver §7 → "En Dokploy"), así que una entrega con migración se
verifica ANTES de que el código le llegue a producción: se pushea a una rama
`entrega/<nombre>`, se aplica y verifica la migración contra la base real, y
recién con eso confirmado se hace fast-forward de `main` a esa rama (ese
fast-forward SÍ dispara el deploy). El orden completo:

1. **Respaldo** (`scripts/backup.sh`, §8).
2. **Simulacro de la migración** dentro de `BEGIN … ROLLBACK` contra
   `supabase-db` — corre la migración entera, deja que el `NOTICE`/
   `EXCEPTION` de autoverificación se vea, y revierte sin dejar nada
   aplicado. Sirve para confirmar que entra limpia contra el esquema real de
   producción (columnas, extensiones, nombres) antes de aplicarla de verdad.
3. **Aplicar la migración**, ahora sí, con `psql -1 -v ON_ERROR_STOP=1`
   (mismo patrón que el resto de septiembre — sin `-1` el `set local
   lock_timeout` de la cabecera es un NO-OP silencioso y la guarda de la
   propia migración aborta):
   ```bash
   docker exec -i supabase-db env PGOPTIONS="-c lock_timeout=5s" psql -U postgres -d postgres \
     -1 -v ON_ERROR_STOP=1 \
     < supabase/migrations/20260926010000_busqueda_ordena_antes_de_recortar.sql
   ```
   Esta migración solo CREA una función — no toca `products` ni bloquea
   nada, así que no hace falta ninguna ventana de mantenimiento.
4. **Verificar los permisos de la función** contra la base real (los dos
   revokes + el grant a `service_role`, nunca confiar en leer el `.sql`):
   ```sql
   select
     has_function_privilege('anon', 'public.buscar_productos(jsonb, jsonb, int)', 'execute') as anon_puede,
     has_function_privilege('authenticated', 'public.buscar_productos(jsonb, jsonb, int)', 'execute') as authenticated_puede,
     has_function_privilege('service_role', 'public.buscar_productos(jsonb, jsonb, int)', 'execute') as service_role_puede;
   ```
   Esperado: `anon_puede` y `authenticated_puede` en `false`,
   `service_role_puede` en `true`. Si alguno da distinto, NO seguir al paso
   siguiente — ver la trampa de "los dos revokes" en `CLAUDE.md`.
5. **Fast-forward de `main` a `entrega/busqueda-que-encuentra`** — ESTE es
   el paso que despliega:
   ```bash
   git fetch origin
   git checkout main
   git merge --ff-only origin/entrega/busqueda-que-encuentra
   git push origin main
   ```
   Confirmar en Dokploy que el contenedor se recreó con el SHA nuevo
   (`docker inspect <contenedor-app> --format '{{.Config.Image}}'`/logs de
   arranque) y que el dominio sigue respondiendo (`curl -I
   https://<tu-dominio>`).
6. **Re-correr la simulación de §2.1/§2.3 del plan** (los 6 nombres reales
   más "rin delantero bera kavak") llamando a `buscar_productos` DIRECTO
   contra el catálogo real, ya con la función en producción, y comparar
   contra la simulación vieja (la que midió 7 fallas de 16). Ver
   `docs/entregas/2026-09-26-la-busqueda-encuentra.md` para las consultas
   SQL exactas y cómo contar genérico/no_identificado sobre el resultado.
7. **Recién entonces** el operador enciende `buscar_repuesto` desde Control
   IA (interruptor por herramienta, `agent_tools`) — nunca antes: sin este
   orden, un catálogo real que todavía no se verificó contra la función
   nueva queda expuesto a los mismos 7 fallos de 16 que esta ola corrige.
8. **Medir 48 h** tras encender la herramienta: turnos que cotizan (con
   `TEXTO_CONFIRMAR_INVENTARIO`), turnos que preguntan (genérico,
   `PREGUNTA_FILTRO`/`PREGUNTA_FILTRO_PRODUCTO`), `no_identificado`,
   `log.warn("cifra_sin_fuente")` y 20 cotizaciones reales revisadas a mano
   contra el precio de Saint. Consultas concretas en la entrega.

**Sin variables de entorno nuevas.**

---

## 15. Entrega A de "Seba encuentra, no insiste, y el mostrador no deja a nadie esperando" (28-29/9/2026)

Origen: el estudio de solo lectura del VPS sobre 1.027 turnos (25/9 14:29 →
28/9 19:07 UTC) dio 457 turnos fallidos en 280 conversaciones, 45 graves.
Cuatro causas: la búsqueda descartaba la marca por la tolerancia N−1 y una
palabra descriptiva la tumbaba; "genérico" no miraba el stock; la pregunta
de filtro se repetía y nadie recordaba el pedido; y en la espera con
escalada abierta se reenviaban escenarios (un chat recibió el mismo PDF 8
veces en 20 minutos). Esta sección es SOLO la Entrega A (Seba). La Entrega B
(el mostrador: carrito por conversación, scroll y existencia, reasignación
por demora) sale aparte, desde la punta de A, en otra rama `entrega/*`, con
sus propias migraciones y su propio orden de encendido. El plan completo
está en `docs/planes/2026-09-28-seba-encuentra-y-el-mostrador-no-deja-esperando.md`
y la nota de entrega con los SHA y los comandos exactos, en
`docs/entregas/` (la redacta el orquestador al cerrar la entrega) — esta
sección solo dice el orden y qué verificar.

**Esta entrega NO se pushea a `main` directo — llega por la rama
`entrega/seba-encuentra`** (misma regla que §14: push a `main` SÍ despliega,
así que las migraciones se aplican y verifican ANTES del fast-forward).
Producción y `origin/main` estaban en `08e0fa5` con 81 migraciones; la
entrega suma **cinco** (el plan decía cuatro: la quinta, `20260928050000`,
la agregó el operador tras el hallazgo de T7) y deja **86**.

### Migraciones, en orden de fecha (TODAS ANTES del código)

Cada una con `psql -1 -v ON_ERROR_STOP=1` (sin `-1`, el `set local
lock_timeout` de la cabecera es un NO-OP silencioso y la guarda de la propia
migración aborta con un mensaje explícito). Cada una termina con `notify
pgrst` y se autoverifica con `raise exception` si algo no quedó como debía.

| # | Migración | Qué hace | Ojo |
|---|-----------|----------|-----|
| 1 | `20260928010000_busqueda_marca_obligatoria.sql` | `buscar_productos` con firma nueva de **cinco** parámetros (`p_opcionales`, `p_cilindrada`); retira la de tres con `drop function`. Columnas nuevas: `puntaje_opcional`, `puntaje_moto_nombre`, `puntaje_moto_cilindrada`, `empieza_con_producto`, `filas_con_maximo_y_stock`. `\M` tras dígito, `11.7` ↔ `H11.7`. | El código nuevo llama con `p_opcionales`: sin esta migración da 400. El código viejo (tres argumentos) sigue resolviendo a la nueva por los defaults, así que el hueco entre migración y deploy no rompe nada. |
| 2 | `20260928020000_corrector_de_terminos.sql` | `corregir_terminos(text[], text[])`, `security invoker`; crea `fuzzystrmatch` en el MISMO schema que `pg_trgm`. | Necesita permiso de `create extension`: correr como `postgres`. Si aborta con "fuzzystrmatch quedó en X y pg_trgm en Y" o "pg_trgm y fuzzystrmatch viven en el schema …", la extensión ya existía en otro lugar: leer el mensaje, no reintentar a ciegas. |
| 3 | `20260928030000_escenario_disponible_en_espera.sql` | `ai_playbooks.disponible_en_espera boolean not null default false`; marca por nombre Ubicación, Envio gratis Cashea y Postventa Cashea. | Mirar el `NOTICE` del conteo: se esperan **3** (o menos, sin abortar, si alguno se llama distinto en producción — en ese caso marcarlos a mano desde el panel). |
| 4 | `20260928040000_turnos_registran_busquedas.sql` | `agent_turns.catalog_queries jsonb`, nullable, sin backfill. | Sin ella, el `insert` de `logTurn` falla y aparece `turno_bitacora_no_escrita`. |
| 5 | `20260928050000_agentes_no_se_ascienden_solos.sql` | `agents_update_self` gana `with check`; trigger `agents_role_guard` (`security invoker`) sobre `agents.role`/`agents.id`. | La app nunca escribe `role`, así que no cambia nada visible; sí cierra el hueco por el que un asesor se daba `role = 'admin'`. |

Todas, sin `-1`, fallan cerradas; ninguna bloquea nada de forma prolongada
(la 1 toma un lock breve sobre una función, la 2 sobre el catálogo de
extensiones, la 3 y la 4 son `add column` sobre tablas chicas, la 5 sobre
`agents`, de un puñado de filas). No hace falta ventana de mantenimiento.

### Orden

1. **Respaldo** (`scripts/backup.sh`, §8).
2. **Simulacro de las cinco** dentro de `BEGIN … ROLLBACK` contra
   `supabase-db`, en orden, viendo los `NOTICE` (sobre todo el conteo de la
   3) y que ninguna aborte.
3. **Aplicar las cinco, una por una, en el orden de la tabla**:
   ```bash
   for m in 20260928010000_busqueda_marca_obligatoria \
            20260928020000_corrector_de_terminos \
            20260928030000_escenario_disponible_en_espera \
            20260928040000_turnos_registran_busquedas \
            20260928050000_agentes_no_se_ascienden_solos; do
     docker exec -i supabase-db env PGOPTIONS="-c lock_timeout=5s" psql -U postgres -d postgres \
       -1 -v ON_ERROR_STOP=1 < "supabase/migrations/$m.sql" || break
   done
   ```
   (`|| break`: si una aborta, NO seguir con la siguiente.)
4. **Verificar contra la base real** (nunca leyendo el `.sql`):
   ```sql
   -- (a) los permisos de las dos funciones nuevas: anon/authenticated en false, service_role en true
   select
     has_function_privilege('anon', 'public.buscar_productos(jsonb, jsonb, int, jsonb, jsonb)', 'execute') as bp_anon,
     has_function_privilege('authenticated', 'public.buscar_productos(jsonb, jsonb, int, jsonb, jsonb)', 'execute') as bp_auth,
     has_function_privilege('service_role', 'public.buscar_productos(jsonb, jsonb, int, jsonb, jsonb)', 'execute') as bp_service,
     has_function_privilege('anon', 'public.corregir_terminos(text[], text[])', 'execute') as ct_anon,
     has_function_privilege('authenticated', 'public.corregir_terminos(text[], text[])', 'execute') as ct_auth,
     has_function_privilege('service_role', 'public.corregir_terminos(text[], text[])', 'execute') as ct_service;
   -- (b) UNA sola sobrecarga de buscar_productos (la de tres argumentos ya no existe)
   select count(*) from pg_proc where proname = 'buscar_productos' and pronamespace = 'public'::regnamespace;   -- 1
   -- (c) fuzzystrmatch y pg_trgm en el mismo schema
   select extname, extnamespace::regnamespace from pg_extension where extname in ('pg_trgm', 'fuzzystrmatch');
   -- (d) los escenarios marcados (esperadas 3)
   select name, disponible_en_espera from public.ai_playbooks where disponible_en_espera order by name;
   -- (e) la columna de la bitácora
   select column_name, data_type, is_nullable from information_schema.columns
   where table_schema = 'public' and table_name = 'agent_turns' and column_name = 'catalog_queries';
   -- (f) el candado de roles: política con with check y trigger creado
   select policyname, with_check is not null as con_with_check from pg_policies
   where schemaname = 'public' and tablename = 'agents' and policyname = 'agents_update_self';
   select tgname from pg_trigger where tgrelid = 'public.agents'::regclass and tgname = 'agents_role_guard';
   ```
   Esperado: (a) `false, false, true` dos veces; (b) `1`; (c) mismo schema;
   (d) tres filas; (e) una fila `jsonb`, `YES`; (f) `con_with_check = true`
   y el trigger presente. Si alguno da distinto, NO seguir al paso 5 — ver
   la trampa de "los dos revokes" en `CLAUDE.md` para (a).
5. **Fast-forward de `main` a `entrega/seba-encuentra`** — ESTE es el paso
   que despliega:
   ```bash
   git fetch origin
   git checkout main
   git merge --ff-only origin/entrega/seba-encuentra
   git push origin main
   ```
   Confirmar en Dokploy que el contenedor se recreó con el SHA nuevo y que
   el dominio responde. **Sin variables de entorno nuevas**; la memoria del
   pedido usa el `REDIS_URL` que ya está (sin Redis Seba se comporta como
   antes, ver la trampa en `CLAUDE.md`).
6. **Tareas del operador (no son de código), desde el panel, en este
   orden:**
   1. Decidir cuál de los dos links de "CATALOGO CASCOS" es el vigente —
      `1wWJ1PvF…` (el que los asesores mandan, escrito a mano en el mensaje
      rápido el 28/9 a las 15:44 UTC) o `1oDrYm…` (el de `catalog_links.cascos`
      desde el 25/9)— y cargarlo en Control IA → Respuestas → Catálogos
      (`cascos`).
   2. **Reemplazar la URL a mano del mensaje rápido "CATALOGO CASCOS" por
      `{{catalogo:cascos}}`** (el modal de mensajes rápidos ya ofrece el
      botón "Reemplazar por {{catalogo:cascos}}" cuando la URL coincide con
      un catálogo configurado). Es lo que deja UNA sola fuente para Seba y
      para los asesores.
   3. **Marcar "Cede al inventario" en el escenario "CATALOGO CASCOS"**
      (`ai_playbooks.cede_al_inventario`, casilla del editor de escenario),
      si el operador quiere que un pedido de cascos con un modelo concreto
      cotice del inventario y no mande el PDF — ver la viñeta de las cuatro
      condiciones en `CLAUDE.md`; sin la marca, "CATALOGO CASCOS" sigue
      mandando su PDF como hoy.
   4. Revisar en el panel de escenarios que solo Ubicación, Envio gratis
      Cashea y Postventa Cashea tengan "Puede salir mientras espera al
      asesor" (D7). Cualquier otro escenario que el operador quiera
      disponible en la espera se marca a mano ahí.
7. **Escenario a mano en producción, con `buscar_repuesto` ya encendida**
   (o en el simulador): "Inca" (búsqueda con marca), "botas" (todo en cero
   → `sin_stock`, no pregunta), "asiento sbr" (la moto calza: como máximo tres
   con existencia, desempatadas por mayor existencia, y «Hay N opciones más
   para tu moto; el asesor te muestra el resto.» — corrección del 29/9/2026),
   **[SUPERADO el 29/9/2026 por el hotfix `3d3e9a0` y el 30/9 por D6: UNA opción por
   producto, sin «Hay N más»; ver §17, paso 8]**,
   un pedido sin la moto en el nombre ("guardafango para horse") y luego "24"
   (una sola pregunta; la respuesta suelta se combina con el pedido), una lista "batería y arranque" (un
   resultado por producto), un tipeo ("horsen") y un chat con la escalada
   abierta al que se le repite "¿dónde quedan?" (la ubicación sale una vez,
   no ocho).
8. **Medir 48 h.**
   ```sql
   -- qué resultado dieron las búsquedas del catálogo (con_existencia, agotados, generico,
   -- sin_resultados, sin_terminos, error)
   select r->>'resultado' as resultado, count(*)
   from public.agent_turns t, jsonb_array_elements(t.catalog_queries) r
   where t.catalog_queries is not null and t.created_at > now() - interval '48 hours'
   group by 1 order by 2 desc;
   -- cuántas usaron el corrector
   select count(*) from public.agent_turns t, jsonb_array_elements(t.catalog_queries) r
   where t.created_at > now() - interval '48 hours' and jsonb_typeof(r->'corregido') = 'array';
   ```
   Y en el log: `busqueda_catalogo` (una por llamada),
   `cotizacion_armada_por_codigo` y `pregunta_filtro_armada_por_codigo`
   (cuántos mensajes salen armados por el código), `promesa_de_asesor_sin_escalada`
   (cada una es una frase que ahora se volvió verdad al escalar — si son
   muchas, el modelo sigue prometiendo), `escenario_espera_ya_enviado`
   (cada uno es un envío repetido que ya no salió) y, sin subir,
   `cifra_sin_fuente`. Contra el estudio de referencia (457 fallidos en
   1.027 turnos, 45 graves): repetir la misma lectura de solo lectura y
   comparar; revisar a mano 20 cotizaciones contra el precio de Saint.

**Lo que NO cambia:** `cifra_sin_fuente` y `usdFromBs` (el redondeo del
dólar) no se tocaron; las 1.788 cotizaciones con el precio correcto y las
221 cifras con fuente del estudio son lo que hay que conservar.

---

## 16. Entrega B de "Seba encuentra, no insiste, y el mostrador no deja a nadie esperando" (29/9/2026)

Esta sección es SOLO la Entrega B (el mostrador): el carrito por conversación,
el scroll con "Ver más" y la pastilla de existencia en el panel del chat, y
"Nadie sin atender" (Seba contesta a los 10 minutos, el caso pasa a otro
asesor a los 15 de horario y, agotadas dos reasignaciones, se avisa a los
supervisores). Origen de esta última: 283 escaladas en 3 días, 201 sin un solo
mensaje del asesor a los 15 minutos (en 62 el cliente ni volvió a escribir).
La Entrega A (Seba, §15) sale en su propia rama. El plan completo está en
`docs/planes/2026-09-28-seba-encuentra-y-el-mostrador-no-deja-esperando.md` y
la nota de entrega con los SHA y los comandos exactos, en `docs/entregas/`
(la redacta el orquestador al cerrar la entrega) — esta sección solo dice el
orden y qué verificar.

**Esta entrega NO se pushea a `main` directo — llega por la rama
`entrega/mostrador-sin-esperas`** (misma regla que §14 y §15: push a `main` SÍ
despliega, así que las migraciones se aplican y verifican ANTES del
fast-forward). **La rama nace de la punta de A**: contiene también los commits
de `entrega/seba-encuentra`, así que el fast-forward de `main` a esta rama
despliega A y B juntas. Si la Entrega A todavía no se entregó, aplicar
primero sus cinco migraciones (§15, paso 3) y recién después las dos de aquí.
Producción quedará con 86 migraciones al terminar A (81 en `08e0fa5` + cinco);
esta entrega suma **dos** y deja **88**.

### Migraciones, en orden de fecha (TODAS ANTES del código)

Cada una con `psql -1 -v ON_ERROR_STOP=1` (sin `-1`, el `set local
lock_timeout` de la cabecera es un NO-OP silencioso y la guarda de la propia
migración aborta con un mensaje explícito). Cada una termina con `notify
pgrst` y se autoverifica con `raise exception` si algo no quedó como debía.

| # | Migración | Qué hace | Ojo |
|---|-----------|----------|-----|
| 1 | `20260929010000_carrito_por_conversacion.sql` | Tabla `conversation_cart_items` (`product_id` + `quantity`, sin precio; `unique (conversation_id, product_id)`), RLS con cuatro políticas `is_agent()`, `replica identity full` y alta en la publicación `supabase_realtime`. | Sin la tabla publicada el canal `cart-<id>` se suscribe bien y calla para siempre (la migración lo autoverifica). El código nuevo lee la tabla al abrir un chat: sin la migración, el panel da 404. |
| 2 | `20260929020000_demora_del_asesor.sql` | `conversation_delay_episodes` (RLS sin políticas, solo `service_role`); `agent_settings.demora_activa` (nace `false`) y `demora_activa_desde`; el CHECK de `conversation_handoffs.reason` pasa de 30 a **32** razones (`reasignada_por_demora`, `demora_sin_asesor`). | El `drop`/`add constraint` toma ACCESS EXCLUSIVE sobre `conversation_handoffs` mientras revisa las filas existentes: por eso va al final de la migración, con `lock_timeout = 5s`. Si aborta por el timeout, reintentar fuera de hora pico; NO subir el timeout. Sin ella, `recordHandoff` con `reasignada_por_demora` falla contra el CHECK viejo. |

Ninguna bloquea nada de forma prolongada (la 1 crea una tabla nueva y toca la
publicación; la 2 crea otra tabla, dos columnas nullable/con default y
reescribe un CHECK). No hace falta ventana de mantenimiento. Ninguna función
`security definer` nueva: nada que revocar.

### Orden

1. **Respaldo** (`scripts/backup.sh`, §8).
2. **Simulacro de las dos** dentro de `BEGIN … ROLLBACK` contra
   `supabase-db`, en orden, viendo los `NOTICE` de autoverificación y que
   ninguna aborte.
3. **Aplicar las dos, una por una, en el orden de la tabla**:
   ```bash
   for m in 20260929010000_carrito_por_conversacion \
            20260929020000_demora_del_asesor; do
     docker exec -i supabase-db env PGOPTIONS="-c lock_timeout=5s" psql -U postgres -d postgres \
       -1 -v ON_ERROR_STOP=1 < "supabase/migrations/$m.sql" || break
   done
   ```
   (`|| break`: si una aborta, NO seguir con la siguiente.)
4. **Verificar contra la base real** (nunca leyendo el `.sql`):
   ```sql
   -- (a) el carrito: publicado en Realtime, réplica completa, RLS y cuatro políticas
   select count(*) from pg_publication_tables
   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversation_cart_items';   -- 1
   select relreplident, relrowsecurity from pg_class
   where oid = 'public.conversation_cart_items'::regclass;                                                  -- f, t
   select count(*) from pg_policies where schemaname = 'public' and tablename = 'conversation_cart_items';  -- 4
   select has_table_privilege('anon', 'public.conversation_cart_items', 'select') as anon_lee;              -- false
   -- (b) la tabla de episodios: RLS sin políticas y cerrada a anon/authenticated
   select relrowsecurity from pg_class where oid = 'public.conversation_delay_episodes'::regclass;          -- t
   select count(*) from pg_policies where schemaname = 'public' and tablename = 'conversation_delay_episodes';   -- 0
   select
     has_table_privilege('authenticated', 'public.conversation_delay_episodes', 'select,insert,update,delete') as auth,
     has_table_privilege('anon', 'public.conversation_delay_episodes', 'select,insert,update,delete') as anon,
     has_table_privilege('service_role', 'public.conversation_delay_episodes', 'select,insert,update,delete') as service;
   -- (c) el CHECK de razones: las dos nuevas, y ninguna vieja perdida
   select pg_get_constraintdef(oid) like '%reasignada_por_demora%' as reasignada,
          pg_get_constraintdef(oid) like '%demora_sin_asesor%' as sin_asesor,
          pg_get_constraintdef(oid) like '%fuera_de_tema_repetido%' as conserva_la_ultima_vieja
   from pg_constraint
   where conrelid = 'public.conversation_handoffs'::regclass and conname = 'conversation_handoffs_reason_check';
   -- (d) el interruptor: existe y nace APAGADO
   select demora_activa, demora_activa_desde from public.agent_settings;
   ```
   Esperado: (a) `1`, `f | t`, `4`, `false`; (b) `t`, `0` y `false, false,
   true` (`authenticated` NO puede ni leer la tabla: recibe
   `insufficient_privilege`, no 0 filas); (c) `true, true, true`; (d) `false,
   null`. Si alguno da distinto, NO seguir al paso 5.
5. **Fast-forward de `main` a `entrega/mostrador-sin-esperas`** — ESTE es el
   paso que despliega:
   ```bash
   git fetch origin
   git checkout main
   git merge --ff-only origin/entrega/mostrador-sin-esperas
   git push origin main
   ```
   Confirmar en Dokploy que el contenedor se recreó con el SHA nuevo y que el
   dominio responde. **Sin variables de entorno nuevas.**
6. **Verificar que el servicio `cron` del compose tiene el `curl` nuevo.**
   Esta entrega agrega una llamada a `/api/cron/asesor-sin-responder` en el
   bucle de `cron` (en `docker-compose.yml` y en `docker-compose.dokploy.yml`)
   y, a diferencia de un cambio de código, un cambio de compose puede exigir
   que Dokploy recree ese servicio (redeploy del stack completo, no solo de
   la imagen):
   ```bash
   docker inspect <contenedor-cron> --format '{{.Created}}'          # posterior al deploy
   docker inspect <contenedor-cron> --format '{{json .Config.Cmd}}' | grep -c asesor-sin-responder   # >= 1
   ```
   Si el contenedor `cron` conserva la fecha vieja o el `grep` da 0, hacer el
   redeploy del stack desde el panel de Dokploy (no a mano; ver §10 sobre los
   labels de Traefik). Comprobar que el endpoint responde y que, con la demora
   apagada, no hace nada:
   ```bash
   docker exec <contenedor-cron> sh -c \
     'curl -sS -X POST http://app:3000/api/cron/asesor-sin-responder -H "Authorization: Bearer $CRON_SECRET"'
   ```
   Esperado: `{"ok":true,"activa":false,…}`. Un `401` es el `CRON_SECRET` mal
   copiado; un `503`, que falta en el Environment.
7. **Orden de encendido de la demora — DESPLEGAR B, AVISAR A LOS ASESORES,
   ENCENDER.** La demora nace APAGADA y el cron ya corre cada minuto sin
   efecto mientras esté así, de modo que el deploy es seguro por sí solo. Lo
   que sí cambia la vida de los asesores es encenderla (pueden perder un caso
   a los 15 minutos de horario si no escriben), así que:
   1. Desplegar B (pasos 1-6) y confirmar que la demora sigue apagada.
   2. **Avisar a los asesores** —antes, no después— de la regla: a los 10
      minutos sin que una persona escriba, Seba contesta al cliente **y, si la
      IA de ese chat estaba pausada, la vuelve a encender** (los asesores no
      reactivan la IA después de hablar con el cliente; el primer mensaje real
      de un asesor la apaga de nuevo, como siempre); a los 15 minutos de
      horario, el caso pasa a otro asesor (y al segundo intento fallido, a un
      supervisor). Escribirle al cliente lo evita.
   3. **Encender "Reasignar si el asesor tarda"** en Control IA (solo
      supervisor/admin). Encender sella `demora_activa_desde = now()`: es el
      corte del backlog, nada anterior a ese instante abre episodio, y
      apagarla y volver a encenderla lo sella de nuevo (lo ocurrido con el
      interruptor apagado no se persigue después).
8. **Cambios visibles a avisar a los asesores** (no son fallas):
   - **D6, el precio del carrito es el vigente.** Una cotización de Seba que
     el asesor agrega al carrito se factura al precio de HOY, no al que se le
     dijo al cliente; si difieren, el renglón muestra "cotizado $X · hoy $Y".
     Es la decisión del plan (el carrito no guarda precio), no un bug.
   - El panel del chat tiene un bloque **"Lo que lleva el cliente"** entre la
     búsqueda de inventario y las notas: sobrevive a cerrar el modal o
     recargar la pestaña, y otro asesor lo ve en vivo. "Cerrar venta" lo toma
     tal cual y, al cerrar, lo vacía (si el vaciado falla, el modal avisa y
     hay que quitar los renglones a mano).
   - La búsqueda del panel trae hasta 20 resultados con "Ver más" y scroll
     propio, y cada uno lleva su pastilla de existencia ("12 en stock" /
     "Agotado"). (Solo código; verificar a ojo tras el deploy.)
9. **Escenario a mano (en el simulador o con un chat de prueba).**
   - Carrito: agregar dos repuestos desde la búsqueda, uno repetido (suma
     unidades, no duplica), recargar la pestaña (siguen ahí), abrir el mismo
     chat desde otro navegador (se ve en vivo), cerrar la venta (el carrito
     queda vacío).
   - Demora, con la demora YA encendida y un chat de prueba (con la IA
     pausada): una escalada sin que el asesor escriba → a los 10 minutos Seba
     responde una vez ("Gracias por esperar…"), quedan la nota "Seba respondió
     por demora de N min" y la de "Seba reactivó la IA en este chat…", y el
     chat pasa a tener `ai_enabled = true`; si el cliente escribe algo nuevo
     Seba lo contesta con normalidad, y si un asesor escribe la IA se apaga
     sola; a los 15 minutos de horario el chat pasa a otro asesor (nunca al
     mismo) y le aparece el aviso de asignación; sin más respuesta, a la
     tercera se avisa a un supervisor/admin y no se rota más.
10. **Medir 48 h.**
    ```sql
    -- cuántas reasignaciones y avisos a supervisor dejó la demora
    select reason, count(*) from public.conversation_handoffs
    where reason in ('reasignada_por_demora', 'demora_sin_asesor')
      and created_at > now() - interval '48 hours'
    group by 1;
    -- episodios por origen: cuántos respondió Seba, cuántas reasignaciones, cuántos llegaron al tope
    select origen,
           count(*) as episodios,
           count(responded_at) as respondio_seba,
           coalesce(sum(reassignments), 0) as reasignaciones,
           count(*) filter (where reassignments >= 2) as llegaron_al_tope,
           count(supervisor_notified_at) as avisos_a_supervisor
    from public.conversation_delay_episodes
    where created_at > now() - interval '48 hours'
    group by 1;
    -- las notas internas que dejó cada respuesta de Seba por demora
    select count(*) from public.messages
    where sender_type = 'system' and is_internal_note
      and content like 'Seba respondió por demora%'
      and created_at > now() - interval '48 hours';
    -- cuántas veces reactivó la IA después de responder (una por chat que la tenía pausada)
    select count(*) from public.messages
    where sender_type = 'system' and is_internal_note
      and content like 'Seba reactivó la IA%'
      and created_at > now() - interval '48 hours';
    -- colisión: una reactivación (devuelto_a_ia de sistema) seguida de DOS respuestas de la IA al mismo mensaje
    -- debería dar 0; si da algo, abrir el chat y revisar los `turno_*` del log
    select h.conversation_id, h.created_at
    from public.conversation_handoffs h
    where h.reason = 'devuelto_a_ia' and h.created_by = 'system'
      and h.created_at > now() - interval '48 hours'
      and (select count(*) from public.messages m
           where m.conversation_id = h.conversation_id and m.sender_type = 'ai'
             and m.direction = 'outbound' and not m.is_internal_note
             and m.created_at between h.created_at - interval '2 minutes' and h.created_at + interval '2 minutes') > 1;
    ```
    (`conversation_delay_episodes` solo se lee como `postgres`/`service_role`.)
    Y en el log: `respuesta_por_demora` (con `via`: `respuesta_del_modelo`,
    `escenario` o `texto_fijo`), `ia_reactivada_por_demora` y `ia_no_reactivada`
    (con `motivo`: `asesor_escribio`, `cliente_escribio_de_nuevo`,
    `ya_estaba_encendida`; `ia_reactivada_por_demora_fallida` no debería
    aparecer: es la IA que quedó pausada tras responder),
    `reasignada_por_demora`, `demora_sin_asesor`
    y `demora_sin_respuesta` con su `motivo` (`asesor_ya_respondio`,
    `fuera_de_ventana`, `turno_en_curso`, `agente_no_puede_correr`… — cada uno
    es un turno por demora que NO salió y por qué). Vigilar además
    `reasignacion_sin_candidato` (nadie a quién rotar: se reintenta cada
    minuto), `demora_encendida_sin_fecha` (no debería aparecer) y
    `demora_conversacion_fallida`. Lo que hay que decidir con los datos: si
    los 10/15 minutos calzan con el ritmo real del mostrador, y si el tope de
    2 reasignaciones alcanza.

**Cambio de diseño del 29/9/2026 (sin migración nueva):** el turno por demora
SÍ reactiva la IA. Si `ai_enabled` estaba en `false`, después de enviar con
éxito y dentro del lock de la conversación, un UPDATE condicionado la vuelve
a encender (el trigger deja una fila `devuelto_a_ia` con `created_by =
'system'`; sin asesor asignado además sella `ai_resume_cutoff_at`, así que
el turno normal que llegue justo después no repite la respuesta). El cron de
demora reconoce esa fila y NO la toma por cierre de la escalada, de modo que
la reasignación a los 15 min y el aviso al supervisor siguen igual. No hay
migración ni variable nueva: el único cambio de esquema/CI es el test
`supabase/tests/reactivacion_por_demora.sql`, que fija lo que hacen los
triggers (corre en el job `migraciones`).

**Lo que NO cambia:** la cola de turnos, el interruptor global de la IA y la
regla "un asesor que escribe apaga a Seba" (el primer mensaje real de un
asesor apaga `ai_enabled` por trigger, también después de esta
reactivación). La IA sigue sin escalar desde el turno por demora.

---

## 17. Entrega A2 "Seba no cotiza lo que no es" (30/9/2026)

Origen: la Entrega A (§15, `6c8ce24`) está en producción desde el 29/9 y el
VPS le volvió a pasar los 597 turnos del estudio: 116 mejoran y **53
empeoran**. El mismo 29/9 a las 13:14 VE un cliente con una SBR 2025 mandó una
lista de cinco cosas y solo el asiento salió bien (cauchos de scooter de rin
10 por "caucho trasero", kits de rodamiento de otras motos, un aditivo de
metales por "aceite"). Tres de las causas eran errores de diseño de A: la
moto calzaba por prefijo de palabra (`gr` contra GRIS), el año era un término
obligatorio y el corrector de tipeos no tenía límites (pareja→para dio un
agotado falso; vicera→visera cotizó una VISERA en vez del casco). A2 los
corrige, suma la decisión D6 (una sola opción) y una pestaña «Búsquedas» en
Control IA para supervisar todo esto sin abrir la base. El plan es
`docs/planes/2026-09-30-seba-no-cotiza-lo-que-no-es.md`, los casos medidos por
el VPS están en `docs/planes/2026-09-30-seba-a2-casos-del-vps.md` y la nota de
entrega con la rama, el orden de commits y los casos esperados, en
`docs/entregas/2026-09-30-seba-a2.md` — esta sección solo dice el orden y
qué verificar.

**Esta entrega NO se pushea a `main` directo — llega por la rama
`entrega/seba-a2`** (misma regla que §14 a §16: push a `main` SÍ despliega, así
que las migraciones se aplican y verifican ANTES del fast-forward). La rama
nace de `3d3e9a0` (`main` con la Entrega B y el hotfix de "una sola opción");
producción debería estar ahí con **88** migraciones — **preguntar en qué commit
está antes de asumirlo** — y esta entrega suma **seis** y deja **94**. La
numeración (`20260930*`) no depende de B (`20260929*`): el orden por fecha
coincide con el orden de aplicación, y `migration list` no las muestra fuera
de orden.

### Migraciones, en orden de fecha (TODAS ANTES del código)

Cada una con `psql -1 -v ON_ERROR_STOP=1` y `PGOPTIONS="-c lock_timeout=5s"`
(sin `-1`, el `set local lock_timeout` de la cabecera es un NO-OP silencioso y
la guarda de la propia migración aborta con un mensaje explícito). Cada una
termina con `notify pgrst, 'reload schema'` (sin él, PostgREST sirve el
esquema cacheado y la función nueva da 400) y se autoverifica con `raise
exception` si algo no quedó como debía.

| # | Migración | Qué hace | Ojo |
|---|-----------|----------|-----|
| 1 | `20260930010000_busqueda_por_palabra_moto_y_variantes.sql` | Helper `patron_busqueda(text, text)` (única fuente de los regex) y `buscar_productos` con **nueve** parámetros; retira la de cinco con `drop function`. La moto calza por palabra; columnas nuevas (`nombra_otra_moto`, `es_universal`, `puntaje_variante`…) y ventanas antes del límite; el desempate final es la existencia. | Todos los parámetros nuevos tienen default: el código viejo (tres a cinco argumentos) sigue resolviendo a la firma nueva, así que el hueco entre migración y deploy no rompe nada. El código NUEVO exige esta migración: sin ella `p_variantes` da 400. |
| 2 | `20260930020000_corrector_con_limites.sql` | `clave_fonetica(text)` y `corregir_terminos` con **cuatro** parámetros (`p_marcas`, `p_excluidos`); retira la de dos con `drop function`. | Crea `fuzzystrmatch` con `create extension if not exists` en el MISMO schema que `pg_trgm`: correr como `postgres`. Si aborta con "fuzzystrmatch quedó en X y pg_trgm en Y" o "pg_trgm y fuzzystrmatch viven en el schema …", la extensión ya existía en otro lugar: leer el mensaje, no reintentar a ciegas. |
| 3 | `20260930030000_terminos_relajables.sql` | `diagnosticar_terminos(jsonb, integer)` (D3: qué palabra tumba la búsqueda). | Requiere la 1 (usa `patron_busqueda`): si se aplicó fuera de orden, falla cerrada y lo dice. |
| 4 | `20260930040000_sinonimos_de_seba.sql` | MIGRACIÓN DE DATOS: siembra 16 sinónimos globales en `ai_lessons` (`express`→`xpress`, `litros`→`lts`, `boca pato`→`pico pato`, `relacion`→`corona` y `piñon`…). Idempotente por par; `created_by` queda NULL a propósito. | Mirar el `NOTICE` del conteo (16 en una base sin sinónimos previos; si el operador ya había cargado alguno a mano no lo duplica). Editables desde Control IA → Lecciones. |
| 5 | `20260930050000_leccion_no_corregir.sql` | Amplía el CHECK de `ai_lessons.kind` a `nota`/`sinonimo`/`no_corregir` y agrega `ai_lessons_no_corregir_requires_word`. | La palabra va en `synonym_from`, sin columna nueva; la RLS no cambia (cuatro políticas). Sin ella, el botón «No corregir esta palabra» da un error de CHECK. |
| 6 | `20260930060000_resumen_busquedas.sql` | `resumen_busquedas(timestamptz)` y `terminos_de_busquedas(timestamptz)`, `security definer` con `is_agent()` chequeado UNA vez (la RLS por fila de `agent_turns` es el agujero de `20260921030000`). | Únicas funciones `security definer` nuevas: los dos revokes y `grant` a `authenticated` y `service_role`; el guardián `permisos-funciones.test.ts` cuenta ahora **28**. El código nuevo la llama al abrir Control IA: sin la migración, la pestaña «Búsquedas» avisa que no pudo leer (el resto del panel sigue). |

Ninguna bloquea nada de forma prolongada: las funciones se reemplazan con
`drop`/`create` dentro de la misma transacción (un lock breve sobre la función,
con tope de 5 s), la 4 inserta 16 filas y la 5 reescribe un CHECK de una tabla
chica. No hace falta ventana de mantenimiento.

### Orden

1. **Respaldo** (`scripts/backup.sh`, §8).
2. **Simulacro de las seis** dentro de `BEGIN … ROLLBACK` contra `supabase-db`,
   en orden, viendo los `NOTICE` (sobre todo el conteo de la 4 y el schema de
   `fuzzystrmatch` de la 2) y que ninguna aborte.
3. **Aplicar las seis, una por una, en el orden de la tabla**:
   ```bash
   for m in 20260930010000_busqueda_por_palabra_moto_y_variantes \
            20260930020000_corrector_con_limites \
            20260930030000_terminos_relajables \
            20260930040000_sinonimos_de_seba \
            20260930050000_leccion_no_corregir \
            20260930060000_resumen_busquedas; do
     docker exec -i supabase-db env PGOPTIONS="-c lock_timeout=5s" psql -U postgres -d postgres \
       -1 -v ON_ERROR_STOP=1 < "supabase/migrations/$m.sql" || break
   done
   ```
   (`|| break`: si una aborta, NO seguir con la siguiente.) Registrar cada una
   en `supabase_migrations.schema_migrations` como en §7 (`insert … (version,
   name)`), para que `supabase db push` no intente reaplicarla.
4. **Verificar contra la base real** (nunca leyendo el `.sql`):
   ```sql
   -- (a) permisos: las funciones de búsqueda cerradas a authenticated y abiertas a service_role
   select
     has_function_privilege('anon', 'public.buscar_productos(jsonb, jsonb, integer, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb)', 'execute') as bp_anon,
     has_function_privilege('authenticated', 'public.buscar_productos(jsonb, jsonb, integer, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb)', 'execute') as bp_auth,
     has_function_privilege('service_role', 'public.buscar_productos(jsonb, jsonb, integer, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb)', 'execute') as bp_service,
     has_function_privilege('authenticated', 'public.corregir_terminos(text[], text[], text[], text[])', 'execute') as ct_auth,
     has_function_privilege('service_role', 'public.corregir_terminos(text[], text[], text[], text[])', 'execute') as ct_service,
     has_function_privilege('authenticated', 'public.diagnosticar_terminos(jsonb, integer)', 'execute') as dt_auth,
     has_function_privilege('service_role', 'public.diagnosticar_terminos(jsonb, integer)', 'execute') as dt_service,
     has_function_privilege('authenticated', 'public.patron_busqueda(text, text)', 'execute') as pb_auth,
     has_function_privilege('authenticated', 'public.clave_fonetica(text)', 'execute') as cf_auth;
   -- (b) las dos del panel: abiertas a authenticated, cerradas a anon
   select
     has_function_privilege('anon', 'public.resumen_busquedas(timestamptz)', 'execute') as rb_anon,
     has_function_privilege('authenticated', 'public.resumen_busquedas(timestamptz)', 'execute') as rb_auth,
     has_function_privilege('anon', 'public.terminos_de_busquedas(timestamptz)', 'execute') as tb_anon,
     has_function_privilege('authenticated', 'public.terminos_de_busquedas(timestamptz)', 'execute') as tb_auth;
   -- (c) UNA sola sobrecarga de cada una (las firmas viejas ya no existen)
   select proname, count(*) from pg_proc
   where pronamespace = 'public'::regnamespace and proname in ('buscar_productos', 'corregir_terminos')
   group by 1;
   -- (d) los patrones: 45 calza 45T y no 5000; la moto gr calza GR250 y no GRIS
   select 'corona 45t' ~ public.patron_busqueda('45', 'prod')  as calza_45t,
          'motul 5000' ~ public.patron_busqueda('50', 'prod')  as calza_5000,
          'maleta gr250' ~ public.patron_busqueda('gr', 'moto') as calza_gr250,
          'maleta gris' ~ public.patron_busqueda('gr', 'moto')  as calza_gris;
   -- (e) fuzzystrmatch y pg_trgm en el mismo schema
   select extname, extnamespace::regnamespace from pg_extension where extname in ('pg_trgm', 'fuzzystrmatch');
   -- (f) los 16 sinónimos y el CHECK de la lección nueva
   select count(*) from public.ai_lessons where kind = 'sinonimo' and scope = 'global' and created_by is null;
   select pg_get_constraintdef(oid) like '%no_corregir%' as check_amplio
   from pg_constraint where conrelid = 'public.ai_lessons'::regclass and conname = 'ai_lessons_kind_check';
   select count(*) from pg_constraint
   where conrelid = 'public.ai_lessons'::regclass and conname = 'ai_lessons_no_corregir_requires_word';
   ```
   Esperado: (a) `bp_anon`, `bp_auth`, `ct_auth`, `dt_auth`, `pb_auth` y
   `cf_auth` en `false`; `bp_service`, `ct_service` y `dt_service` en `true`;
   (b) `false, true, false, true`; (c) `buscar_productos | 1` y
   `corregir_terminos | 1`; (d) `true, false, true, false`; (e) mismo
   schema; (f) `16` (o más si el operador ya había cargado alguno a mano con
   `created_by` nulo), `true` y `1`. Y la del panel **como un agente, no como
   postgres** (`postgres` salta la RLS y no mide nada; ver la trampa de
   `20260921030000` en `CLAUDE.md`):
   ```sql
   begin;
   set local role authenticated;
   select set_config('request.jwt.claims',
     json_build_object('sub', (select id from public.agents limit 1), 'role', 'authenticated')::text, true);
   select public.resumen_busquedas(now() - interval '7 days') is not null as resumen_ok;   -- true
   rollback;
   ```
   Si alguno da distinto, NO seguir al paso 5 — ver la trampa de "los dos
   revokes" en `CLAUDE.md` para (a) y (b).
5. **El arnés, ANTES del fast-forward — el VPS repite el suyo.** El arnés del
   repo (`npm run test:arnes`, ver `CLAUDE.md`) carga y borra un fixture de 301
   productos `A2FIX-` en `products`: **no correrlo contra la base viva de
   producción** (el CI ya lo corrió sobre una base reconstruida desde cero con
   estas mismas migraciones, y en local contra la base de desarrollo). Lo que
   sí hay que hacer es el equivalente del VPS: repetir sus 597 turnos del
   estudio del 29/9 contra `entrega/seba-a2` —con las seis migraciones ya
   aplicadas y la búsqueda de solo lectura— y comparar contra `3d3e9a0`.
   **Criterio: 0 turnos peor.** Los 53 turnos "peor" de A tienen que quedar
   resueltos o explicados uno por uno; los cambios deliberados de D1 (la nota
   de entrega los lista: por ejemplo "rin trasero paleta" para una TX250 ya
   no cotiza el RIN EK XPRESS, escala por nombrar otra moto) se explican, no
   cuentan como peor. Con un solo turno peor sin explicar, NO hacer el
   fast-forward.
6. **Fast-forward de `main` a `entrega/seba-a2`** — ESTE es el paso que
   despliega:
   ```bash
   git fetch origin
   git checkout main
   git merge --ff-only origin/entrega/seba-a2
   git push origin main
   ```
   Confirmar en Dokploy que el contenedor se recreó con el SHA nuevo y que el
   dominio responde. **Sin variables de entorno nuevas ni cambio de compose**;
   la memoria del pedido usa el `REDIS_URL` que ya está (sin Redis Seba se
   comporta como antes, ver la trampa en `CLAUDE.md`).
7. **Verificar la pestaña «Búsquedas» (Control IA).** Entrar a `/agent-control`
   con un usuario supervisor o admin y abrir la pestaña «Búsquedas del
   catálogo», al lado de «Lecciones»:
   - **Carga sin error.** El bloque A "Búsquedas del catálogo" muestra el
     selector de período (Hoy / 7 días / 30 días) y sus números; la pestaña
     lleva el contador de las búsquedas de HOY. Si dice "No se pudo cargar … falta
     aplicar la migración 20260930060000", falta la 6 (o el `notify pgrst`): el
     resto de Control IA tiene que seguir funcionando igual.
   - **Filas de antes de A2.** Las búsquedas guardadas antes del deploy (v1,
     sin la clave `v`) se leen igual: lo que no registraron se pinta «—» y el
     resumen avisa cuántas son anteriores a A2. Nunca un cero que parezca
     verdad.
   - **Un turno nuevo.** Con `buscar_repuesto` encendida, mandar por WhatsApp
     "aceite inca" a un chat de prueba: en segundos aparece la fila en "Turnos
     con búsqueda" (refresco por `postgres_changes` sobre `agent_turns`; si no
     aparece sola, recargar), y al expandirla se ve lo que se buscó, el
     corrector, la decisión con sus conteos, lo cotizado y los avisos.
   - **Los botones.** «Abrir chat» abre esa conversación; «Enseñar sinónimo»
     abre el modal de lecciones con el primer término que no calzó ya
     precargado y alcance global; en "Correcciones del corrector", «No corregir
     esta palabra» crea una lección `no_corregir` que aparece en «Lecciones»
     como "Palabra protegida del corrector" y se puede apagar.
   - **Las cifras contra la base**, con la misma lectura que usa el panel:
     ```sql
     select coalesce(r->>'v', '1') as version, count(*)
     from public.agent_turns t, jsonb_array_elements(t.catalog_queries) r
     where t.catalog_queries is not null and t.created_at > now() - interval '48 hours'
     group by 1;
     ```
     (a las pocas horas del deploy debe haber filas `2`, y el resumen de la
     pestaña tiene que sumar lo mismo que esta consulta).
8. **Escenario a mano en producción, con `buscar_repuesto` encendida** (o en el
   simulador). Con **D6 cada producto pedido cotiza UNA opción** —la de mejor
   relevancia y, a igual relevancia, la de más existencia—, sin "Hay N opciones
   más" (lo que dice el paso 7 de §15 sobre "asiento sbr" quedó superado por el
   hotfix del 29/9 y por D6):
   - la lista real del 29/9 con una SBR 2025 ("caucho n° 18 delantero, caucho
     n° trasero, rodamiento, asiento, aceite"): el asiento SBR de más
     existencia, el rodamiento solo si es de la marca del cliente (un KIT
     RODAMIENTO BERA que nombra solo la marca), y los otros tres "hay varias
     opciones; el asesor te ayuda a elegir"; una sola escalada
     `confirmar_inventario` con los cinco renglones en la nota;
   - "casco frankie negro vicera azul": el CASCO FRANKIE NEGRO MATE V/AZUL,
     nunca la VISERA; "llanta": sin resultados, nunca LIGA FRENO LATA;
     "intercomunicador para parejas" + "ni idea": UN intercomunicador con
     existencia, nunca un agotado;
   - "muéstrame todas" tras "intercomunicador": hasta tres con existencia
     (la única excepción de D6);
   - "tanque azul" para una SBR con los azules agotados: "azul agotado" y UNA
     alternativa SBR; "defensa" para una moto que ninguna nombra: escala sin
     cotizar una de otra moto ni la primera por orden alfabético.
9. **Medir 48 h.**
   ```sql
   -- qué tipo de aviso dio cada búsqueda v2
   select a->>'tipo' as aviso, count(*)
   from public.agent_turns t,
        jsonb_array_elements(t.catalog_queries) r,
        jsonb_array_elements(case when jsonb_typeof(r->'avisos') = 'array' then r->'avisos' else '[]'::jsonb end) a
   where r->>'v' = '2' and t.created_at > now() - interval '48 hours'
   group by 1 order by 2 desc;
   -- cuántas búsquedas relajaron una palabra y cuántas correcciones descartó la guarda de producto
   select count(*) filter (where jsonb_typeof(r->'relajados') = 'array' and jsonb_array_length(r->'relajados') > 0) as relajadas,
          count(*) filter (where jsonb_typeof(r->'correccionDescartada') = 'array') as correcciones_descartadas,
          count(*) filter (where jsonb_typeof(r->'corregido') = 'array') as correcciones_aplicadas
   from public.agent_turns t, jsonb_array_elements(t.catalog_queries) r
   where r->>'v' = '2' and t.created_at > now() - interval '48 hours';
   -- el resultado de cada búsqueda, para comparar con las 48 h de A (§15, paso 8)
   select r->>'resultado' as resultado, count(*)
   from public.agent_turns t, jsonb_array_elements(t.catalog_queries) r
   where t.catalog_queries is not null and t.created_at > now() - interval '48 hours'
   group by 1 order by 2 desc;
   ```
   Y en el log: `busqueda_catalogo` (una por llamada),
   `correccion_descartada_por_producto` (cada una es un tipeo que A habría
   convertido en otro producto), `diagnostico_terminos_fallido` y
   `correccion_terminos_fallida` (no deberían aparecer: sin diagnóstico no se
   relaja nada y sin corrector se busca tal cual, pero indican una migración
   faltante o un corte), `lecciones_no_corregir_no_legibles` y
   `herramienta_catalogo_fallo`. Lo que hay que decidir con los datos: qué
   sinónimos y qué «No corregir» faltan (los bloques C y D de la pestaña
   existen para eso) y si el VPS, al repetir el estudio, mide menos de 53
   turnos peor.

**Lo que NO cambia:** la marca obligatoria (sin N−1), mirar el stock antes de
decir "tenemos", una sola pregunta de filtro por pedido, la cotización armada
por código, la memoria del pedido, `usdFromBs` y `cifra_sin_fuente`. La deuda
conocida de `conversation_quotes` (un insert que falla sin que nadie lo mire)
está en `CLAUDE.md` y no la toca esta entrega.

---

## 18. WhatsApp por 360dialog (8/10/2026)

El número de Meta se perdió por facturación; el nuevo (+58 422 894 7095) vive
en 360dialog. El código habla con los dos proveedores y elige por
`WHATSAPP_PROVIDER` (sin definir = `meta`, como hasta `52a8b4c`). Paso a paso,
con el SQL del canal y el `curl` del webhook:
`docs/entregas/2026-10-08-360dialog.md`. Sin migraciones.

| Variable | Con `meta` | Con `360dialog` |
|---|---|---|
| `WHATSAPP_PROVIDER` | `meta` o vacía | `360dialog` |
| `WHATSAPP_ACCESS_TOKEN` | obligatoria para enviar | no se lee |
| `WHATSAPP_APP_SECRET` | obligatoria en producción (firma HMAC) | no se lee |
| `D360_API_KEY` | no se lee | obligatoria (header `D360-API-KEY`) |
| `D360_BASE_URL` | no se lee | opcional, default `https://waba-v2.360dialog.io` |
| `WHATSAPP_WEBHOOK_TOKEN` | no se lee | obligatoria en producción (header `X-SBK-Webhook-Token`) |

**Verificación:** `/api/health` sin nada en `missing`; un texto entrante llega
a la bandeja (si el log dice `webhook_token_invalido`, el header no llega o no
coincide); una imagen entrante se ve en el chat; responden el asesor y Seba;
salen los checks de entregado/leído.

**Volver a Meta** (si algún día hace falta): `WHATSAPP_PROVIDER=meta` con
`WHATSAPP_ACCESS_TOKEN` y `WHATSAPP_APP_SECRET` cargadas, actualizar la fila
de `whatsapp_channels` con el `phone_number_id` de Meta y redesplegar.

---

## 19. El rol `caja`: usuarios que solo leen el Inventario (13/10/2026)

Migración `20261013010000_rol_caja.sql` (commit aparte, con `[migración]` en
el título). Una cuenta de caja entra al CRM y ve SOLO el Inventario: precio
promoción, existencia y peso (la tarifa de envío y el precio estándar quedaron
fuera el 14/10/2026, ver más abajo). No ve conversaciones, clientes, ventas,
facturas ni configuración, y no puede escribir nada (ni el peso). El candado
está en la base (RLS), no en la interfaz.

**Qué cambia en la base:** `agents.role` admite `'caja'`; `is_agent()` pasa a
exigir `role <> 'caja'` (agent/supervisor/admin no notan nada); la función
nueva `can_read_inventory()` abre políticas de SOLO LECTURA sobre `products`,
`product_compatibility`, `exchange_rates` y las seis tablas del catálogo de
motos (`tarifa_mrw_usd` ya NO la usa desde el 14/10/2026); la caja lee su propia fila de
`agents` y no la edita; subir archivos al bucket `whatsapp-media` ahora exige
ser agente.

### Orden y comando

La migración va ANTES del código que muestra el Inventario a la caja (el
código nuevo asume que existe). Se aplica dentro de UNA transacción, como las
anteriores — sin `-1`, el `set local lock_timeout` es un no-op y la migración
aborta a propósito con un mensaje explícito:

```bash
PGOPTIONS="-c lock_timeout=5s" psql -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261013010000_rol_caja.sql
```

Toca `agents` (que `is_agent()` lee en todas las políticas) y la política de
INSERT de `storage.objects`; el DDL es corto (milisegundos), pero evitar la
hora pico. La migración se autoverifica y termina con `notify pgrst`.

### Verificar

1. Salida del `psql`: `autoverificación del rol caja correcta`, sin `ERROR`.
2. Las funciones, desde `psql`:
   ```sql
   select has_function_privilege('anon',          'public.can_read_inventory()', 'EXECUTE'); -- false
   select has_function_privilege('authenticated', 'public.can_read_inventory()', 'EXECUTE'); -- true
   select has_function_privilege('anon',          'public.is_agent()',           'EXECUTE'); -- true (no se revoca nunca)
   select pg_get_constraintdef(oid) from pg_constraint where conname = 'agents_role_check'; -- incluye 'caja'
   ```
3. Con la base de pruebas (no producción): `supabase/tests/rol_caja.sql`,
   `agents_rol_sin_autoascenso.sql`, `precio_estandar_mrw.sql`,
   `permisos_funciones.sql` y `config_solo_supervisor.sql` pasan.
4. Un asesor real sigue entrando a la bandeja, ve conversaciones y puede
   guardar el peso de un producto (nada cambió para él).

### La caja no recibe la tarifa de envío ni ve el precio estándar (14/10/2026)

Migración `20261014030000_caja_sin_precio_estandar.sql` (commit aparte, con
`[migración]` en el título). `20261013010000` había dejado que la caja viera el
precio estándar (precio + tarifa MRW); el operador pidió que vea SOLO el precio
promoción. `tarifa_mrw_usd(numeric)` vuelve a chequear `is_agent()` (que
excluye a la caja) en vez de `can_read_inventory()`: es `security definer` y
lee `shipping_rates` sin RLS, por eso la fuga estaba ahí. La caja recibe
`null`, no un error (el Inventario pide `tarifa_envio_usd` siempre y un fallo lo
tumbaría entero); el campo calculado `tarifa_envio_usd` no se tocó, hereda el
cambio. `can_read_inventory()` queda solo para las nueve políticas
`<tabla>_select_inventario`. Se aplica igual que las demás, dentro de UNA
transacción (sin `-1`, la guarda aborta con un mensaje explícito):

```bash
PGOPTIONS="-c lock_timeout=5s" psql -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261014030000_caja_sin_precio_estandar.sql
```

Verificar: salida `autoverificación correcta (la caja ya no recibe la tarifa de
envío)`; `select prosrc from pg_proc where proname = 'tarifa_mrw_usd'` contiene
`is_agent()` y no `can_read_inventory`; `supabase/tests/rol_caja.sql`,
`precio_estandar_mrw.sql` y `permisos_funciones.sql` pasan.

### Crear usuarios de caja

NO se crean desde el panel de Auth ni con un registro normal: así nacerían
como asesores con acceso a todo. Se usa el script, que fija el rol y lo
confirma leyendo de vuelta (si algo no calza, borra la cuenta y sale con
código 1):

```bash
node --env-file=.env.local scripts/crear-usuario-caja.ts   --email caja1@sbk.com --password "una-clave-larga" --nombre "Caja 1"
```

- Variables: `NEXT_PUBLIC_SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (las del
  contenedor de la app; en el VPS, con `docker exec` o exportándolas antes).
- No hay `tsx` en el proyecto: Node 22.18+ corre el `.ts` directo (en uno
  anterior, `node --experimental-strip-types ...`). Un aviso
  `MODULE_TYPELESS_PACKAGE_JSON` es inofensivo.
- Contraseña de 8 caracteres o más. Si el correo ya existe el script falla sin
  tocarlo.
- Resultado esperado: `Usuario de caja creado: ... role=caja, is_active=false`.
  Comprobarlo: `select email, a.role, a.is_active from agents a join auth.users
  u on u.id = a.id where u.email = 'caja1@sbk.com';`
- Por qué el script fija el rol aparte: GoTrue inserta el usuario con el
  `app_metadata` de fábrica y escribe el que se le pasó DESPUÉS; el trigger
  `handle_new_agent()` corre en el INSERT y por createUser nace `agent`
  (medido el 13/10/2026). Una cuenta de caja creada por otro camino hay que
  corregirla a mano, en la base Y en el JWT (como `postgres`): `update agents set
  role = 'caja', is_active = false where id = '<uuid>';` y `update auth.users set
  raw_app_meta_data = raw_app_meta_data || '{"role":"caja"}' where id = '<uuid>';`.
  El segundo hace falta porque el middleware decide la navegación con
  `app_metadata.role` del token, sin consultar la base: sin él, la cuenta no
  ve datos (RLS) pero sí las pantallas vacías. Vale desde su próximo login.

### Convertir o quitar una cuenta

- Pasar un asesor a caja o al revés: `update agents set role = ... where id =
  ...;` como `postgres`/`service_role`, y el mismo cambio en
  `auth.users.raw_app_meta_data` (`|| '{"role":"caja"}'`, o `- 'role'` para
  devolverla a asesor) y cerrarle la sesión: el token viejo conserva el rol
  anterior hasta que se renueva.
- Quitar una cuenta de caja: borrar el usuario en Auth (la fila de `agents` cae
  en cascada).

### Lo que filtra la app, no la base

`agent_metrics()` y `agent_day_summary()` listan `public.agents` entero, y
supervisores/admins leen todas las filas de `agents`. La app descarta
`role = 'caja'` en el reparto de escaladas (`claimNextAvailableAgent`), en
los asesores asignables (`fetchAgents`) y en el roster de Control IA; la
pestaña Equipo sí la muestra (para renombrarla o cambiarle la clave).

### Presupuestos guardados y mensajes rápidos más usados (21/10/2026)

Ronda del cliente: presupuestos guardados (`presupuestos` y `presupuesto_items`),
registro de usos de mensajes rápidos con el ranking «Más usados», el carrito de
/inventario que cobra el estándar con un interruptor, el texto copiado sin
«incluye envío», casillas de qué copiar, calculadora fija en /inventario, peso
editable desde el chat, y buscador, filtro de fotos y confirmación de borrado en
los mensajes rápidos.

**Orden:** aplicar las dos migraciones ANTES del código, en este orden y cada una
con `-1` (una transacción por archivo; sin `-1` la guarda de `lock_timeout` aborta
con un mensaje explícito):

```bash
PGOPTIONS="-c lock_timeout=5s" psql -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261021010000_presupuestos.sql
PGOPTIONS="-c lock_timeout=5s" psql -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261021020000_mensajes_rapidos_usos.sql
```

Sin ellas, el panel de presupuestos y la franja «Más usados» dan 400. El registro
de usos falla en silencio y no frena ningún envío.

**Verificación SQL tras aplicar:**

- `select has_function_privilege('anon', 'public.quick_replies_mas_usados(timestamptz,integer,integer)', 'execute');` → `false`
- `select relrowsecurity from pg_class where relname in ('presupuestos','presupuesto_items','quick_reply_uses');` → los tres `true`.

**Verificación en la app tras el deploy:**

- En /inventario, armar un carrito, encender «Cobrar precio estándar», guardar un presupuesto y verlo en «Presupuestos guardados».
- Copiar el texto del carrito y confirmar que no dice «incluye envío».
- En el chat, cargar un peso desde la búsqueda de Inventario.
- En mensajes rápidos, enviar uno y comprobar que al día siguiente aparece en «Más usados».

**Rol caja:** puede ver y guardar presupuestos (siempre en promoción) y usa la
calculadora. No registra usos de mensajes rápidos, porque no tiene chat.

---

### Fotos de los repuestos (30/10/2026)

Plan «Cada repuesto con su foto» (`docs/planes/2026-10-30-fotos-de-repuestos.md`).
La entrega sale de `bd4d98e`, que ya necesita `20261030010000` (precio divisa)
aplicada. Suma una sola migración, `20261031010000_fotos_de_productos.sql`, y
ninguna variable de entorno.

**Cómo aplicar la migración:** antes del código, igual que las demás, en una
sola transacción:

```bash
PGOPTIONS="-c lock_timeout=5s" psql -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261031010000_fotos_de_productos.sql
```

Sin `-1` la guarda de la migración aborta con un mensaje explícito. Crea la tabla
`product_photos`, el bucket `product-photos` y su política de subida, y termina
con su propia autoverificación y `notify pgrst`.

**Verificación SQL tras aplicar:**

- `select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'product-photos';` → `true | 5242880 | {image/jpeg,image/png}`
- `select relrowsecurity from pg_class where relname = 'product_photos';` → `true`
- `select has_table_privilege('anon', 'public.product_photos', 'select');` → `false`

**Verificación con curl desde el VPS:** después de subir una foto de prueba desde
la app (con una cuenta de supervisor), el Storage tiene que servir la URL pública
sin sesión, con 200:

```bash
curl -s -o /dev/null -w '%{http_code}\n' "https://<dominio supabase>/storage/v1/object/public/product-photos/<ruta>"
```

`<ruta>` es el `storage_path` de la fila: `select storage_path from product_photos order by created_at desc limit 1;`.

**Riesgo antes de anunciar la función:** hacer un envío real de una foto a un
número del equipo (desde el buscador del chat, «Enviar foto») y mirar el access
log de Traefik buscando el user agent `facebookexternalua`. El 21/9 una descarga
de Meta murió en Traefik antes de llegar a Envoy (ver §12). No anunciar la función
a los asesores hasta verlo.

**Rollback:** el código viejo ignora la tabla y el bucket, así que no hace falta
revertir la migración. Revertir solo el código (a `bd4d98e`) deja la tabla vacía e
inerte. Lo que NO se puede hacer es desplegar el código nuevo sin la migración:
`PRODUCT_SELECT` pide `product_photos` y PostgREST responde 400.

---

## 20. Paneles de ventas, analíticas y asesores (15/11/2026)

Tres pantallas nuevas (`/panel`, `/panel/analiticas`, `/panel/asesores`), solo para
supervisor y admin, y una FOTO de cada envío a SAINT (`ventas_saint`) que empieza a
juntarse desde que se aplica M1, aunque el código se despliegue después. Cuatro
migraciones y un script revisado. Reporte por commit:
`docs/entregas/2026-11-15-paneles.md`.

**El orden importa, y las migraciones van ANTES y por separado del código.** El
código no puede desplegarse hasta que el build de producción esté sano (roto desde
el 8/11 por `next/font/google`, tarea aparte). Ninguna de las cuatro depende de
`20261028010000` (que sigue esperando a LiminalReplicant).

### 1. Los índices de `messages`, a mano y con `concurrently`

`messages` es la tabla más grande y recibe escrituras todo el día: un `create index`
común la bloquearía mientras dura. Fuera de una transacción (sin `-1`) y de a uno:

```bash
psql "<url>" -v ON_ERROR_STOP=1 -c "create index concurrently if not exists messages_salientes_fecha_idx on public.messages (created_at) include (sender_agent_id, conversation_id) where sender_type in ('agent', 'ai') and not is_internal_note;"
psql "<url>" -v ON_ERROR_STOP=1 -c "create index concurrently if not exists messages_entrantes_fecha_idx on public.messages (created_at) include (conversation_id) where sender_type = 'customer';"
```

Verificar `select c.relname, i.indisvalid from pg_index i join pg_class c on c.oid = i.indexrelid where c.relname like 'messages_%_fecha_idx';`
→ dos filas con `true`. Un `concurrently` que falló deja el índice INVÁLIDO con el
mismo nombre: `drop index concurrently <nombre>;` y repetir. M3 aborta si encuentra
uno inválido.

### 2. M1 → M4, en orden, fuera de hora pico

```bash
for m in 20261113010000_ventas_saint 20261113020000_metas_venta \
         20261113030000_indices_mensajes_paneles 20261113040000_paneles_lectura; do
  PGOPTIONS="-c lock_timeout=5s" psql "<url>" -1 -v ON_ERROR_STOP=1 \
    -f "supabase/migrations/$m.sql" || break
done
```

Registrar cada una en `supabase_migrations.schema_migrations` como en §7. M1 crea un
trigger sobre `liminal.saint_borradores` (toma un lock corto de esa tabla: si el
replicador está escribiendo, el `lock_timeout` la aborta y se reintenta). M3 queda sin
efecto (los índices ya existen) y solo corre su autoverificación.

**Verificar contra la base real:**

- `select tgname from pg_trigger where tgrelid = 'liminal.saint_borradores'::regclass and not tgisinternal;` → incluye `ventas_saint_foto_after_insert`.
- `select has_table_privilege('authenticated', 'public.ventas_saint', 'select'), has_table_privilege('authenticated', 'public.ventas_saint_estado', 'select');` → `false | false` (se leen solo por RPC; la vista decide qué envío es un duplicado, contra el estado actual de cada borrador).
- `select canal, vigente_desde, monto_usd from metas_venta;` → online 2600 y tienda 1800 desde el 1/11/2026 (editables desde el Dashboard).
- `select has_function_privilege('anon', 'public.panel_ventas(timestamptz, timestamptz)', 'execute');` → `false`.
- Como `authenticated` con el `sub` de un asesor (dentro de una transacción con `rollback`), `select public.panel_cola();` → error 42501. Con el `sub` de un supervisor, devuelve el jsonb.
- Después del primer envío a SAINT real: `select canal, monto_usd, foto_error from ventas_saint order by created_at desc limit 1;` → canal y monto, `foto_error` nulo.

### 3. El backfill de los envíos anteriores (script revisado)

`scripts/sql/2026-11-ventas-saint-backfill.sql`: crea la foto `estimado` de cada
borrador que no la tiene. Completar sus dos huecos con datos de producción —
`<<INSTANTE_RECARGO>>` (el deploy del hotfix del 16 %, ~6/11/2026, con zona) y
`<<CUENTAS_MOSTRADOR>>` (los `agents.id` de las cuentas que atienden el mostrador; el
relevamiento del 13/11 nombró a «Asesor 4»)— con `-v` en la línea de comandos. Primero
la prueba, que no escribe (es el valor por defecto); mirar el resumen; recién entonces
`-v dry_run=false`. Sin `-1` (el archivo abre y cierra su propia transacción). Es
idempotente.

### 4. Avisar a LiminalReplicant

El trigger nuevo no cambia columnas ni la firma de `enviar_borrador_saint`, y nunca
aborta un INSERT del agente (si la foto falla, deja una fila con `foto_error`). Igual
hay que avisarle: hay un trigger AFTER INSERT donde antes no había ninguno.

### 5. El código (cuando el build esté sano)

Toca la UI: rebuild completo (~5 min) y el corte de ~22 s de siempre. Sin variables de
entorno nuevas. Desplegado sin las migraciones no se cae: cada bloque pinta «No
disponible» (la RPC o la tabla no existen) y el resto del CRM sigue igual.

**Verificar después del deploy:**

- Un supervisor que inicia sesión cae en el Dashboard de ventas (`/panel`), ve en el rail
  Dashboard, Analíticas y Asesores primero y el Recorrido al final (en `/recorrido`), y las
  tres pantallas con datos. Un asesor entra al Recorrido, no ve los paneles y, si escribe
  `/panel` a mano, vuelve al Recorrido.
- Rendimiento con volumen real, como `authenticated` (CLAUDE.md, trampa del 21/9):
  `explain (analyze, buffers) select public.panel_asesores(now() - interval '30 days', now());`
  por debajo de 1,5 s. Medido en local con 300 mil mensajes: 0,7–0,9 s.
- `reasignadas_desde` recorre `conversation_handoffs` (575 mil filas) por razón y
  fecha sin índice propio: si `panel_asesores` pasa de 1,5 s, crear con `concurrently`
  `(created_at) where reason = 'reasignada_por_demora'`.

**Rollback:** el código viejo no conoce estas tablas ni funciones. Si el trigger
causara problemas: `drop trigger if exists ventas_saint_foto_after_insert on
liminal.saint_borradores;` (los envíos siguen funcionando; se pierde la foto de los
que entren mientras esté quitado).

---

## 21. La tasa BCV no vuelve a quedarse sin leer (21/11/2026)

El 19/11/2026 el BCV renovó el certificado de `bcv.org.ve` (lo firma ahora Sectigo
OV R36, que el contenedor no traía) y desde esa hora cada lectura falló con
`unable to verify the first certificate`. Nadie lo vio en dos días: el único aviso era
un `console.error` por minuto. Las tasas del 20/11 (918,7662) y del 24/11 (919,8227) se
cargaron a mano. Esta entrega arregla la cadena y deja el fallo visible. Reporte para el
Claude del VPS: `docs/entregas/2026-11-21-bcv-cadena-tls.md`.

**El código va ANTES que la migración.** Sin la tabla `bcv_fetch_status` todo sigue igual,
con un contador en memoria. La migración puede aplicarse después del deploy, en cualquier
momento antes de mirar el chip de la bandeja.

### Migración

```bash
psql -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261121010000_bcv_fetch_status.sql
```

Crea la tabla de una fila `bcv_fetch_status`, la RPC `bcv_registrar_intento` (solo
service_role) y el backfill de `last_success_at` con el último `fetched_at` de
`source = 'bcv.org.ve'`. Las filas manuales NO cuentan. Si el procedimiento del VPS
registra las migraciones en `schema_migrations`, hacerlo igual que con las anteriores.

### Verificación, en este orden

1. **Sin el error de cadena en los logs** (en el contenedor de la app, desde el deploy):

   ```bash
   docker logs <contenedor-app> --since 30m 2>&1 | grep -cE "unable to verify the first certificate|bcv_lectura_fallida|bcv_aia_fallo"
   ```

   Debe dar `0`.

2. **La tasa se relee.** En la base, la fila más reciente de BCV:

   ```sql
   select rate_date, usd_to_ves, fetched_at
   from exchange_rates
   where source = 'bcv.org.ve'
   order by fetched_at desc
   limit 3;
   ```

   `fetched_at` tiene que moverse en el siguiente horario de lectura (00, 06, 12 o 18 hora de
   Venezuela). Una tasa nueva de `rate_date` aparece cuando el BCV la publica.

3. **El simulacro de la cadena por AIA.** Arma la cadena con las raíces del sistema y SOLO
   el intermedio DV R36 (sin el OV), busca por AIA y NO escribe en la base:

   ```bash
   curl -s -X POST "https://<tu-dominio>/api/cron/bcv-refresh?simulacro=aia" \
     -H "Authorization: Bearer $CRON_SECRET"
   ```

   Respuesta esperada: HTTP 200 con `"simulacro":"aia"`, `"ok":true` y
   `"armadoPorAia":true`. Medido en local el 21/11/2026 contra el BCV real, el intermedio
   que encontró por AIA tiene sha256
   `65:42:D1:76:BE:D5:0F:19:3C:0C:E2:97:AE:44:EC:D8:A0:A8:6B:EC:2E:DE:68:27:69:34:40:59:B4:E7:85:30`.
   Un 502 significa que el AIA no alcanzó: revisar `bcv_intermedio_descargado` y los hosts
   permitidos (`.sectigo.com`, `.usertrust.com`, `.comodoca.com`).

4. **El estado de la lectura.** Tras la primera lectura buena:

   ```sql
   select last_attempt_at, last_success_at, last_failure_at, consecutive_failures
   from bcv_fetch_status;
   ```

   `consecutive_failures = 0` y `last_success_at` reciente.

5. **Los logs de la lectura.** `bcv_lectura_recuperada` aparece una vez tras el primer éxito
   después de los fallos. Si `bcv_sin_actualizar` aparece, quiere decir que hubo 240 fallos
   seguidos (~4 h de cron) y el chip de la bandeja ya debería estar rojo.

### Lo que esta entrega NO hace

- **El aviso a Seba (la IA) sobre la tasa vieja queda fuera**, por decisión del operador.
  Como nota técnica pendiente: la cotización la arma el código (`quote-message.ts`) y
  reemplaza el texto del modelo, así que haría falta una línea fija ahí. Con una tasa
  vieja lo que se desfasa es el "$ BCV" (Bs ÷ tasa), no el Bs de SAINT.
- **No hay variables de entorno nuevas.** El simulacro usa el mismo `CRON_SECRET` de siempre.

---

## Comprobación final

Con todo configurado, esta lista debe pasar entera:

- [ ] Una restauración de prueba devuelve los datos completos
- [ ] `npm run build` sin errores ni warnings
- [ ] `select count(*) from supabase_migrations.schema_migrations` devuelve 94 en LOCAL tras `20260930060000` (Entrega A2 de "Seba no cotiza lo que no es", 30/9/2026: búsqueda por palabra, corrector con límites, sinónimos, lección "no corregir" y resumen de búsquedas; ver §17) — 88 en LOCAL tras `20260929020000` (Entrega B de la misma corrida: carrito por conversación y demora del asesor; ver §16) — 86 tras `20260928050000` (Entrega A de "Seba encuentra, no insiste, y el mostrador no deja a nadie esperando", 28-29/9/2026; ver §15) — 81 tras `20260926010000` ("La búsqueda encuentra lo que el cliente pide", 25-26/9/2026; ver §14) — 80 tras `20260925010000` ("El inventario llega de Saint y no se toca a mano", 25/9/2026; ver §13), 79 tras `20260921040000` ("Nada se pierde en un corte ni en un deploy", 22/9/2026; ver §12), 78 tras `20260921020000`/`20260921030000` ("La escalada se hace una vez y la búsqueda responde"), 76 el 21/9/2026 tras `20260921010000` ("El catálogo configurado sale siempre"), 75 el 19/9/2026 tras `20260918010000`/`20260918020000`, 73 el 18/9/2026 tras `20260916010000`/`20260917010000`/`20260917020000`, 70 el 15/9/2026 y 61 cuando se escribió esta guía. **El número en PRODUCCIÓN depende de cuántas de estas corridas ya se aplicaron allá — preguntar en qué commit está producción antes de asumir un valor (ver §11/§12/§13/§14/§15/§16/§17).**
- [ ] El bucket `whatsapp-media` es privado (`public = false`)
- [ ] Una URL directa al bucket responde 400
- [ ] `/api/media/...` sin sesión responde 401
- [ ] Un mensaje real llega del número de WhatsApp a la bandeja
- [ ] Una foto enviada desde el CRM llega al teléfono del cliente
- [ ] Una foto que manda el cliente se ve en la bandeja
- [ ] Con la IA encendida, un mensaje de prueba obtiene respuesta
- [ ] El tope de gasto está configurado y el panel muestra el consumo
- [ ] `/agent-control` sigue mostrando las métricas por asesor (es lo que se
      rompe si alguien revoca `authenticated` de `agent_metrics` por error,
      creyendo que hay que cerrarla igual que las del lock de turno)

## 22. Lectura de fotos y audios (16/11/2026)

- Migración `20261116010000_lecturas_de_media.sql`: se aplica ANTES del código, con `psql -1 -v ON_ERROR_STOP=1`. Crea `message_readings`, la publica en Realtime, redefine `agent_spend_today()` para sumar el costo de las lecturas y carga la tarifa de `openai/gpt-5.4`. **El código NO puede llegar antes que la migración:** la consulta de mensajes del chat (`MESSAGE_SELECT`) y el historial del turno (`loadHistory`) embeben `message_readings`, y sin la tabla PostgREST responde 400: el chat no carga los mensajes y Seba se queda sin historial. (El webhook sí lo tolera: deja `lectura_no_registrada` en el log y no llama al proveedor.) Volver atrás el código con la migración ya aplicada no rompe nada.
- La lectura corre con la IA apagada: le sirve al asesor en el chat. La cortan el tope de gasto diario y `AI_MEDIA_READING=off`.
- Las lecturas pasan por el mismo freno de ritmo que los turnos de Seba (`AI_MAX_CONCURRENT_REQUESTS`, `AI_MAX_REQUESTS_PER_MINUTE`): una por audio o imagen. Si con la IA encendida aparece `ia_ritmo_al_tope` después de esta entrega, se suben las cinco variables de ritmo juntas, como siempre.
- Las imágenes y los audios de los clientes viajan a OpenRouter. El código no pide `provider.data_collection = "deny"` (el SDK no lo permite sin un `fetch` propio): se configura en la privacidad de la cuenta de OpenRouter.
- Qué medir después del deploy: que cada audio o imagen nuevo tenga su fila; el p50 de `duration_ms`; el costo por día (`select sum(cost_usd) from message_readings where created_at >= current_date`); el porcentaje de `alucinacion` y de `fallo` por `error`; y una lectura manual de 30 transcripciones y 30 descripciones.
- Eventos de log: `lectura_media` (por lectura, sin contenido), `lectura_no_registrada`, `lectura_no_guardada`, `lectura_sin_tarifa`, `lectura_tope_no_consultable`, `turno_espero_lecturas`, `espera_lecturas_fallo`.

## 23. Datos del negocio para Seba v2 (16/11/2026)

- Dos migraciones, en este orden y DESPUÉS de `20261116010000`: `20261116020000_formas_de_pago.sql` (tabla `payment_methods`) y `20261116030000_seba_v2_configuracion.sql` (columnas nuevas en `agent_settings`, `agents.areas`, y `conversations.escalation_area` / `seba_pedido`). Cada una con `psql -1 -v ON_ERROR_STOP=1`: sin `-1` abortan solas por la guarda de `lock_timeout`. Son idempotentes y terminan con `notify pgrst`. La segunda toma un candado breve sobre `agents` y `conversations`; si corta por `lock_timeout` (5 s) se reintenta, no deja nada a medias.
- **El código NO puede llegar antes que `20261116030000`:** desde esta entrega la lista de la bandeja pide `conversations.escalation_area`, y sin la columna PostgREST responde 400 a TODA la bandeja. Control IA sí lo tolera: sin las columnas, la pestaña «Seba v2» dice «No disponible» y no pinta casillas de área. Volver atrás el código con las migraciones aplicadas no rompe nada.
- **Las formas de pago reales las carga el VPS, no el repositorio** (es público). La migración no inserta filas y `supabase/seed.sql` (que no va a producción) trae tres inventadas. Se cargan desde Control IA → «Seba v2» → «Formas de pago» con un usuario supervisor, o por SQL: `insert into public.payment_methods (key, label, currency, instructions, seba_entrega, sort_order) values (...)`. Claves sugeridas: `pago_movil`, `transferencia`, `binance` (esta con `seba_entrega = false`: Seba la ofrece y pasa a ventas). La clave `cashea` está prohibida por CHECK y una clave no se puede cambiar después: la usará la herramienta de pago de Seba v2.
- `agent_settings.seba_v2_modo` nace `apagado` y **hasta la entrega 3 nadie lo lee** (SUPERADO el 17/11/2026: desde la entrega 3 lo lee el webhook y el turno, ver la sección 24): Seba v2 llegó en la entrega siguiente. Cambiarlo desde el panel solo guarda el valor. Encender la sombra será una decisión del operador que ejecuta el VPS, con esa entrega desplegada.
- Los textos de bienvenida y de Cashea nacen con los aprobados el 16/11 (`docs/seba-v2/system-prompt-seba-v2.md`, sección 3) y se editan desde el mismo panel. `agents.areas` nace con las cuatro áreas para todos; se cambian en Control IA → «Agentes», y solo un supervisor o admin puede (un trigger se lo impide al propio asesor).
- Qué comprobar después de aplicar: `select seba_v2_modo, shadow_daily_cap_usd, cardinality(welcome_followups) from agent_settings;` da `apagado | 5.00 | 4`; `select count(*) from agents where areas is null;` da 0; `select count(*) from payment_methods;` da 0 hasta cargarlas; y la bandeja abre con el código nuevo. La píldora «Área» queda vacía hasta que Seba v2 escriba `escalation_area`.
- Sin variables de entorno nuevas.

## 24. Seba v2: del arnés a la sombra, al copiloto y al encendido (17/11/2026)

Seba v2 es un agente nuevo que convive con el de siempre (v1). Se elige con `agent_settings.seba_v2_modo`: `apagado` (de fábrica), `sombra`, `copiloto`, `fuera_de_horario` o `siempre`. Hay que subirlo escalón por escalón, y cada escalón se mide antes de pasar al siguiente. Sin variables de entorno nuevas en producción: v2 usa el mismo modelo y las mismas llaves que v1.

### 24.1 Qué cambia y qué NO con el modo `apagado`

Con `apagado` **nada cambia**: v1 atiende igual que ayer, el webhook encola igual, no se escribe ni una fila en las tablas nuevas y la pestaña «Sombra» de Control IA sale vacía. Desplegar el código con el modo `apagado` es seguro. Lo único que ya cambia, con cualquier modo, es lo que se ve: la pestaña «Sombra» en Control IA (solo para supervisor y admin) y el rótulo «Seba» en los renglones del carrito que Seba v2 ponga (ninguno, mientras no atienda).

### 24.2 Orden: migraciones ANTES del código, y el verificador

1. Las migraciones de las entregas 1 y 2 (sección 22 y 23) si todavía faltan: `20261116010000`, `20261116020000`, `20261116030000`, en ese orden. Después, la de esta entrega: `20261117010000_seba_v2_sombra.sql`.
2. Cada una con `-1`: la cabecera trae una guarda que ABORTA sin transacción (`set local lock_timeout` fuera de una transacción es un no-op).

```bash
docker exec -i supabase-db env PGOPTIONS="-c lock_timeout=5s" psql -U postgres -d postgres \
  -1 -v ON_ERROR_STOP=1 \
  < supabase/migrations/20261117010000_seba_v2_sombra.sql
PGOPTIONS="-c lock_timeout=5s" psql "<url>" -1 -v ON_ERROR_STOP=1 \
  < supabase/migrations/20261117020000_sombra_consumo_y_preparacion.sql
```

Es idempotente: aplicarla dos veces no falla. Termina con `notify pgrst`. Crea `agent_shadow_drafts` y `shadow_reviews`, las funciones `shadow_spend_today()` y `shadow_can_run()`, las columnas `agent_turns.agent_version`/`escalation_motivo`/`escalation_area` y `agent_turn_calls.model`, y deja que el carrito acepte el origen `seba`.

3. Verificar que la base quedó lista para el código de esta entrega (de SOLO LECTURA; termina con un error que lista lo que falte, o con la línea de éxito):

```bash
docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f - < scripts/sql/2026-11-17-verificar-seba-v2-sombra.sql
```

Si falta algo de las entregas 1 o 2, el verificador lo dice y remite a `scripts/sql/2026-11-16-verificar-seba-v2.sql`. **El código NO puede llegar antes que esta migración:** el panel «Sombra» y la sugerencia de copiloto leen `agent_shadow_drafts` (sin la tabla, PostgREST responde 400), y el turno de v2 lee y escribe las columnas nuevas. Con el modo `apagado` nada de eso corre, pero el panel sí consulta al abrir la pestaña. Volver atrás el código con la migración aplicada no rompe nada.

### 24.3 Antes de encender nada: los datos del negocio

Seba v2 entrega datos de pago y textos de bienvenida y de Cashea que el repositorio (público) no trae. Antes de pasar a `sombra`, con un supervisor: cargar las formas de pago reales y revisar la bienvenida y los textos de Cashea en Control IA → «Seba v2», como dice la sección 23. Sin formas de pago activas, el turno de v2 no puede armar un pago de contado y pasa el caso a ventas.

### 24.4 Paso «arnés»: probar el turno real contra producción, sin escribir

El arnés de turnos corre el turno real de Seba v2 sobre casos armados a mano, con efectos de memoria y `persistencia: "ninguna"`: lee de la base (conversaciones, formas de pago, catálogo) pero **no escribe nada**, ni en la base, ni en Redis, ni en WhatsApp. Está fuera de `npm test` y del CI, a propósito, porque llama al modelo de verdad y cuesta unos centavos por caso.

- **Los casos** viven en `privado/seba-v2/*.jsonl`, una conversación por línea, con lo que se espera del turno y su `fuente` (`ejemplar`, `regresion`, `saint` o `borde`). Esa carpeta está fuera de git (el repositorio es público): los casos reales los arma el VPS a partir de conversaciones reales. Solo `privado/seba-v2/ejemplo.sintetico.jsonl`, con datos inventados, está versionado y sirve de molde.
- **Variables:** `ARNES_SUPABASE_URL` y `ARNES_SUPABASE_KEY` (la `service_role` de la base que el arnés LEE: catálogo, formas de pago, configuración y asesores; no escribe) y la llave del modelo según el proveedor que la app usa, `OPENAI_API_KEY` o `GOOGLE_GENERATIVE_AI_API_KEY` (con `AI_AGENT_PROVIDER`, `AI_AGENT_MODEL` y `OPENAI_BASE_URL` como en producción). **Sin la llave del modelo el arnés no corre**: avisa qué falta y se salta. Un arnés saltado no es un arnés verde.
- **Cómo:**

```bash
ARNES_SUPABASE_URL=https://<api-de-produccion> ARNES_SUPABASE_KEY=<service_role> OPENAI_API_KEY=<la de la app> npm run test:arnes-turnos
```

- **Qué exige:** cada caso pasa por diez chequeos (producto válido y de la misma categoría, ninguna cifra sin fuente en el turno, pasa a la persona y al área que debía y no pasa cuando no debía, datos de pago correctos, ninguna frase prohibida, máximo tres mensajes, ninguna guarda de salida disparada, comprobante con pase). De ahí salen las **puertas «arnés → sombra»**: en los casos `saint`, producto válido en al menos el 95 % y cero fallos de «misma categoría»; cero fallos de «cifra sin fuente» en toda la corrida; y cero fallos de «comprobante con pase». La corrida deja un **reporte en Markdown** (`privado/seba-v2/reporte-<fecha>.md`, ignorado por git; la corrida imprime su ruta) con la tasa por chequeo y por fuente, la puerta (ABIERTA o CERRADA), el costo estimado y la duración, y cuenta los intentos de escritura, que tienen que ser cero: el cliente de Supabase del arnés es un envoltorio que LANZA ante cualquier escritura (segunda barrera, además de los efectos de memoria). **No pasar a `sombra` con la puerta cerrada**, ni con casos rojos que no se entienden: una guarda que reescribe o un respaldo que sale seguido es una señal aunque el caso técnicamente pase.
- No lo corras contra una base de pruebas con datos inventados y creas que midió producción: el catálogo, las formas de pago y los asesores que lee son los de la base que le indiques.

### 24.5 Paso «sombra»

La sombra hace que Seba v2 redacte el turno completo **sin enviarlo** y lo guarde como borrador en `agent_shadow_drafts`, mientras v1 sigue atendiendo igual. Solo lo ve el supervisor (pestaña «Sombra»).

1. En Control IA → «Seba v2», fijar los dos límites: **tope diario de la sombra** (`shadow_daily_cap_usd`, de fábrica 5,00 USD) y **muestreo** (`shadow_sample_pct`, de fábrica 100): el porcentaje de conversaciones sobre las que corre. El muestreo es estable por conversación y por día (no es azar de cada mensaje). Para empezar prudente: tope bajo y muestreo del 20 al 30 %.
2. Pasar el modo a `sombra`. Desde el panel, o con una línea:

```sql
update public.agent_settings set seba_v2_modo = 'sombra' where id;
```

3. **Qué mirar** (los eventos salen en el log de la app con `lib/log.ts`):
   - `webhook_encola_para_sombra`: el webhook encoló turnos con la IA global apagada porque la sombra puede correr.
   - `sombra_turno` (con `accion` y `duracionMs`): un turno de sombra terminó y dejó su borrador.
   - `sombra_fallo`: la sombra falló (el turno de v1 no se entera; nunca lanza hacia v1). Si son muchos, hay un problema del proveedor o de la base.
   - `sombra_ya_en_curso`: un disparo simultáneo del mismo turno encontró el candado de Redis `sombra:<id>` y no corrió. El candado se libera cuando el turno termina (y vence solo a los 90 s si algo lo deja colgado).
   - `seba2_herramienta` (con `herramienta` y `respuesta`): qué le contestó cada herramienta al modelo. Es lo primero que hay que mirar cuando un pago no se arma o una búsqueda termina en un pase.
   - `seba2_texto_cortado`: el modelo llegó al tope de tokens y su texto se descartó (salió el respaldo). Si aparece seguido, hay que subir el tope o revisar el razonamiento del modelo.
   - `sombra_tiempo_agotado`: el turno de v1 dejó de esperar a la sombra (tope de 60 s) y salió sin ella.
   - La pestaña «Sombra» de Control IA: la lista de borradores, y el gasto del día contra el tope en su cabecera.
4. **Consulta de control** (conteo de borradores por día, y el gasto de la sombra de hoy):

```sql
select (created_at at time zone 'America/Caracas')::date as dia,
       modo, count(*) as borradores,
       count(*) filter (where escalaria) as habrian_pasado_a_asesor
  from public.agent_shadow_drafts
 where created_at > now() - interval '7 days'
 group by 1, 2 order by 1 desc, 2;

select public.shadow_spend_today();
```

   `shadow_spend_today()` suma los tokens de los borradores de hoy (hora de Caracas) con la tarifa de `model_pricing` de su modelo; un modelo sin fila de tarifa no suma. Cuando llega al tope, `shadow_can_run()` da falso y el webhook y el turno dejan de correr la sombra hasta mañana.
5. **Avisos**:
   - **Con la IA global apagada** (el estado de producción), antes el webhook cortaba antes de encolar; ahora, con la sombra encendida, **cada mensaje entrante encola un turno**. El traspaso `agente_no_puede_correr` lo sigue escribiendo el turno, igual que siempre: no se duplica. Con el modo en `apagado` el webhook corta como antes.
   - **La sombra duplica las llamadas al proveedor** (varias por turno) solo en las conversaciones muestreadas. Vigilar `ia_ritmo_al_tope` y el gasto del proveedor; si aparece, bajar el muestreo antes que subir los topes de ritmo.
   - **El reconciliador no reencola turnos de sombra perdidos**: un borrador que no se escribió (un corte, un deploy) no se recupera; la sombra mide una muestra, no es una cola.
   - La sombra **no escribe en `agent_turns`**: su gasto, sus tokens y sus llamadas viven en `agent_shadow_drafts`. `agent_spend_today()` y el tope de la IA en vivo no cambian.
   - **Seba v2 respeta los interruptores por herramienta** de Control IA → «Herramientas». Con «Consulta de productos» apagada no busca, no cotiza ni prepara pagos: casi todo termina en un pase. Para que la sombra mida algo útil, ese interruptor tiene que estar encendido (con el modo en `sombra` no le llega nada al cliente).
   - **El tope de gasto depende de `model_pricing`**: si el modelo de `agent_shadow_drafts.model` no tiene su fila de tarifa, `shadow_spend_today()` da 0 y el tope no corta nunca. Comprobarlo con el primer borrador.
6. **Revisar** (supervisor): en la pestaña «Sombra», abrir cada borrador, ver lo que escribió el cliente, lo que Seba habría enviado y lo que contestó el asesor, y dejar la revisión (veredicto, tipo de error, corrección, destino). Ese es el material para decidir si se pasa al siguiente escalón.
7. **Decidir con números** (migración `20261117020000`): la misma pestaña muestra «Preparación para desplegar» y «Consumo». La preparación es un porcentaje por eje (búsqueda de repuestos, conversación, montos y pago) que sale SOLO de las revisiones del paso 6; un eje no muestra número hasta tener 30, 30 y 10 revisiones, el número general es el del eje más flojo y con 90 % en los tres la sombra está lista para el copiloto. **La sombra no aprende sola**: el porcentaje sube cuando las correcciones se convierten en lecciones (Control IA → «Lecciones») o en ajustes del guion, no por dejarla correr. El consumo trae el gasto por día, el costo por borrador y lo que costaría al 100 % de muestreo.

### 24.6 Paso «copiloto»

`copiloto` es `sombra` más una cosa: el asesor ve el borrador como **sugerencia sobre el composer** del chat, con Enviar, Editar y Descartar.

- Se ve solo si está pendiente, tiene menos de **10 minutos** y ningún asesor escribió después. Pasados los 10 minutos se marca `vencida` sola.
- Enviar reclama la sugerencia en la base ANTES de mandar: si otro asesor ya la usó, no se envía nada. Un borrador que pasaría el caso a un área se muestra sin botón de enviar (solo informa).
- **Cómo se mide**: cada borrador de copiloto guarda `sugerencia_estado` = `pendiente`, `enviada`, `editada`, `descartada` o `vencida`. Un buen copiloto tiene muchas enviadas y editadas poco; muchas descartadas o vencidas dicen que la sugerencia no sirve o que llega tarde.

```sql
select (created_at at time zone 'America/Caracas')::date as dia,
       count(*) as sugerencias,
       count(*) filter (where sugerencia_estado = 'enviada')    as enviadas,
       count(*) filter (where sugerencia_estado = 'editada')    as editadas,
       count(*) filter (where sugerencia_estado = 'descartada') as descartadas,
       count(*) filter (where sugerencia_estado = 'vencida')    as vencidas
  from public.agent_shadow_drafts
 where modo = 'copiloto' and created_at > now() - interval '7 days'
 group by 1 order by 1 desc;
```

- Un asesor lee solo los borradores de `copiloto` (nunca los de `sombra`) y solo puede resolver la sugerencia (permiso por columna): no puede reescribir los mensajes.
- Un cambio de modo desde Control IA se nota en el chat de un asesor al recargar la bandeja.

### 24.7 Pasos «fuera de horario» y «siempre»

Son los dos modos en que v2 **atiende de verdad** y le escribe al cliente:

- `fuera_de_horario`: v2 atiende solo con la tienda cerrada (según el horario de Control IA); con la tienda abierta atiende v1.
- `siempre`: v2 atiende todas las conversaciones.
- Los dos exigen la **IA global encendida** (`agent_can_run()`): con la IA apagada, en cualquier modo, nadie le escribe al cliente. Los topes y el interruptor de la IA global siguen mandando, y el gasto de v2 en vivo entra en `agent_turns` (con `agent_version = 'v2'`) como el de v1.
- El panel pide confirmación antes de guardar estos dos modos (son los que le escriben al cliente sin un asesor en medio).
- **El turno por demora del asesor** (sección 16, el que contesta cuando el asesor no responde en 10 minutos) **sigue siendo de v1** en todos los modos.
- Recomendación: pasar a `fuera_de_horario` primero (el riesgo es menor: de noche y los domingos), medir unos días con `agent_turns` (`agent_version`, `escalation_motivo`, `escalation_area`) y recién entonces `siempre`.

### 24.8 Vuelta atrás

Poner el modo en `apagado`, desde Control IA → «Seba v2» o con una línea:

```sql
update public.agent_settings set seba_v2_modo = 'apagado' where id;
```

Tiene efecto en el siguiente turno. No hace falta redeploy ni revertir migraciones: las tablas y columnas nuevas se quedan quietas. Los borradores ya guardados siguen visibles en la pestaña «Sombra». Si la sombra se está comiendo el proveedor y no se puede esperar al panel, bajar el muestreo a 0 (`update public.agent_settings set shadow_sample_pct = 0 where id;`) la frena sin tocar el modo.

### 24.9 Lo que NO se pudo verificar antes de producción

- **El modelo real con el guion de v2.** Los tests y las pruebas de mutación corren con el modelo simulado: demuestran que el código arma, guarda y filtra bien, no que el modelo siga el guion. En la máquina de desarrollo no hay llave del modelo.
- **Los casos privados del VPS.** Los casos reales (conversaciones de clientes) no viven en el repositorio y no se pudieron correr; solo el caso sintético de ejemplo.
- Tampoco se midió el costo real de la sombra por turno ni cuántas veces salen las guardas de salida reescribiendo.

Por eso el orden es **arnés → sombra → copiloto → encendido**, y cada escalón se mira antes de pasar al siguiente. Nada de saltarse la sombra porque el arnés salió verde.

## 25. Entrenamiento intensivo en sombra (48 h) (29-30/11/2026)

Plan «Seba v2 entrena 48 h en la sombra con las ventas reales del CRM». Es el manual del VPS para operar el paso «sombra» de §24.5 durante 48 h seguidas, con un tablero que dice si ya buscó sin errores. Reporte de entrega, por commit: `docs/entregas/2026-11-29-sombra-intensiva.md`.

**Qué es y qué no es.** En sombra Seba v2 redacta cada turno SIN enviarlo y guarda el borrador; v1 sigue atendiendo igual y al cliente no le llega nada de v2. La IA global (`ai_globally_enabled`) sigue APAGADA y se queda apagada: `shadow_can_run()` no la mira, solo mira el modo (sombra o copiloto) y el tope de gasto de la sombra. Seba no aprende sola: mejora cuando un error medido se convierte en una lección, un sinónimo, una protección de palabra o una regla de código. Lo que exige código vuelve al operador como una entrega nueva; el VPS no cambia código ni redespliega por su cuenta.

### 25.1 Qué trae esta entrega

- **Dos migraciones** (se aplican ANTES del código, con `psql -1 -v ON_ERROR_STOP=1`, como en §24.2):
  - `20261129010000_seba_v2_entrenamiento.sql`: `agent_settings.entrenamiento_inicio` y `entrenamiento_reinicios`, la tabla `seba_entrenamiento_corridas` (resumen sin texto de clientes de cada reproducción o autorrevisión; solo `service_role`) y la RPC `sombra_entrenamiento(p_desde)` (`security definer`, solo supervisor/admin, con sus dos revokes) que alimenta el tablero.
  - `20261130010000_ventas_saint_para_reproduccion.sql`: la RPC `ventas_saint_para_reproduccion(p_desde)` (`security definer`, grant SOLO a `service_role`). `orders` tiene 0 filas en producción desde siempre: las ventas reales son los borradores SAINT en estado `creado` (factura EN ESPERA en SAINT, no cobrada), y PostgREST no expone el esquema `liminal`.
- **Guardas nuevas en el turno de Seba v2**, también en los modos que le escriben al cliente: todo monto que escribe sale solo del precio del inventario devuelto en ESE turno (`precio_fuera_de_inventario`; la ráfaga del cliente, las lecciones y los montos de configuración ya no son fuente) y no puede afirmar existencia sin una búsqueda que la haya encontrado con stock (`existencia_sin_busqueda`). Si la ráfaga pide un producto, el primer paso del turno es `buscarRepuesto` (se registra `seba2_busqueda_forzada`).
- **Seba v2 no ofrece Cashea** (decisión del operador del 30/11/2026; interruptor de código `SEBA2_OFRECE_CASHEA = false` en `src/lib/seba2/cashea.ts`). Cobra solo con las formas de contado activas, y a quien pregunta por Cashea o quiere pagar con Cashea le pasa el caso a ventas. Sin ninguna forma de contado activa no ofrece `prepararPago`. Reconocer una orden o un comprobante de Cashea ya hecho sigue igual. La guarda `cashea_ofrecida` reescribe todo texto del modelo que nombre Cashea si el cliente no la nombró: en la corrida local saltó en 3 de cada 5 cotizaciones y la reescritura salió limpia en todas. (La causa de esos disparos era la instrucción que la búsqueda le devolvía al modelo, «cómo prefiere pagar, con Cashea o de contado»; se corrigió el mismo 30/11.) **El cálculo de Cashea (inicial, cuotas, porcentajes y el precio con Cashea) lo hace siempre un asesor** (decisión del operador del 30/11/2026): la guarda `cashea_calculada` frena cualquier monto en una oración que nombre Cashea, aunque el cliente haya preguntado por Cashea y aunque la cifra salga del inventario.
- **Revisor automático** (`src/lib/seba2/autorrevision.ts`): cada borrador guarda `contexto.catalogo` (lo que encontró la búsqueda) y `contexto.autorrevision` (`limpio`, `dudoso` o `falla`, con sus hallazgos). Fallas: `precio_fuera_de_inventario` (F1), `existencia_sin_busqueda` (F2), `contradice_inventario` (F3), `producto_sin_respaldo` (F4). Dudosos: `pidio_y_no_busco`, `consulta_sin_resultado`, `guarda_disparada` (no cuenta `cashea_ofrecida`, que ya resuelve el código) y `busqueda_relajada` (D5: la búsqueda relajó una palabra y ofreció «lo más parecido», como «filtro de aire» → «Filtro de aceite»). Versión del revisor: 2. Log por borrador: `sombra_autorrevision` (y `sombra_autorrevision_fallo` si el revisor lanza: el borrador se escribe igual).
- **Pestaña «Entrenamiento»** en Control IA (solo supervisor y admin): estado, reloj de 48 h, ventana limpia, «lo que falta», tarjetas, gráfico por hora, fallas por regla, últimas fallas con salto a «Sombra» y la última reproducción. Se refresca cada 60 s. En «Sombra», cada borrador lleva una insignia (Falla, Dudoso, Limpio) y hay un filtro «Para revisar».
- **Tres comandos del VPS, fuera de `npm test` y del CI** (los dos nuevos FALLAN, no se saltan, si les faltan sus variables): `npm run sombra:autorrevision`, `npm run sombra:casos` y el ya existente `npm run test:arnes-turnos`, que gana las fuentes `venta` y `sin_atender`.

**Qué NO existe:** no hay verificador de solo lectura en `scripts/sql/` para estas dos migraciones (las dos se autoverifican contra el catálogo al aplicarse); el CI corre los tests SQL de las dos (`seba_v2_entrenamiento.sql` y `ventas_saint_para_reproduccion.sql`).

### 25.2 Preparación (antes de arrancar)

Con el código desplegado y las dos migraciones aplicadas (25.3), comprobar con SELECT. Nada de esto cambia el modo todavía.

```sql
-- 1. Estado de la configuración.
select seba_v2_modo, ai_globally_enabled, shadow_daily_cap_usd, shadow_sample_pct,
       entrenamiento_inicio, entrenamiento_reinicios, demora_activa
  from public.agent_settings;
-- apagado | f | 5.00 (hay que subirlo, abajo) | 100 | (vacío) | {} | (lo que tenga)

-- 2. La consulta de productos tiene que estar encendida (sin ella casi todo termina en un pase).
select key, is_enabled from public.agent_tools where key = 'buscar_repuesto';
-- buscar_repuesto | t

-- 3. La etiqueta del modelo que guarda la sombra tiene que tener su tarifa.
select model, input_price_per_million, output_price_per_million
  from public.model_pricing
 where model = 'openai/openai/gpt-5.6-luna';
-- una fila

-- 4. Formas de pago activas (no mostrar `instructions`: trae datos de cuenta).
select key, label, currency, seba_entrega, is_active
  from public.payment_methods order by sort_order;

-- 5. Lecciones globales de nota (tope de 15 en el prompt).
select count(*) from public.ai_lessons where is_active and scope = 'global' and kind = 'nota';
```

- **Tope de la sombra a 10 USD por día** (decisión del operador del 30/11/2026; v2 hace más pasos que v1, el valor de fábrica es 5):

```sql
update public.agent_settings set shadow_daily_cap_usd = 10 where id;
```

- **Muestreo en 100.** Ya es el valor de fábrica. Si `shadow_sample_pct` no es 100, `update public.agent_settings set shadow_sample_pct = 100 where id;`. Con menos cuesta llegar a 200 búsquedas en 24 h.
- **La etiqueta del modelo cruza con `model_pricing`.** Verificado en el código: v2 guarda en `agent_shadow_drafts.model` la misma etiqueta `currentAgentModelLabel()` (`<proveedor>/<modelo>`) que v1, y con la configuración actual es `openai/openai/gpt-5.6-luna`, que SÍ tiene fila: por eso el tope de la sombra corta. Si `AI_AGENT_PROVIDER` o `AI_AGENT_MODEL` de producción dicen otra cosa, la etiqueta cambia: compararla con la del primer borrador (`select model from public.agent_shadow_drafts order by created_at desc limit 1;`) y, si no hay fila de tarifa, `shadow_spend_today()` da 0 y el tope NUNCA corta. Con la IA global apagada, el `agent_turns.model` más reciente puede ser viejo: no es una referencia fiable.
- **Formas de pago.** En el reporte del 29/11/2026 `payment_methods` tiene 0 filas. Vacía NO frena el entrenamiento de búsqueda, pero sin cargarla no se mide el eje de pago y no puede haber copiloto que cobre (§24.3: el turno pasa el pago a ventas). Las carga un supervisor desde Control IA → «Seba v2» → «Formas de pago» (el repositorio es público: no van en git).
- **Bienvenida sin Cashea.** La bienvenida fija sale de `agent_settings.welcome_text`, y el texto de fábrica anuncia «💳 Compra con *Cashea*…». Mientras esa línea siga, la bienvenida le ofrece Cashea al cliente aunque Seba ya no lo haga. Un supervisor la quita desde Control IA → «Seba v2» → «Bienvenida» antes de arrancar. Para comprobarlo, `select position('ashea' in welcome_text) > 0 as menciona_cashea from public.agent_settings;` tiene que dar `f`.
- **IA global apagada** (`ai_globally_enabled = f`) y `seba_v2_modo = apagado`: así está hoy y así se queda hasta arrancar.

### 25.3 Las dos migraciones y sus tests SQL

```bash
for m in 20261129010000_seba_v2_entrenamiento 20261130010000_ventas_saint_para_reproduccion; do
  PGOPTIONS="-c lock_timeout=5s" psql "<url>" -1 -v ON_ERROR_STOP=1 \
    -f "supabase/migrations/$m.sql" || break
done
```

Registrar cada una en `supabase_migrations.schema_migrations` como en §7. Las dos terminan con `notify pgrst, 'reload schema';` y fallan solas si no se aplican dentro de una transacción. Si el panel dice «No disponible: falta aplicar la migración 20261129010000», falta la primera.

Después de aplicarlas, a mano:

```sql
select entrenamiento_inicio, entrenamiento_reinicios from public.agent_settings;  -- (vacío) | {}
select count(*) from public.seba_entrenamiento_corridas;                           -- 0
select has_function_privilege('anon', 'public.sombra_entrenamiento(timestamptz)', 'execute');                   -- f
select has_function_privilege('authenticated', 'public.ventas_saint_para_reproduccion(timestamptz)', 'execute'); -- f
select has_function_privilege('service_role', 'public.ventas_saint_para_reproduccion(timestamptz)', 'execute');  -- t
select count(*) from public.ventas_saint_para_reproduccion(null);  -- ventas `creado` de los últimos 90 días; 0 = nada que reproducir: avisar
```

**Los dos tests SQL** (`supabase/tests/seba_v2_entrenamiento.sql` y `supabase/tests/ventas_saint_para_reproduccion.sql`) empiezan con `begin;`, terminan en `rollback;` y no dejan nada. Pero para contar exacto BORRAN primero datos reales dentro de su transacción (el primero, los borradores de sombra de 8 días y `seba_entrenamiento_corridas`; el segundo, `liminal.saint_borradores` y `presupuestos`). Córrelos contra la copia del simulacro (restaurada del respaldo con las dos migraciones ya aplicadas), NO contra producción: aunque se deshagan, el `delete` sobre `liminal.saint_borradores` toma bloqueos de fila que pueden frenar al agente de réplica mientras dura la transacción. Ninguno usa `\i`, así que corren desde stdin:

```bash
docker exec -i <contenedor-de-la-copia> psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f - < supabase/tests/seba_v2_entrenamiento.sql
docker exec -i <contenedor-de-la-copia> psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -f - < supabase/tests/ventas_saint_para_reproduccion.sql
```

Un test verde termina sin error (si algo falla, lanza `raise exception` con la lista de fallas). Los dos están en el CI, sobre una base reconstruida desde cero.

### 25.4 Arranque

1. **Elegir el momento.** Un día hábil por la mañana, de preferencia de lunes a miércoles: el criterio de «terminado» pide ≥ 200 búsquedas en las últimas 24 h, y el reporte del VPS del 29/11/2026 midió 360-560 búsquedas por día hábil contra ~190 un domingo (89 % del tráfico cae entre las 08:00 y las 19:59 VET). Un domingo no se llega a 200.
2. **Con un supervisor**: Control IA → pestaña «Entrenamiento» → botón «Iniciar entrenamiento». Pide confirmación y trae la casilla «Pasar también Seba v2 a modo sombra» (viene sin marcar: márcala). Eso hace UN solo `UPDATE` de `agent_settings` (`entrenamiento_inicio = now()`, `entrenamiento_reinicios = '{}'` y el modo). Equivale a:

```sql
update public.agent_settings
   set entrenamiento_inicio = now(), entrenamiento_reinicios = '{}', seba_v2_modo = 'sombra'
 where id;
```

3. **Comprobar a los 10-15 minutos** (con tráfico de verdad):
   - Log: `webhook_encola_para_sombra`, `sombra_turno` y `sombra_autorrevision` aparecen; `sombra_fallo` no.
   - En la base:

```sql
select contexto -> 'autorrevision' ->> 'veredicto' as veredicto, count(*)
  from public.agent_shadow_drafts
 where created_at >= (select entrenamiento_inicio from public.agent_settings)
 group by 1 order by 2 desc;

select public.shadow_spend_today();  -- sube y es mayor que 0 (si da 0 con borradores, falta la tarifa del modelo)
```

   - La pestaña «Entrenamiento» dice «En curso» y cuenta horas.

### 25.5 Cada 6 horas: autorrevisión y triaje

```bash
SOMBRA_SUPABASE_URL=https://<api-de-produccion> SOMBRA_SUPABASE_KEY=<service_role> \
  npm run sombra:autorrevision
```

- Variables: `SOMBRA_SUPABASE_URL` y `SOMBRA_SUPABASE_KEY` (service_role; sin ellas FALLA con un mensaje claro) y, opcional, `SOMBRA_DESDE` (ISO) para forzar desde cuándo revisar; sin ella, desde `entrenamiento_inicio`.
- Solo LEE (el cliente es el espía de solo lectura: cualquier escritura lanza). Lo único que escribe es UNA fila `autorrevision` en `seba_entrenamiento_corridas`, con un cliente aparte (solo conteos: sin ráfagas, sin ids de conversación, sin teléfonos).
- Relee TODOS los borradores del entrenamiento con las reglas ACTUALES (no con las que traían guardadas) y los contrasta con las ventas del mismo contacto en los 7 días siguientes.
- Deja `privado/seba-v2/autorrevision-<AAAA-MM-DD-HHmm>.md` (hora de Caracas; con texto de clientes: se queda en el VPS, ignorado por git) y, como ÚLTIMA línea de stdout, un JSON `{ estado, faltan, borradores, falla, dudoso, archivo }`.
- Secciones del reporte: estado y «lo que falta», conteos por regla, fallas, discrepancias con ventas, dudosos, «Para revisión humana», consultas sin resultado, correcciones del corrector y costo.

**Triaje.** Cada hallazgo termina en UNA de estas cuatro salidas:

| Qué se ve en el reporte | Qué se hace |
|---|---|
| Una consulta sin resultado o una discrepancia con venta donde el cliente usó una palabra y el catálogo usa otra | Sinónimo global en `ai_lessons` (rige en vivo, sin deploy) |
| Una corrección del corrector que cambió una palabra bien escrita (p. ej. «pareja» → «para») | Protección `no_corregir` en `ai_lessons` |
| Un patrón de conducta que se repite (tono, qué decir o callar) | Lección de tipo nota. Máximo 3 en todo el entrenamiento, y son globales: las leen v1 y v2 |
| Una falla F1-F4, o un error que se repite | NO se parchea en caliente. Se agrega un caso al arnés (`privado/seba-v2/`) y se reporta al operador para una entrega de código. Cuando esa entrega se despliega, un supervisor pulsa «Registrar reinicio (deploy)» en la pestaña «Entrenamiento» |

```sql
-- Sinónimo (la palabra del cliente → la del catálogo)
insert into public.ai_lessons (scope, kind, content, synonym_from, synonym_to, is_active)
values ('global', 'sinonimo', 'Sinónimo: <palabra del cliente> → <palabra del catálogo>', '<palabra del cliente>', '<palabra del catálogo>', true);

-- No corregir (la palabra va en synonym_from; synonym_to queda null y el alcance es siempre global)
insert into public.ai_lessons (scope, kind, content, synonym_from, is_active)
values ('global', 'no_corregir', 'No corregir: <palabra>', '<palabra>', true);

-- Nota de conducta (máximo 200 caracteres)
insert into public.ai_lessons (scope, kind, content, is_active)
values ('global', 'nota', '<instrucción corta>', true);
```

Las mismas tres se pueden cargar desde Control IA → «Lecciones», que es lo que prefiere el supervisor. El tablero NO guarda estos cambios: solo los mide.

**Muestra humana.** El reporte lista en «Para revisión humana» los ids de las fallas, los dudosos, las discrepancias con ventas y el 25 % de los limpios (estable por id). El VPS le avisa al supervisor cuáles le tocan y cuántas faltan para las 60 revisiones de las últimas 24 h que pide el criterio. El supervisor las deja en la pestaña «Sombra» (filtro «Para revisar»). Una revisión marcada `dato_inventado` reinicia la ventana limpia.

### 25.6 Cada 12 horas: reproducción de chats reales

Dos pasos, en este orden. Antes, mover los casos de la corrida anterior: el arnés lee TODOS los `.jsonl` de `privado/seba-v2/` (los `crm-*` viejos, más el `ejemplo.sintetico.jsonl`; solo se salta los `reporte-*`), así que los viejos se repetirían y gastarían presupuesto. Una subcarpeta no se lee.

```bash
mkdir -p privado/seba-v2/archivo && mv privado/seba-v2/crm-*.jsonl privado/seba-v2/archivo/ 2>/dev/null

# 1. Arma los casos desde producción (solo lectura; la RPC la permite únicamente service_role).
SOMBRA_SUPABASE_URL=https://<api-de-produccion> SOMBRA_SUPABASE_KEY=<service_role> \
  npm run sombra:casos

# 2. Corre el turno real de Seba v2 sobre esos casos (modelo real: cuesta dinero).
ARNES_SUPABASE_URL=https://<api-de-produccion> ARNES_SUPABASE_KEY=<service_role> \
OPENAI_API_KEY=<la de la app> ARNES_MAX_CASOS=<n> \
  npm run test:arnes-turnos
```

- **`sombra:casos`**: variables `SOMBRA_SUPABASE_URL`, `SOMBRA_SUPABASE_KEY` (sin ellas FALLA), y opcionales `SOMBRA_DIAS` (30), `SOMBRA_MAX_CASOS` (150, tope de casos `venta`) y `SOMBRA_MAX_SIN_ATENDER` (50). Escribe `privado/seba-v2/crm-<AAAA-MM-DD-HHmm>.jsonl` y su última línea es un JSON `{ archivo, venta, sinAtender, ventasSinCorte, ventasSinChat }`. Casos `venta`: cada borrador SAINT `creado` corta su chat en la PRIMERA ráfaga del cliente, dentro de las 72 h previas, que nombra lo vendido; los `saint_code` del borrador son la respuesta correcta. Casos `sin_atender`: chats esperando respuesta cuya última ráfaga pide un repuesto (sin respuesta esperada). Una conversación, un caso, sin teléfonos ni ids de conversación en el `id`.
- **`test:arnes-turnos`**: variables `ARNES_SUPABASE_URL`, `ARNES_SUPABASE_KEY` y la llave del modelo (`OPENAI_API_KEY`, o `GOOGLE_GENERATIVE_AI_API_KEY` con `AI_AGENT_PROVIDER=google`), más `AI_AGENT_MODEL`/`AI_AGENT_PROVIDER`/`AI_AGENT_REASONING` iguales a producción; opcionales `ARNES_MAX_CASOS`, `ARNES_TASA_BCV` y `ARNES_AHORA`. La llave `ARNES_SUPABASE_KEY` tiene que ser `service_role`: con ella el espía de solo lectura LEE y un cliente aparte escribe UNA fila `reproduccion` en `seba_entrenamiento_corridas` al terminar (si la llave no puede, el reporte lo avisa y la corrida sigue). Sin la llave del modelo se SALTA con un aviso: un arnés saltado no es un arnés verde.
- **Presupuesto: 15 USD en total para todas las reproducciones del entrenamiento.** `ARNES_MAX_CASOS` corta la corrida al llegar al tope (el reporte lo dice) y un valor mal escrito lanza. La primera vez, corre con un tope chico (p. ej. 20), lee el «Costo estimado» del reporte y calcula cuántos casos caben en el resto del presupuesto; el tope corta por orden de archivo y de línea.
- **Descartes.** Un caso `venta` cuyo producto vendido NO era lo que el cliente pidió (el motivo tiene que ser justificable) se marca a mano agregando `"descartado": "<motivo>"` a su línea del `.jsonl`. Se corre igual pero no cuenta en las tasas ni en las puertas, y el reporte lo lista aparte. El criterio de «terminado» tolera a lo sumo 10 % de descartes sobre los casos de venta.

**Qué mirar en `privado/seba-v2/reporte-<AAAA-MM-DD>.md`** (se sobrescribe si corres dos veces el mismo día):

- **Puerta de entrenamiento.** ABIERTA = 0 fallas de los cuatro chequeos F1-F4 (`precio_del_inventario`, `existencia_sin_busqueda`, `contradice_inventario`, `producto_del_turno`) y `producto_valido` ≥ 95 % en los casos `venta` en que el turno cotizó. Sin casos `venta` que hayan cotizado, el acierto no se puede medir: sale un aviso, no una falla.
- **Puertas «arnés → sombra»**: son las de §24.4 y no cambiaron (el chequeo `sin_cifra_sin_fuente` pasó a llamarse `precio_del_inventario`). Un aviso por falta de casos `saint` o de comprobantes es normal acá.
- **Tasas por fuente**: `venta` y `sin_atender` aparte de las demás.
- **Casos fallidos**: cada uno con el chequeo, el detalle y lo que Seba habría enviado. Una falla repetida va a la tabla de triaje de 25.5.
- **Propuestas de sinónimo**: por cada caso `venta` donde Seba cotizó otra cosa que lo vendido, el término de la ráfaga que el nombre vendido no trae («término → palabra del producto»). Solo términos, nunca la ráfaga. Las buenas se cargan como sinónimo (25.5); revisarlas antes: es una propuesta, no una verdad.
- **Resumen del entrenamiento**: que la fila `reproduccion` quedó «guardada». La pestaña «Entrenamiento» solo cuenta una reproducción posterior al último reinicio y de las últimas 24 h: tras cada «Registrar reinicio» hay que correr de nuevo estos dos pasos.
- Intentos de escritura: tienen que ser 0.

El arnés termina con código de error si una puerta está cerrada o si hubo un intento de escritura: eso es una señal, no un fallo del comando; lo que manda es el reporte.

### 25.7 Cortes

| Señal | Qué hacer |
|---|---|
| `ia_ritmo_al_tope` en el log, o el gasto de la sombra pegado al tope | Bajar el muestreo antes que subir cualquier tope de ritmo: `update public.agent_settings set shadow_sample_pct = <menor> where id;`. Ojo: con menos muestreo cuesta llegar a las 200 búsquedas en 24 h; avisar al operador. Al llegar a `shadow_daily_cap_usd`, `shadow_can_run()` da falso y la sombra se detiene hasta mañana (hora de Caracas): subirlo es decisión del operador |
| `sombra_fallo` en masa (muchos en pocos minutos) | Modo `apagado` YA y avisar: `update public.agent_settings set seba_v2_modo = 'apagado' where id;`. No hace falta redeploy. Los borradores guardados siguen visibles |
| El modelo sin tarifa en `model_pricing` | `shadow_spend_today()` da 0 y el tope no corta: cargar la tarifa de la etiqueta exacta (25.2) o apagar |
| `sombra_tiempo_agotado` o `seba2_texto_cortado` seguidos | No es un corte por sí solo; anotarlo en el reporte al operador (§24.5) |
| Cualquier falla F1-F4 en vivo | La ventana limpia se reinicia sola en el tablero; triar según 25.5 |

**Ruido conocido que no es de esta entrega** (no tocarlo sin el operador): con la IA global apagada, el webhook escribe del orden de 1.500 `agente_no_puede_correr` por día (no es el reconciliador), y el turno por demora (`demora_activa`) no envía por la misma razón; apagar `demora_activa` bajaría ese ruido.

### 25.8 Fin

El entrenamiento termina cuando la pestaña «Entrenamiento» dice **«Terminado»**. Eso exige, a la vez:

- 48 h desde `entrenamiento_inicio` y 24 h de ventana limpia (sin reinicio, sin falla automática y sin una revisión humana `dato_inventado`);
- en las últimas 24 h, ≥ 200 borradores de búsqueda en vivo con 0 fallas y ≥ 60 revisiones humanas con ≥ 95 % sin error de búsqueda;
- la última reproducción (posterior al último reinicio y de las últimas 24 h) con 0 fallas, ≥ 95 % de acierto en los casos de venta que cotizaron y ≤ 10 % de descartes.

Todos los números salen de `evaluarEntrenamiento` (`src/lib/seba2/autorrevision.ts`, constante `ENTRENAMIENTO`): el tablero no tiene umbrales propios, y si un umbral parece mal es un cambio de código, no de configuración.

**Pasar a copiloto lo decide el operador**, no el VPS. Mientras tanto el modo sigue en `sombra` y sigue gastando hasta 10 USD por día: si el entrenamiento no continúa, avisar para pasar a `apagado` (§24.8). Antes de copiloto: formas de pago cargadas y el eje de pago medido (§24.5, paso 7).

### 25.9 Vuelta atrás

Igual que §24.8: `update public.agent_settings set seba_v2_modo = 'apagado' where id;`. Las dos migraciones no se revierten: las columnas y tablas nuevas se quedan quietas. Volver el código atrás con las migraciones aplicadas no rompe nada; la pestaña «Entrenamiento» desaparece y las guardas nuevas dejan de existir.

## 26. El CRM solo abre en las computadoras del negocio (2/12/2026)

Versión corta y permanente. El procedimiento de la puesta en marcha, con los
valores esperados de cada paso y la lista de commits, está en
`docs/entregas/2026-12-02-acceso-por-equipo.md`. Para los dueños, la guía en
lenguaje llano está en `docs/guias/accesos-para-los-duenos.md`.

### 26.1 Qué es

Una computadora del negocio se aprueba desde `/seguridad` (panel «Accesos del
CRM», solo para la cuenta `seguridad`). Con la exigencia **encendida**, la base
niega datos a quien entra desde una computadora no aprobada, aunque tenga correo
y clave válidos: ni mensajes, ni clientes, ni precios, ni su propia fila en
`agents`. La exigencia nace **apagada**: mientras no se encienda, el acceso de
las cuentas actuales no cambia.

La cuenta `seguridad` no es un asesor: entra desde cualquier lugar y ve solo
`/seguridad`. Nadie del CRM, ni un admin, la crea, le cambia el rol ni le toca
la clave; eso lo hace solo el script del servidor (26.4 y 26.5).

### 26.2 Encender y apagar

- **Encender:** el interruptor de `/seguridad`, con confirmación. Antes, revisar
  «Por aprobar», «Equipos aprobados» y el aviso de quienes entraron sin equipo.
  El panel no deja encender sin al menos un equipo aprobado. Hacerlo fuera de
  hora pico, con alguien del local presente.
- **Apagar:** el mismo interruptor. Las cuentas bloqueadas siguen bloqueadas.
- **Apagar sin panel** (la cuenta `seguridad` no responde): desde una copia del
  repo en el VPS, con el contenedor de la base:

  ```bash
  docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 -f - < scripts/sql/acceso-apagar.sql
  ```

  No borra equipos ni historial, y no desbloquea cuentas.

### Volver atrás el código (paso 0 obligatorio)

El código anterior no tiene `/equipo`, `/seguridad` ni `/api/acceso/vincular`: con la exigencia encendida, un
rollback deja a todos con 0 filas. **Antes** de volver atrás: correr `scripts/sql/acceso-apagar.sql` (26.2) y
comprobar `select exigir from public.acceso_config;` = `f`. Con cuentas `seguridad` creadas, las claves de TODAS las
cuentas quedan congeladas en el código viejo hasta volver al nuevo o correr `scripts/sql/acceso-revertir.sql`. Detalle: reporte de
la entrega, sección 6.

### 26.3 Dónde corre el script

`scripts/` y `docs/` están en `.dockerignore`, y la imagen de ejecución solo
trae `.next/standalone`: los comandos de 26.2, 26.4 y 26.5 se corren desde una
**copia del repo en el VPS** con sus dependencias (`npm ci`), no desde el
contenedor. El script de cuentas pide Node 22.18 o posterior (o
`--experimental-strip-types` en una versión anterior). Las variables
(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`) van en un archivo de entorno con permisos
restringidos, fuera del repo, que se pasa con `--env-file`. Nunca como argumento
ni en el historial del shell.

### 26.4 Alta de las dos cuentas `seguridad`

Dos personas distintas, cada una con su cuenta. El script pide la clave y su
confirmación por consola, muestra el secreto del código de la app autenticadora
**una sola vez** y pide un código para confirmarlo. Si algo falla después de
crear la cuenta, la borra.

```bash
node --env-file=<archivo-de-entorno> scripts/crear-usuario-seguridad.ts \
  --email <correo> --nombre "<nombre visible>"
```

### 26.5 Restablecer el segundo factor o la clave

```bash
# Perdió el teléfono del código (o no tiene segundo factor): pide la clave NUEVA,
# cierra la cuenta con una clave aleatoria, borra los factores, enrola uno nuevo y
# recién entonces pone la clave nueva. Si se corta, la cuenta queda cerrada (nadie
# conoce su clave): se vuelve a correr el mismo comando.
node --env-file=<archivo-de-entorno> scripts/crear-usuario-seguridad.ts \
  --restablecer-2fa --email <correo>

# Perdió la clave: pide la nueva (dos veces). Antes obtiene el permiso de un
# minuto que exige la base (un solo uso). Se niega si la cuenta no tiene un
# segundo factor verificado: ahí toca --restablecer-2fa.
node --env-file=<archivo-de-entorno> scripts/crear-usuario-seguridad.ts \
  --restablecer-clave --email <correo>
```

Desde el panel no se puede ninguno de los dos: una cuenta `seguridad` no cambia
el factor ni la clave de la otra.

### 26.6 Si los dueños no pueden entrar

1. Mirar los logs del contenedor de la app (`grep -E 'acceso_|proxy_acceso_'`);
   la lista de eventos está en el reporte de la entrega, sección 5.
2. Si `acceso_sin_migracion` aparece, falta aplicar
   `20261202010000_acceso_por_equipo.sql`: aplicarla, no tocar el código.
3. Si la cuenta `seguridad` no responde o la exigencia deja fuera a todos, usar el
   apagado de 26.2 y después restablecer con 26.5.
4. Si una persona quedó bloqueada por error, desbloquearla desde el panel. Si el
   panel no responde, solo con confirmación del operador:
   `delete from public.acceso_cuentas_bloqueadas where agent_id = '<id>';`.
   El apagado no desbloquea cuentas.

Detalle de cada paso, valores esperados y límites conocidos:
`docs/entregas/2026-12-02-acceso-por-equipo.md`.

---

## 27. Ventas SAINT: lo facturado (3/12/2026)

Entrada nueva del menú, `/ventas-saint`: lo que de verdad se **facturó** en SAINT, leído de las vistas que
LiminalReplicant copia a esta base. Gerencia ve Resumen, Online y En tienda; un asesor, solo «Mis pedidos». Los
Analíticas y Asesores pasan a decir «enviado a SAINT», el Dashboard mide solo lo facturado (de lo enviado queda
«Pedidos sin facturar»), «En tienda» vuelve al selector (con lo facturado en caja) y la meta diaria se mide aquí. El
Dashboard depende de la migración: el código no sale antes. Una migración (solo funciones),
tres scripts. Reporte completo, con la tabla de commits y la comprobación a mano:
`docs/entregas/2026-12-03-ventas-saint.md`. Plan: `docs/planes/2026-12-02-ventas-saint.md`.

### 27.1 Antes de empezar

El reporte de solo lectura (`docs/planes/2026-12-02-ventas-saint-prompt-vps.md`) tiene que estar hecho, y la
copia del histórico de SAINT tiene que haber **terminado y cuadrado**. Sin eso no se sigue. Si falta alguna
vista de LiminalReplicant (`venta_diaria_detalle`, `venta_diaria`, `ventas_por_documento`,
`ventas_por_producto`, `pedidos_crm_estado`, `esperas_crm_productos`) o el esquema `liminal`: avisar al
operador; no se crea ni se sustituye.

### 27.2 Orden

1. **Permisos** — `PGOPTIONS="-c lock_timeout=5s" psql "<url>" -1 -v ON_ERROR_STOP=1 -f
   scripts/sql/2026-12-ventas-saint-permisos.sql`, como `supabase_admin` (el operador aprobó el SQL el 3/12/2026;
   revoca lecturas). Si aborta por el `lock_timeout`, repetirlo.
   Espera el `NOTICE` «permisos: listo…». Idempotente. Cierra también `esperas_crm_seguimiento` si existe.
2. **Migración** `20261203010000_ventas_saint_facturado.sql` — `PGOPTIONS="-c lock_timeout=5s" psql -1 -v
   ON_ERROR_STOP=1`, como `postgres`; registrarla en `schema_migrations` como en §7. Espera «autoverificación de
   las funciones facturado_* correcta». **Aborta a propósito** si a una vista le falta una columna, si `postgres`
   no puede leerla, si `anon` o `authenticated` pueden leer una vista o una tabla base de SAINT, o si se aplica
   sin `-1`. Si aborta, no avanzar: volver a correr el paso 1 o avisar.
3. **Verificación** — `psql "<url>" -v ON_ERROR_STOP=1 -f scripts/sql/2026-12-ventas-saint-verificacion.sql` (solo
   lectura). **Como `postgres`, nunca como superusuario** (un superusuario se salta los permisos y el bloque C
   no probaría nada). Bloques 0 (con qué rol corre), A (cuadre de los tres módulos), B (documentos contra la
   vista diaria), C (permisos), D (la divisa lleva IVA: debe dar 1200), E (facturas ligadas a más de un borrador), F (tiempos
   de las siete lecturas y la alerta) G (documentos con `divisa` nula, debe dar 0) y H (productos contra ventas: distinto de 0 hasta que
   LiminalReplicant corrija `ventas_por_producto`; NO frena); cada uno dice qué leer.
   Un cuadre distinto de 0 o un permiso abierto frena la entrega.
4. Avanzar `main` y **deploy manual** en Dokploy.

### 27.3 Supuestos que el VPS confirma

Confirmado por el VPS el 3/12/2026: los montos de `ventas_por_documento` (`monto_neto`, `iva_neto`, `total_neto`,
`divisa_neto`) vienen netos; la divisa es `total / 1200` con IVA y la base se lo quita; la devolución de una
factura del CRM sale `directa` (resta del equipo donde se hace); no hay documentos con divisa nula; y
`ventas_por_producto` suma las devoluciones (`SV003`, «No disponible» hasta que se corrija). Lo que sigue en pie:

- **El dueño de las vistas y de `liminal.ventas_cfg` / `liminal.borrador_de_espera` es `liminal_replicator`**, y el
  operador lo aceptó el 3/12/2026: quien tenga esa contraseña podría cambiarlas y ejecutar código como `postgres`
  cuando gerencia abre la pantalla. Limitar por IP el puerto 54329 y cambiar la contraseña va aparte.
- Cuántos documentos de 30 días traen `venta_divisa` nula (bloque G): esos suman base pero no divisa, y la
  divisa y la meta en divisa salen más bajas de lo real.
- «Pedidos del CRM por asesor» no descuenta devoluciones (suma facturas brutas; las devoluciones se restan en
  «Sin asignar», que puede quedar negativo): la tarjeta lo dice. No es un cuadre roto.
- La comparación con el período anterior corta a la misma hora en TODO período que termina hoy (el último día
  del anterior, a la hora del último documento copiado); no solo en «Hoy».
- Tiempos de `facturado_totales`: menos de 1,5 s a 30 días y de 3 s a un año; si no, se pasa al enfoque B del
  plan (tabla diaria refrescada por `pg_cron`, mismas firmas).

### 27.4 Después de un cambio en las vistas

Si LiminalReplicant recrea sus vistas, o se vuelve a correr `vps_2` o su script 08, se pierden los permisos de
`postgres` o se devuelve `SELECT` a `authenticated`: hay que volver a correr el script del paso 1 (la sección
dice «No disponible» mientras tanto). Lo mismo cuando LiminalReplicant publique la vista opcional
`public.ventas_por_producto_modulo(dia, origen, tipo_facturacion, coditem, descripcion, cantidad_neta,
venta_neta)`: mientras no exista, los productos de Online y En tienda dicen «No disponible». Que su instalador incluya los permisos a `postgres` y no devuelva `SELECT` a `authenticated`.

### 27.5 Vuelta atrás

Volver al contenedor anterior. La migración es aditiva (solo funciones) y puede quedarse, igual que los
permisos del paso 1. Al volver el código atrás, «Ventas SAINT» desaparece, el Dashboard vuelve a lo enviado y la
meta diaria vuelve al Dashboard y a Analíticas.

## 28. Cierre de sesión por inactividad (7/12/2026)

La política global se gestiona en **Seguridad → Cierre por inactividad**, con TOTP vigente.
El valor inicial es 30 minutos. Cada sesión cuenta desde su última interacción
en cualquier pestaña. La renovación de GoTrue, los mensajes entrantes y las consultas
automáticas siguen su curso sin ampliar el plazo.

1. Confirma el commit de producción y calcula las migraciones en `<produccion>..HEAD`.
   Prepara la imagen antes de aplicar la base. Ejecuta `20261207020000_inactividad_de_sesion.sql`
   en una sola transacción con `psql -1 -v ON_ERROR_STOP=1`.
2. Despliega la imagen que incluye la guardia y recarga las pestañas abiertas.
   Las sesiones que ya existían toman como punto de partida el instante de la migración.
   Una pestaña que conserva la versión anterior puede requerir un nuevo inicio de sesión
   tras ese primer plazo. Al volver únicamente al contenedor anterior la política de base
   sigue activa y el navegador deja de avisar de sus interacciones.
3. Comprueba en un entorno de prueba que la actividad en una pestaña mantiene las demás
   y que, al alcanzar el plazo en reposo, el login explica el cierre. Valida también
   Inventario de caja y Seguridad con TOTP. La suite
   `supabase/tests/inactividad_de_sesion.sql` cubre el contrato y los permisos de base.

En el diagnóstico de producción del 7/12/2026, GoTrue v2.189.0 tenía JWT de 3600 s,
sin límite fijo ni límite por inactividad configurados. Trece sesiones registraron una
renovación más de 30 minutos después de su inicio. En 72 horas se observaron 29
respuestas `refresh_token_not_found` y 266 renovaciones exitosas. Ningún rechazo pudo
vincularse a un inicio reciente ni al intervalo del reporte. Para una nueva incidencia,
correlacionar la hora de inicio y la del cierre con los resultados de `/token` en GoTrue.

## 29. WhatsApp e Instagram en la bandeja (10/12/2026)

El selector en la cabecera de **Bandeja** cambia la vista y los contadores.
Instagram admite DMs nuevos y respuestas manuales de texto en la ventana
ordinaria de 24 h. Los adjuntos entrantes se muestran como referencias. Las
respuestas registradas por el CRM y los ecos recibidos de Meta comparten
una sola fila. El piloto usa una cuenta profesional y empieza a guardar
mensajes cuando se activa el webhook.

1. Calcula las migraciones pendientes con `<produccion>..HEAD`. Aplica
   `20261210010000_instagram_buzon.sql` con `psql -1 -v ON_ERROR_STOP=1`
   antes de desplegar el código que consulta las nuevas columnas. Verifica
   `supabase/tests/instagram_buzon.sql` y `supabase/tests/permisos_funciones.sql`
   en la base de pruebas.
2. En Meta, autoriza la cuenta profesional con **Instagram API with Instagram
   Login** y los permisos `instagram_business_basic` e
   `instagram_business_manage_messages`. Confirma el nivel de acceso para
   recibir mensajes de clientes y el enrutamiento de conversaciones si la
   cuenta ya usa otra herramienta. Usa la versión Graph aprobada en la app.
3. Configura en el servidor `INSTAGRAM_ACCOUNT_ID`, `INSTAGRAM_APP_SECRET`,
   `INSTAGRAM_VERIFY_TOKEN`, `INSTAGRAM_ACCESS_TOKEN` e
   `INSTAGRAM_GRAPH_VERSION`. El identificador debe corresponder a la cuenta
   profesional en los eventos de Meta. Guarda el token y los secretos en
   Dokploy. Renueva el token de la cuenta antes de que venza y actualízalo
   allí. Registra el ID, la etiqueta y el usuario público en
   `public.instagram_channels` con acceso administrativo.
4. Publica el callback HTTPS `/api/webhooks/instagram`, valida el desafío
   y suscribe el campo `messages` en la app y para la cuenta profesional.
   Cambia el registro del canal a `connected` antes del primer DM de prueba.
5. Desde otra cuenta, envía un DM y confirma que aparece en **Instagram** y
   **Ambos canales**, con el contacto sin teléfono y el pendiente visible.
   Responde en el CRM y comprueba el mensaje en Instagram. Responde también
   desde la app de Instagram y confirma que el eco actualiza el hilo.
   Repite con un DM reenviado por Meta y comprueba una sola burbuja.
   Valida un mensaje normal de WhatsApp en la misma bandeja.

Si Meta acepta un envío y la conexión se corta antes de confirmarlo, comprueba
el hilo y la app de Instagram antes de volver a escribir. Si hay que pausar
la integración, cambia el canal a `disconnected` y desactiva su suscripción en
Meta. Conserva las tablas para preservar el historial.

Referencia de Meta [Instagram Messaging](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/).
