import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Agent,
  AiLesson,
  CartPriceKind,
  CedulaType,
  ConversationQuote,
  Invoice,
  MessageType,
  PaymentMethod,
  Playbook,
  Sale,
  SaleItemOrigin,
  TagColor,
  WhatsappTemplate,
} from "@/lib/types";
import { PAYMENT_METHOD_LABELS } from "@/lib/types";
// T2, plan "Nada sin leer, un solo catálogo y la factura Saint" (18/9/2026):
// import aparte, en su propia línea, por el mismo motivo que el de stickers
// más abajo — otra tarea del mismo plan (T5) edita el bloque de arriba.
import type { CatalogLinkDraft } from "@/lib/catalog-links";
// T5, mismo plan: segunda barrera de "Cerrar venta" (D10) — import aparte,
// mismo motivo que el de arriba. `validateSaleCart` se sumó en la
// corrección R2 (revisión `code-review high`, 19/9/2026): antes el carrito
// vacío se frenaba con un `if` suelto acá abajo, sin compartir función con
// el toast del modal.
import { validateSaleCart, validateSaleDraft, normalizeSaint, type SaleDraft } from "@/lib/sale-draft";
import type { BusinessHours } from "@/lib/business-hours";
import { fetchDefaultChannel } from "@/lib/data";
// Sin "server-only": identity-guard.ts es un módulo puro (mismo motivo que
// human-handled.ts) y este archivo corre en el navegador, dentro del panel
// de supervisión.
import { revealsIdentity, type IdentityMatch } from "@/lib/ai/identity-guard";
// T3a ("Seis frentes del buzón", 8/9/2026): biblioteca de stickers. Import
// aparte, en su propia línea, para no tocar el bloque de arriba —otras
// tareas del mismo plan lo editan en paralelo.
import type { Message, Sticker } from "@/lib/types";
import { MEDIA_BUCKET, mediaUrlFor, storagePathFromUrl } from "@/lib/storage";
import {
  QUICK_REPLY_MAX_PHOTOS,
  isQuickReplyPath,
  quickReplyPhotoPath,
  validateQuickReplyPhotos,
} from "@/lib/quick-reply-media";
import { isAnimatedWebp, isWithinStickerLimit, stickerRejectionMessage } from "@/lib/sticker-image";
import { buildInvoiceDraft, formatInvoiceNumber } from "@/lib/invoices";
import { fetchOrderItems, INVOICE_SELECT, mapInvoice, type RawInvoice } from "@/lib/invoices-data";
// T7 (28/9/2026): `assertRowsAffected` y compañía viven aparte (ver `config-write.ts`);
// se reexportan para que quien ya importa de este módulo no tenga que cambiar nada.
import {
  assertRowsAffected,
  CONFIG_WRITE_DENIED_MESSAGE,
  ConfigWriteDeniedError,
  ONLY_AUTHOR_LESSON_MESSAGE,
  ONLY_AUTHOR_NOTE_MESSAGE,
  ONLY_AUTHOR_STICKER_MESSAGE,
  PRODUCT_WEIGHT_NOT_SAVED_MESSAGE,
  QUICK_REPLY_NOT_YOURS_MESSAGE,
} from "@/lib/config-write";
export { assertRowsAffected, CONFIG_WRITE_DENIED_MESSAGE, ConfigWriteDeniedError, configErrorMessage } from "@/lib/config-write";
// Entrega 2 de Seba v2 (16/11/2026): imports aparte, en sus propias líneas, para no tocar los bloques de arriba.
import { validatePaymentMethodDraft, type PaymentMethodDraft } from "@/lib/payment-methods";
import {
  CASHEA_TEXT_MAX,
  SEBA_V2_MODES,
  USD_AMOUNT_MAX,
  normalizeWelcomeDraft,
  parseAreas,
  validateWelcomeDraft,
  type Area,
  type SebaV2Mode,
  type WelcomeDraft,
} from "@/lib/seba-v2-config";
// Entrega 3 de Seba v2 (17/11/2026): sombra y copiloto.
import {
  DESTINOS,
  ERROR_TIPOS,
  validateShadowReview,
  type ShadowVerdict,
  type SuggestionState,
} from "@/lib/shadow";

async function insertSystemEvent(
  supabase: SupabaseClient,
  conversationId: string,
  agentId: string | null,
  content: string
) {
  const { error } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    direction: "outbound",
    sender_type: "system",
    sender_agent_id: agentId,
    message_type: "system_event",
    content,
  });
  if (error) throw error;
}

/**
 * Envía un mensaje pasando por /api/messages/send: esa ruta decide si hace
 * falta llamar a la Cloud API de Meta (canal conectado) o solo simularlo
 * (canal de demo), y nunca expone el access token al navegador.
 */
interface SendMessagePayload {
  conversationId: string;
  kind: "text" | "template" | "media";
  content?: string;
  isInternalNote?: boolean;
  templateName?: string;
  templateLanguage?: string;
  /**
   * Valores de las variables posicionales de la plantilla ({{1}}, {{2}}...),
   * en orden (T3.3, 5/9/2026). La ruta las usa para armar los `components`
   * que exige la Graph API y para sustituirlas en el `content` que se guarda.
   */
  variables?: string[];
  replyToMessageId?: string | null;
  mediaUrl?: string;
  mediaType?: MessageType;
}

export class ErrorEnvioMensaje extends Error {
  constructor(mensaje: string, readonly reintentable: boolean) {
    super(mensaje);
  }
}

async function postSendMessage(payload: SendMessagePayload): Promise<string | null> {
  const res = await fetch("/api/messages/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ErrorEnvioMensaje(body?.error ?? "No se pudo enviar el mensaje.", body?.reintentable !== false);
  }
  // El id de la fila insertada: la cola de envío lo usa para saber cuándo el
  // mensaje real ya está en el hilo y retirar su burbuja provisional.
  return typeof body?.id === "string" ? body.id : null;
}

export async function sendMessage(
  conversationId: string,
  content: string,
  isInternalNote: boolean,
  replyToMessageId?: string | null
): Promise<string | null> {
  return postSendMessage({ conversationId, kind: "text", content, isInternalNote, replyToMessageId });
}

export async function sendTemplateMessage(
  conversationId: string,
  template: WhatsappTemplate,
  variables: string[] = []
) {
  await postSendMessage({
    conversationId,
    kind: "template",
    // El cuerpo tal cual, con sus `{{n}}` sin sustituir: la ruta hace la
    // sustitución (una sola vez, del lado del servidor) antes de guardarlo.
    content: template.bodyPreview,
    templateName: template.name,
    templateLanguage: template.language,
    variables,
  });
}

export async function sendMediaMessage(
  conversationId: string,
  mediaUrl: string,
  mediaType: MessageType,
  caption: string | undefined,
  replyToMessageId?: string | null
) {
  await postSendMessage({
    conversationId,
    kind: "media",
    content: caption,
    mediaUrl,
    mediaType,
    replyToMessageId,
  });
}

/**
 * Dar el chat por leído limpia las dos señales de "sin leer": los mensajes
 * que el cliente mandó y el apartado que puso el asesor a mano. Si solo se
 * bajara el contador, un chat apartado seguiría en "Sin leer" para siempre
 * por más veces que se abriera.
 */
export async function markConversationRead(supabase: SupabaseClient, conversationId: string) {
  const { error } = await supabase
    .from("conversations")
    .update({ unread_count: 0, manually_unread: false })
    .eq("id", conversationId);
  if (error) throw error;
}

/**
 * El doble check azul hacia el cliente (T3.1, 4/9/2026): avisa a Meta que el
 * asesor de verdad leyó el chat. Es un efecto APARTE de `markConversationRead`
 * de arriba —esa apaga la píldora "No leídas" DENTRO del CRM— y por eso
 * `crm-shell.tsx` llama a las dos juntas, nunca a esta en su lugar. Nunca
 * lanza: la ruta de servidor ya no rompe nada por su cuenta (ver
 * `meta-client.ts`), y un `fetch` que no llega tampoco puede tumbar la
 * bandeja por un check que no salió.
 */
export async function sendReadReceipt(conversationId: string): Promise<void> {
  try {
    await fetch(`/api/conversations/${conversationId}/read`, { method: "POST" });
  } catch {
    // Nunca rompe: ver el comentario de arriba.
  }
}

/**
 * Aparta el chat para volver después. No toca `unread_count` a propósito:
 * ese número cuenta mensajes que el cliente mandó y nadie leyó, y subirlo a
 * 1 pondría en la bandeja un mensaje que no existe.
 */
export async function markConversationUnread(supabase: SupabaseClient, conversationId: string) {
  const { error } = await supabase
    .from("conversations")
    .update({ manually_unread: true })
    .eq("id", conversationId);
  if (error) throw error;
}

/**
 * T10, plan "Seba sale sin pisar a nadie" (19/9/2026, decisión D-A): el
 * UPDATE que apaga la IA al tomar un chat a mano, compartido por
 * `assignToMe` e `intervene`. Tiene que ser un UPDATE APARTE del que toca
 * `assigned_agent_id`, nunca el mismo: el trigger
 * `handle_conversation_ownership_change` (migración 20260917010000) solo
 * escribe la fila `reclamado` si `ai_enabled` NO cambia en el mismo UPDATE
 * que `assigned_agent_id`, y solo escribe `silenciada_por_asesor` si
 * `assigned_agent_id` NO cambia en el mismo UPDATE que `ai_enabled` — un
 * UPDATE conjunto de las dos columnas no dejaría NINGUNA fila en
 * `conversation_handoffs`, contra la invariante "ningún lead invisible"
 * (CLAUDE.md). Si `ai_enabled` ya era `false`, este UPDATE es inocuo: el
 * trigger exige `old.ai_enabled = true` para escribir
 * `silenciada_por_asesor`, así que no deja una fila espuria.
 *
 * Por qué apagar a Seba al tomar el chat a mano: con la guarda de apertura
 * del turno reducida a `if (!convo.ai_enabled)` (T4, "Seba atiende el
 * mostrador", 18/9/2026), un chat asignado con la IA encendida ya no corta
 * el turno — un asesor que pulsa "Asignarme"/"Intervenir" y tarda en
 * escribir vería a Seba contestar primero. El requisito 6 del cliente
 * ("Seba sigue hasta que el asesor escriba") habla de los chats que SEBA
 * escaló, no de los que una persona tomó por su cuenta. El asesor puede
 * reencender a Seba con el interruptor del chat.
 *
 * Corrección post-revisión (`code-review high`, 19/9/2026, hallazgo sobre
 * C1): la primera versión de este UPDATE lanzaba directo si fallaba, y sin
 * ninguna compensación el chat quedaba ASIGNADO con Seba ENCENDIDA — el
 * mismo bug C1 que T10 existe para cerrar, solo que disparado por un corte
 * de red en vez de por el diseño del UPDATE único. Ahora, si este UPDATE
 * falla: (1) se reintenta UNA vez (cubre el caso común, un corte
 * transitorio); (2) si vuelve a fallar, compensación de mejor esfuerzo:
 * devolver `assigned_agent_id` al valor que tenía ANTES de esta toma manual
 * — así el chat vuelve a quedar como estaba, ni asignado ni con Seba muda —
 * y se lanza el error ORIGINAL igual, para que el asesor vea que la acción
 * no se completó; (3) si la propia compensación también falla, se lanza el
 * error original de todos modos y se deja un `console.error` — este archivo
 * corre en el navegador (panel de supervisión), no puede importar
 * `lib/log.ts` (server-only). El orden de los DOS UPDATE originales
 * (asignar primero, apagar después) NO se invierte: apagar la IA primero y
 * fallar el de asignar después dejaría el chat SIN asesor Y SIN IA, peor
 * que dejarlo asignado con Seba encendida un rato.
 */
async function silenceAiForManualTakeover(
  supabase: SupabaseClient,
  conversationId: string,
  previousAssignedAgentId: string | null
) {
  const attemptSilence = () =>
    supabase.from("conversations").update({ ai_enabled: false }).eq("id", conversationId);

  let { error } = await attemptSilence();
  if (error) {
    ({ error } = await attemptSilence());
  }
  if (!error) return;

  const { error: compensationError } = await supabase
    .from("conversations")
    .update({ assigned_agent_id: previousAssignedAgentId })
    .eq("id", conversationId);
  if (compensationError) {
    console.error(
      "T10 (19/9/2026): no se pudo revertir assigned_agent_id tras fallar dos veces el apagado de la IA al tomar un chat a mano.",
      compensationError
    );
  }
  throw error;
}

/**
 * Lee el `assigned_agent_id` vigente ANTES de tocarlo. Hace falta para la
 * compensación de `silenceAiForManualTakeover`: si el UPDATE que apaga a
 * Seba termina fallando, hay que saber a qué valor volver — y una vez que
 * el primer UPDATE (el de la asignación) ya corrió, ese valor previo se
 * perdió, así que se lee antes de cualquiera de los dos UPDATE.
 */
async function readAssignedAgentId(
  supabase: SupabaseClient,
  conversationId: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select("assigned_agent_id")
    .eq("id", conversationId)
    .single();
  if (error) throw error;
  return (data as { assigned_agent_id: string | null } | null)?.assigned_agent_id ?? null;
}

export async function assignToMe(supabase: SupabaseClient, conversationId: string, agent: Agent) {
  const previousAssignedAgentId = await readAssignedAgentId(supabase, conversationId);
  const { error } = await supabase
    .from("conversations")
    .update({ assigned_agent_id: agent.id })
    .eq("id", conversationId);
  if (error) throw error;
  await silenceAiForManualTakeover(supabase, conversationId, previousAssignedAgentId);
  await insertSystemEvent(
    supabase,
    conversationId,
    agent.id,
    `${agent.displayName} se auto-asignó la conversación`
  );
}

/**
 * T11 (19/9/2026): corrección del hallazgo #2 de la revisión `/code-review
 * high` del 19/9/2026 sobre el plan "Seba sale sin pisar a nadie" —decisión
 * abierta #2 del plan, resuelta por el operador—. `unassign` vuelve a
 * encender `ai_enabled` SOLO si (a) fue el PROPIO tomar-a-mano de ESTE
 * asesor el que la apagó (no una pausa manual de antes de asignarse el
 * chat) y (b) el asesor nunca le escribió al cliente mientras lo tuvo
 * asignado.
 *
 * El bug sin esto: T10 hizo que `assignToMe`/`intervene` apaguen
 * `ai_enabled` con un segundo UPDATE, pero `unassign` —el mismo botón
 * conmutador de `chat-panel.tsx`, del otro lado— solo tocaba
 * `assigned_agent_id`. Un asesor que pulsa "Asignarme" por error y
 * enseguida "Desasignar" dejaba el chat SIN dueño Y con Seba APAGADA: el
 * reconciliador exige `ai_enabled = true` para reencolar (`reconciler.ts`)
 * y el turno del webhook sale por `pausada` — mudo hasta que alguien note
 * el interruptor apagado. Antes de T10 ese mismo ida y vuelta dejaba la IA
 * encendida (`unassign` nunca tocaba `ai_enabled`).
 *
 * Ajuste post-primera-versión (mismo día, corrección del orquestador): la
 * primera versión de T11 reencendía con solo mirar "¿el asesor escribió?",
 * y eso reencendía CONTRA una decisión explícita: si alguien pausó la IA a
 * propósito (`setAiEnabled(false)`) y DESPUÉS un asesor tomó ese mismo chat
 * (`assigned_at` posterior a la pausa) sin escribir y lo soltó, la IA se
 * reencendía igual — pisando la pausa manual. Ver el docblock de
 * `aiWasSilencedByThisTakeover` más abajo para la condición nueva.
 *
 * Lee `assigned_at`/`ai_enabled`/`status` ANTES de desasignar (mismo
 * patrón que `readAssignedAgentId` de T10, más arriba): el UPDATE que
 * desasigna no toca esas tres columnas, así que da igual si se leen antes
 * o después del UPDATE, pero leerlas antes sigue el estilo del archivo. Si
 * la lectura falla, `readConversationBeforeUnassign` devuelve `null` y NO
 * se reenciende nada — modo seguro, ver el docblock de
 * `reenableAiIfAdvisorNeverWrote` más abajo.
 */
interface ConversationBeforeUnassign {
  assignedAt: string | null;
  aiEnabled: boolean;
  status: string;
}

async function readConversationBeforeUnassign(
  supabase: SupabaseClient,
  conversationId: string
): Promise<ConversationBeforeUnassign | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select("assigned_at, ai_enabled, status")
    .eq("id", conversationId)
    .single();
  if (error) {
    console.error(
      `T11 (19/9/2026): no se pudo leer el estado de ${conversationId} antes de desasignar — no se reenciende la IA (modo seguro).`,
      error
    );
    return null;
  }
  const row = data as { assigned_at: string | null; ai_enabled: boolean; status: string };
  return { assignedAt: row.assigned_at, aiEnabled: row.ai_enabled, status: row.status };
}

/**
 * ¿Hay algún mensaje REAL de un asesor al cliente —`sender_type = 'agent'`,
 * `direction = 'outbound'`, `is_internal_note = false`— desde que se
 * asignó el chat? Mismo predicado que apaga la IA por trigger
 * (`handle_agent_message_silences_ai`, migración 20260917010000, ver
 * `supabase/migrations/20260917010000_seba_y_escalada_viva.sql`): una nota
 * interna posterior a `assignedAt` NO cuenta como haberle escrito al
 * cliente, igual que tampoco apaga la IA por ese trigger.
 */
async function advisorWroteToCustomerSince(
  supabase: SupabaseClient,
  conversationId: string,
  assignedAt: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from("messages")
    .select("id")
    .eq("conversation_id", conversationId)
    .eq("sender_type", "agent")
    .eq("direction", "outbound")
    .eq("is_internal_note", false)
    .gte("created_at", assignedAt)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * ¿La IA se apagó por el PROPIO tomar-a-mano de esta desasignación, y no
 * por una pausa manual de ANTES de que el chat se asignara? Condición
 * agregada tras la primera versión de T11 (mismo día): sin ella, un chat
 * pausado a propósito (`setAiEnabled(false)`) y asignado DESPUÉS —sin que
 * el asesor volviera a tocar el interruptor— se reencendía al desasignar,
 * pisando una decisión explícita.
 *
 * `silenciada_por_asesor` (migración 20260917010000,
 * `handle_conversation_ownership_change`) es la MISMA fila para los tres
 * caminos que apagan `ai_enabled`: una pausa manual (`setAiEnabled(false)`),
 * un asesor mandando su primer mensaje real (`handle_agent_message_
 * silences_ai`), y el segundo UPDATE de `silenceAiForManualTakeover` (T10).
 * No hay ninguna columna que diga cuál de los tres fue — la única señal
 * que los distingue es el RELOJ:
 *
 *   - Una pausa de ANTES de asignarse el chat deja su fila con
 *     `created_at < assigned_at` (el chat todavía no tenía dueño cuando se
 *     pausó).
 *   - El segundo UPDATE de T10 corre INMEDIATAMENTE DESPUÉS del primero
 *     (el que sella `assigned_at` vía `handle_conversation_assigned`,
 *     BEFORE UPDATE OF assigned_agent_id, migración 20260822080000): son
 *     dos peticiones HTTP consecutivas — el código hace `await` sobre la
 *     primera antes de lanzar la segunda (`assignToMe`/`intervene`,
 *     `readAssignedAgentId` → UPDATE assigned_agent_id → UPDATE
 *     ai_enabled) — así que la segunda transacción no puede empezar antes
 *     de que la primera haya sellado `assigned_at` con su propio `now()`.
 *     Por eso su fila SIEMPRE nace con `created_at >= assigned_at`. Si las
 *     dos cayeran en el mismo instante de reloj (dos transacciones
 *     sucesivas con la misma marca de microsegundo), el `>=` las sigue
 *     contando como "la apagó el propio tomar-a-mano" — una comparación
 *     estricta `>` las habría descartado por error.
 *   - Una pausa con `ai_enabled` YA en `false` no deja fila nueva (el
 *     trigger exige `old.ai_enabled = true`): si el chat ya estaba pausado
 *     cuando se asignó, esta consulta no encuentra ninguna fila posterior
 *     a `assigned_at` y no reenciende — el modo seguro de siempre.
 *
 * Falla CERRADO, como el resto de esta cadena: ante un error de la
 * consulta —o si algún día `conversation_handoffs_select using
 * (is_agent())` (20260830040000) dejara de darle SELECT a un agente
 * autenticado, cosa que hoy sí hace— NO se reenciende nada.
 */
async function aiWasSilencedByThisTakeover(
  supabase: SupabaseClient,
  conversationId: string,
  assignedAt: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from("conversation_handoffs")
    .select("id")
    .eq("conversation_id", conversationId)
    .eq("reason", "silenciada_por_asesor")
    .gte("created_at", assignedAt)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * Reenciende `ai_enabled` con un SEGUNDO UPDATE aparte del que desasigna —
 * nunca en el mismo UPDATE: el trigger `handle_conversation_ownership_
 * change` (20260916010000, ampliado en 20260917010000) escribe
 * `desasignada_por_asesor` cuando `assigned_agent_id` cambia SIN que
 * `ai_enabled` cambie en el mismo UPDATE, y `devuelto_a_ia` cuando
 * `ai_enabled` pasa de `false` a `true`; un UPDATE conjunto de las dos
 * columnas no dejaría NINGUNA fila en `conversation_handoffs`, contra la
 * invariante "ningún lead invisible" (CLAUDE.md) — mismo motivo que T10.
 * Y el trigger BEFORE `handle_conversation_ai_resume` sella
 * `ai_resume_cutoff_at` al entrar a "IA encendida y sin asesor" solo
 * cuando `ai_enabled` cambia de verdad en su propio UPDATE: es lo
 * correcto, y es justo lo que ya pasa cuando un asesor desasigna y
 * reactiva la IA a mano en dos pasos separados.
 *
 * Las dos comprobaciones —`aiWasSilencedByThisTakeover` primero, más
 * barata de descartar el caso común (pausa manual anterior), y
 * `advisorWroteToCustomerSince` después— tienen que ser AMBAS `true` para
 * reencender: la primera dice "esto lo apagó el propio tomar-a-mano, no
 * una decisión de antes"; la segunda dice "y en ese tiempo no le escribió
 * de verdad al cliente".
 *
 * Nunca lanza: un fallo acá (de cualquiera de las dos lecturas, o de este
 * mismo UPDATE) deja la IA apagada —el comportamiento de hoy, el asesor la
 * reenciende con el interruptor del chat— en vez de deshacer la
 * desasignación, que ya se completó cuando se llega a esta función. Se
 * avisa con `console.error`: este archivo corre en el navegador y no puede
 * importar `lib/log.ts` (server-only), mismo motivo que `human-handled.ts`.
 */
async function reenableAiIfAdvisorNeverWrote(
  supabase: SupabaseClient,
  conversationId: string,
  previous: ConversationBeforeUnassign
) {
  if (previous.aiEnabled) return;
  if (previous.status === "closed") return;
  if (previous.assignedAt === null) return;

  try {
    const silencedByTakeover = await aiWasSilencedByThisTakeover(supabase, conversationId, previous.assignedAt);
    if (!silencedByTakeover) return;

    const advisorWrote = await advisorWroteToCustomerSince(supabase, conversationId, previous.assignedAt);
    if (advisorWrote) return;

    // D (20/9/2026, "El resguardo antes del push", C3): este UPDATE se
    // escribía a ciegas después de 4 idas y vueltas HTTP (dos lecturas más
    // el propio UPDATE de desasignar). Si en esa ventana otro asesor toma
    // el chat (su `silenceAiForManualTakeover` no hace nada porque la IA
    // ya estaba apagada) o el chat se cierra, este UPDATE lo pisaba igual
    // — dejaba un chat ASIGNADO con Seba encendida (el C1 que T10 cerró) o
    // uno CERRADO con la IA encendida. Condicionarlo con `assigned_agent_id
    // is null` y `status <> closed` hace que, si cualquiera de las dos
    // cosas ya cambió, el UPDATE no afecte ninguna fila (0 rows, sin
    // error) y la IA se quede como está.
    const { error } = await supabase
      .from("conversations")
      .update({ ai_enabled: true })
      .eq("id", conversationId)
      .is("assigned_agent_id", null)
      .neq("status", "closed");
    if (error) throw error;
  } catch (err) {
    console.error(
      `T11 (19/9/2026): no se pudo reencender la IA en ${conversationId} tras desasignar — se deja apagada (modo seguro).`,
      err
    );
  }
}

export async function unassign(supabase: SupabaseClient, conversationId: string, byAgent: Agent, currentAssigneeName: string | null) {
  const previous = await readConversationBeforeUnassign(supabase, conversationId);

  const { error } = await supabase
    .from("conversations")
    .update({ assigned_agent_id: null })
    .eq("id", conversationId);
  if (error) throw error;

  if (previous) {
    await reenableAiIfAdvisorNeverWrote(supabase, conversationId, previous);
  }

  await insertSystemEvent(
    supabase,
    conversationId,
    byAgent.id,
    `${currentAssigneeName ?? "El agente"} fue desasignado de la conversación`
  );
}

export async function setAiEnabled(
  supabase: SupabaseClient,
  conversationId: string,
  agent: Agent,
  enabled: boolean
) {
  const { error } = await supabase
    .from("conversations")
    .update({ ai_enabled: enabled })
    .eq("id", conversationId);
  if (error) throw error;
  await insertSystemEvent(
    supabase,
    conversationId,
    agent.id,
    enabled
      ? `${agent.displayName} reactivó las respuestas automáticas de la IA`
      : `${agent.displayName} pausó la IA en esta conversación`
  );
}

export async function intervene(supabase: SupabaseClient, conversationId: string, agent: Agent) {
  // Puede haber un asesor previo DISTINTO (intervenir un chat que ya tenía
  // dueño): `previousAssignedAgentId` es a quien vuelve la compensación si
  // el apagado de la IA termina fallando, no siempre `null`.
  const previousAssignedAgentId = await readAssignedAgentId(supabase, conversationId);
  const { error } = await supabase
    .from("conversations")
    .update({ assigned_agent_id: agent.id })
    .eq("id", conversationId);
  if (error) throw error;
  await silenceAiForManualTakeover(supabase, conversationId, previousAssignedAgentId);
  await insertSystemEvent(
    supabase,
    conversationId,
    agent.id,
    `${agent.displayName} intervino la conversación`
  );
}

export interface ContactSaleDetails {
  displayName: string;
  cedulaType: CedulaType | null;
  cedulaNumber: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
  paymentProofUrl: string | null;
  /** Con qué pagó. Obligatorio al cerrar; después no se edita. */
  paymentMethod: PaymentMethod;
  /**
   * Número de la factura emitida en Saint, el sistema administrativo del
   * negocio (D9/D11, plan "Nada sin leer, un solo catálogo y la factura
   * Saint", 18/9/2026). Ojo con la colisión de nombres: NO es
   * `invoices.number` (el correlativo interno "SBK-000123") — son dos
   * numeraciones de dos sistemas distintos. Obligatorio desde el modal;
   * `orders.saint_invoice_number` es nullable en la base SOLO porque las
   * ventas cerradas antes del 18/9/2026 no lo tienen.
   */
  saintInvoiceNumber: string;
}

/**
 * Un renglón de la venta. El precio viene siempre del catálogo —de la
 * cotización que la IA le dio al cliente, o del inventario cuando el asesor
 * lo agrega— nunca de un número escrito a mano.
 */
export interface SaleLineItem {
  /** Clave del renglón: id de la cotización, o del producto si lo agregó el asesor. */
  id: string;
  origin: SaleItemOrigin;
  productId: string | null;
  description: string;
  unitPrice: number;
  quantity: number;
}

/** Resultado de cerrar la venta: `cartCleared: false` = la venta quedó cerrada pero el carrito no se pudo vaciar. */
export interface CloseSaleResult {
  cartCleared: boolean;
}

export async function closeSaleWithContactInfo(
  supabase: SupabaseClient,
  conversationId: string,
  contactId: string,
  agent: Agent,
  details: ContactSaleDetails,
  items: SaleLineItem[],
  bcvRate: number
): Promise<CloseSaleResult> {
  // El carrito no es uno de los nueve campos de `validateSaleDraft` (D11):
  // se valida aparte con `validateSaleCart`, la MISMA función que corre el
  // toast del modal. Corrección R2 (revisión `code-review high`, 19/9/2026):
  // antes de esto la regla vivía como un `if` suelto acá, sin compartir
  // función con el modal, y `itemCount` se le pasaba a `validateSaleDraft`
  // sin que esa función lo mirara nunca.
  const cartError = validateSaleCart(items.length);
  if (cartError) throw new Error(cartError);

  // Segunda barrera (D10): el modal ya corre `validateSaleDraft` antes de
  // llegar acá, pero esta función se puede llamar desde cualquier otro lado
  // (o desde un modal con un bug futuro), así que repite la MISMA validación
  // y lanza el primer mensaje que encuentre, en el orden de
  // `SALE_FIELD_LABELS`, antes de escribir una sola fila.
  //
  // `whatsappNumber` recibe un valor fijo no vacío a propósito: esta función
  // nunca recibe ni escribe el teléfono del contacto (es de solo lectura en
  // el modal) y su presencia ya la garantiza `contacts.phone_number not null
  // unique` — no hay nada que revalidar acá, y no hay de dónde sacar el
  // valor real sin cambiar la firma de la función por una regla que nunca
  // puede fallar en este punto.
  const draftErrors = validateSaleDraft({
    displayName: details.displayName,
    whatsappNumber: "(garantizado por contacts.phone_number)",
    cedulaType: details.cedulaType ?? "",
    cedulaNumber: details.cedulaNumber ?? "",
    state: details.state ?? "",
    city: details.city ?? "",
    address: details.address ?? "",
    paymentMethod: details.paymentMethod,
    saintInvoiceNumber: details.saintInvoiceNumber,
    paymentProofUrl: details.paymentProofUrl,
  } satisfies SaleDraft);
  const primerError = Object.values(draftErrors)[0];
  if (primerError) throw new Error(primerError);

  const totalAmount = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const saintInvoiceNumber = normalizeSaint(details.saintInvoiceNumber);

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .insert({
      contact_id: contactId,
      currency: "USD",
      total_amount: totalAmount,
      bcv_rate: bcvRate,
      saint_invoice_number: saintInvoiceNumber,
    })
    .select("id")
    .single();
  if (orderError || !order) throw orderError ?? new Error("No se pudo crear la orden de la venta.");

  const { error: itemsError } = await supabase.from("order_items").insert(
    items.map((item) => ({
      order_id: order.id,
      product_id: item.productId,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unitPrice,
    }))
  );
  if (itemsError) throw itemsError;

  const { error: contactError } = await supabase
    .from("contacts")
    .update({
      display_name: details.displayName,
      cedula_type: details.cedulaType,
      cedula_number: details.cedulaNumber,
      state: details.state,
      city: details.city,
      address: details.address,
    })
    .eq("id", contactId);
  if (contactError) throw contactError;

  const { error: conversationError } = await supabase
    .from("conversations")
    .update({
      deal_status: "won",
      deal_closed_at: new Date().toISOString(),
      deal_payment_proof_url: details.paymentProofUrl,
      deal_verified: false,
      deal_verified_at: null,
      deal_verified_by: null,
      deal_payment_method: details.paymentMethod,
      // Quién cerró, no quién tiene asignada la conversación: el hilo puede
      // reasignarse después, o puede cerrarlo el supervisor sobre uno ajeno.
      deal_closed_by: agent.id,
      order_id: order.id,
    })
    .eq("id", conversationId);
  if (conversationError) throw conversationError;

  // La venta ya está escrita: el carrito persistente de la conversación
  // (T8, 28/9/2026) se consumió con ella y se vacía, o reaparecería en el
  // próximo "Cerrar venta" de este chat y se cobraría dos veces. Si el
  // vaciado falla NO se revierte la venta (ya está cerrada y facturable): se
  // avisa con `cartCleared: false` para que el modal muestre un aviso y el
  // asesor quite los renglones a mano. Este archivo corre en el navegador, no
  // puede importar `lib/log.ts` (`server-only`): `console.error`.
  let cartCleared = true;
  try {
    const { error: cartError } = await supabase
      .from("conversation_cart_items")
      .delete()
      .eq("conversation_id", conversationId);
    if (cartError) throw cartError;
  } catch (cartErr) {
    cartCleared = false;
    console.error("carrito_no_vaciado_tras_venta", { conversationId, cartErr });
  }

  // El evento deja constancia de cuánto de la venta NO pasó por el chat.
  // order_items no distingue la procedencia de cada renglón, así que este
  // es el único rastro de que el asesor agregó algo a mano.
  const agregados = items.filter((item) => item.origin === "inventory").length;
  const detalleAgregados =
    agregados === 0
      ? ""
      : agregados === 1
        ? " (1 repuesto agregado por el asesor)"
        : ` (${agregados} repuestos agregados por el asesor)`;

  await insertSystemEvent(
    supabase,
    conversationId,
    agent.id,
    `Venta cerrada por ${agent.displayName} — $${totalAmount.toFixed(2)} · ${PAYMENT_METHOD_LABELS[details.paymentMethod]} · Factura Saint ${saintInvoiceNumber}${detalleAgregados}`
  );

  return { cartCleared };
}

// ---------------------------------------------------------------------------
// Carrito persistente de la conversación (T8, plan "Seba encuentra, no
// insiste, y el mostrador no deja a nadie esperando", 28/9/2026).
//
// Tabla `conversation_cart_items`: solo `product_id` y `quantity` (el precio
// es el vigente, D6). Un producto repetido SUMA unidades al mismo renglón.
// ---------------------------------------------------------------------------

const CART_QUANTITY_MESSAGE = "La cantidad tiene que ser un número entero de 1 o más.";
const CART_ITEM_GONE_MESSAGE = "Ese renglón ya no está en el carrito: otro asesor pudo haberlo quitado.";
/** Vueltas máximas del "leer, escribir si nada cambió". Sobra: dos asesores pisándose cuatro veces seguidas no ocurre. */
const CART_ADD_MAX_ATTEMPTS = 4;

const CART_PRICE_KIND_MESSAGE = "El precio del renglón tiene que ser de promoción o estándar.";

function assertCartQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error(CART_QUANTITY_MESSAGE);
}

/** 14/10/2026: la base tiene un CHECK, pero se rechaza antes de viajar para dar un mensaje legible. */
function assertCartPriceKind(priceKind: string): asserts priceKind is CartPriceKind {
  if (priceKind !== "promocion" && priceKind !== "estandar") throw new Error(CART_PRICE_KIND_MESSAGE);
}

export interface AddToCartInput {
  conversationId: string;
  productId: string;
  /** Unidades a sumar; 1 si no se dice. */
  quantity?: number;
  origin: SaleItemOrigin;
  /** Cotización de Seba de la que viene el renglón (solo `origin: "quote"`). */
  quoteId?: string | null;
  /** A qué precio se cobra el renglón (14/10/2026); "promocion" si no se dice. */
  priceKind?: CartPriceKind;
}

/**
 * Agrega un producto al carrito de la conversación. Si el producto YA está,
 * suma las unidades al mismo renglón (`unique (conversation_id,
 * product_id)`): repetir no duplica el renglón, y tocar «Agregar» dos veces
 * lleva dos unidades.
 *
 * 14/10/2026 (precio elegido): un repuesto sigue siendo UN renglón aunque el
 * asesor lo agregue a los dos precios. Si ya estaba con el OTRO precio, la
 * unidad se suma Y el renglón pasa al precio recién elegido (decisión del
 * operador: lo último que pidió el asesor manda); el UPDATE escribe
 * `quantity` y `price_kind` juntos bajo el mismo control optimista. Devuelve
 * `priceKindChanged` para que quien llama avise del cambio. Sin `priceKind` el
 * renglón existente conserva su precio.
 *
 * No hay un `upsert` que sume: PostgREST reemplaza con los valores nuevos, no
 * calcula `quantity + 1`. Una RPC lo haría en una sola sentencia, pero el plan
 * pidió no sumar otra función a la base para esto, así que la suma se hace
 * con CONCURRENCIA OPTIMISTA: se lee la cantidad, y el UPDATE lleva
 * `.eq("quantity", <la que leí>)` — si otro asesor la cambió entre las dos
 * cosas, afecta 0 filas y se vuelve a leer en vez de pisar su cambio. Si dos
 * asesores crean el mismo renglón a la vez, el segundo INSERT falla con 23505
 * y también reintenta (ahora encontrando el renglón, para sumarle).
 */
export async function addToCart(
  supabase: SupabaseClient,
  input: AddToCartInput
): Promise<{ priceKindChanged: boolean }> {
  const quantity = input.quantity ?? 1;
  assertCartQuantity(quantity);
  // Sin `priceKind` no se opina sobre el precio: un renglón NUEVO entra en
  // promoción (default de la base, mandado explícito) y uno existente conserva
  // el que tenía — así agregar una cotización de Seba (que no elige precio) no
  // le quita el estándar a un renglón que el asesor ya había puesto así.
  const requestedPriceKind = input.priceKind;
  if (requestedPriceKind !== undefined) assertCartPriceKind(requestedPriceKind);

  for (let attempt = 0; attempt < CART_ADD_MAX_ATTEMPTS; attempt += 1) {
    const { data: existing, error: readError } = await supabase
      .from("conversation_cart_items")
      .select("id, quantity, price_kind")
      .eq("conversation_id", input.conversationId)
      .eq("product_id", input.productId)
      .maybeSingle();
    if (readError) throw readError;

    if (existing) {
      // Se anota ANTES de escribir: es lo que había cuando el asesor pidió agregar.
      const previousPriceKind = existing.price_kind;
      const { data: updated, error: updateError } = await supabase
        .from("conversation_cart_items")
        .update(
          requestedPriceKind === undefined
            ? { quantity: existing.quantity + quantity }
            : { quantity: existing.quantity + quantity, price_kind: requestedPriceKind }
        )
        .eq("id", existing.id)
        .eq("quantity", existing.quantity)
        .select("id");
      if (updateError) throw updateError;
      if (updated && updated.length > 0) {
        return { priceKindChanged: requestedPriceKind !== undefined && previousPriceKind !== requestedPriceKind };
      }
      // 0 filas: otro asesor cambió (o quitó) el renglón desde que lo leí.
      continue;
    }

    const { error: insertError } = await supabase.from("conversation_cart_items").insert({
      conversation_id: input.conversationId,
      product_id: input.productId,
      quantity,
      origin: input.origin,
      quote_id: input.quoteId ?? null,
      price_kind: requestedPriceKind ?? "promocion",
    });
    if (!insertError) return { priceKindChanged: false };
    // 23505: otro asesor creó el mismo renglón entre mi lectura y mi INSERT.
    if (insertError.code !== "23505") throw insertError;
  }

  throw new Error("No se pudo agregar al carrito: otro asesor lo estaba cambiando a la vez. Inténtalo de nuevo.");
}

/**
 * «Agregar cotizaciones de Seba»: un renglón por producto cotizado (la
 * cotización más reciente de cada uno — `quotes` viene de la más nueva a la
 * más vieja, `fetchConversationQuotes`), de a una unidad. NO suma a lo que ya
 * estaba en el carrito: es `on conflict do nothing`, así que tocar el botón
 * dos veces no duplica cantidades, y si otro asesor agregó uno a la vez no
 * falla el lote entero. Se saltan las cotizaciones de un producto que ya no
 * existe (`productId: null`). Devuelve cuántos renglones nuevos entraron.
 */
export async function addQuotesToCart(
  supabase: SupabaseClient,
  conversationId: string,
  quotes: ConversationQuote[]
): Promise<number> {
  const seen = new Set<string>();
  const rows: {
    conversation_id: string;
    product_id: string;
    quantity: number;
    origin: SaleItemOrigin;
    quote_id: string;
  }[] = [];
  for (const quote of quotes) {
    if (!quote.productId || seen.has(quote.productId)) continue;
    seen.add(quote.productId);
    rows.push({
      conversation_id: conversationId,
      product_id: quote.productId,
      quantity: 1,
      origin: "quote",
      quote_id: quote.id,
    });
  }
  if (rows.length === 0) return 0;

  const { data, error } = await supabase
    .from("conversation_cart_items")
    .upsert(rows, { onConflict: "conversation_id,product_id", ignoreDuplicates: true })
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
}

/** Fija la cantidad de un renglón. Lanza si el renglón ya no existe (lo quitó otro asesor). */
export async function setCartQuantity(supabase: SupabaseClient, itemId: string, quantity: number): Promise<void> {
  assertCartQuantity(quantity);
  const { data, error } = await supabase
    .from("conversation_cart_items")
    .update({ quantity })
    .eq("id", itemId)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data, CART_ITEM_GONE_MESSAGE);
}

/**
 * Cambia a qué precio se cobra un renglón (14/10/2026): promoción o estándar
 * (promoción + envío MRW). Solo escribe `price_kind`; el monto nunca se guarda
 * (D6), se calcula al mirar y al facturar. Lanza si el renglón ya no existe.
 */
export async function setCartPriceKind(
  supabase: SupabaseClient,
  itemId: string,
  priceKind: CartPriceKind
): Promise<void> {
  assertCartPriceKind(priceKind);
  const { data, error } = await supabase
    .from("conversation_cart_items")
    .update({ price_kind: priceKind })
    .eq("id", itemId)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data, CART_ITEM_GONE_MESSAGE);
}

/** Quita un renglón del carrito. Lanza si ya no estaba (o si la base ignoró el borrado). */
export async function removeFromCart(supabase: SupabaseClient, itemId: string): Promise<void> {
  const { data, error } = await supabase
    .from("conversation_cart_items")
    .delete()
    .eq("id", itemId)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data, CART_ITEM_GONE_MESSAGE);
}

/**
 * Vacía el carrito entero de una conversación (6/11/2026, pedido del cliente: «borrar
 * carrito en general» desde el panel del chat). Devuelve cuántos renglones borró.
 * 0 NO es error: otro asesor pudo vaciarlo un instante antes (el carrito es compartido
 * en vivo). Lanza el error de PostgREST si la base lo rechaza.
 */
export async function clearCart(supabase: SupabaseClient, conversationId: string): Promise<number> {
  if (!conversationId) throw new Error("Falta la conversación del carrito.");
  const { data, error } = await supabase
    .from("conversation_cart_items")
    .delete()
    .eq("conversation_id", conversationId)
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
}

export async function verifySale(supabase: SupabaseClient, conversationId: string, agent: Agent) {
  const { error } = await supabase
    .from("conversations")
    .update({ deal_verified: true, deal_verified_at: new Date().toISOString(), deal_verified_by: agent.id })
    .eq("id", conversationId);
  if (error) throw error;
  await insertSystemEvent(supabase, conversationId, agent.id, `${agent.displayName} verificó el comprobante de pago`);
}

export async function returnSale(supabase: SupabaseClient, conversationId: string, agent: Agent) {
  const { error } = await supabase
    .from("conversations")
    .update({ deal_status: "returned" })
    .eq("id", conversationId);
  if (error) throw error;
  await insertSystemEvent(supabase, conversationId, agent.id, `${agent.displayName} registró una devolución sobre esta venta`);
}

/** "Elimina" la venta: la saca del feed de Ventas sin borrar la conversación ni su historial. */
export async function deleteSale(supabase: SupabaseClient, conversationId: string, agent: Agent) {
  const { error } = await supabase
    .from("conversations")
    .update({
      deal_status: "none",
      deal_closed_at: null,
      deal_payment_proof_url: null,
      deal_verified: false,
      deal_verified_at: null,
      deal_verified_by: null,
      deal_payment_method: null,
      deal_closed_by: null,
    })
    .eq("id", conversationId);
  if (error) throw error;
  await insertSystemEvent(supabase, conversationId, agent.id, `${agent.displayName} eliminó el registro de esta venta`);
}

export async function addTagToContact(supabase: SupabaseClient, contactId: string, tagId: string) {
  const { error } = await supabase.from("contact_tags").insert({ contact_id: contactId, tag_id: tagId });
  if (error) throw error;
}

export async function removeTagFromContact(supabase: SupabaseClient, contactId: string, tagId: string) {
  const { error } = await supabase
    .from("contact_tags")
    .delete()
    .eq("contact_id", contactId)
    .eq("tag_id", tagId);
  if (error) throw error;
}

export async function addNote(supabase: SupabaseClient, contactId: string, agent: Agent, content: string) {
  const { error } = await supabase.from("notes").insert({
    contact_id: contactId,
    agent_id: agent.id,
    content,
  });
  if (error) throw error;
}

export async function updateNote(supabase: SupabaseClient, noteId: string, content: string) {
  const { data, error } = await supabase.from("notes").update({ content }).eq("id", noteId).select("id");
  if (error) throw error;
  assertRowsAffected(data, ONLY_AUTHOR_NOTE_MESSAGE);
}

export async function deleteNote(supabase: SupabaseClient, noteId: string) {
  const { data, error } = await supabase.from("notes").delete().eq("id", noteId).select("id");
  if (error) throw error;
  assertRowsAffected(data, ONLY_AUTHOR_NOTE_MESSAGE);
}

export async function createTag(supabase: SupabaseClient, label: string, color: TagColor) {
  const { error } = await supabase.from("tags").insert({ label, color });
  if (error) throw error;
}

export async function updateTag(
  supabase: SupabaseClient,
  tagId: string,
  label: string,
  color: TagColor
) {
  const { error } = await supabase.from("tags").update({ label, color }).eq("id", tagId);
  if (error) throw error;
}

export async function deleteTag(supabase: SupabaseClient, tagId: string) {
  const { error } = await supabase.from("tags").delete().eq("id", tagId);
  if (error) throw error;
}

export async function setAiGloballyEnabled(supabase: SupabaseClient, agent: Agent, enabled: boolean) {
  const { data, error } = await supabase
    .from("agent_settings")
    .update({ ai_globally_enabled: enabled, updated_by: agent.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/** `null` quita el tope. RLS deja escribir agent_settings solo a supervisor/admin. */
export async function setDailySpendCap(supabase: SupabaseClient, agent: Agent, capUsd: number | null) {
  const { data, error } = await supabase
    .from("agent_settings")
    .update({ daily_spend_cap_usd: capUsd, updated_by: agent.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/**
 * Cambia la meta diaria de un canal desde `dia` en adelante (plan "Paneles",
 * 13/11/2026). `metas_venta` guarda HISTORIA: cada fila vale desde su
 * `vigente_desde` hasta que otra posterior la reemplaza, así que escribir la
 * de hoy no reescribe el avance de ayer; si ya existe una fila de ese mismo
 * día, se sobrescribe (misma clave `canal, vigente_desde`).
 *
 * Solo supervisor/admin en RLS (insert y update). Un `agent` recibe 42501 en
 * el insert del upsert; si alguna vez la política ignora la escritura sin
 * error, `assertRowsAffected` lo convierte en el mensaje de siempre.
 *
 * El monto se valida ANTES de escribir (la tabla tiene `check (monto_usd > 0)`,
 * pero un error de constraint en el toast no le dice nada al supervisor).
 */
export async function guardarMetaVenta(
  supabase: SupabaseClient,
  canal: "online" | "tienda",
  montoUsd: number,
  dia: string
): Promise<void> {
  if (!Number.isFinite(montoUsd) || montoUsd <= 0) {
    throw new Error("La meta tiene que ser un monto en dólares mayor que cero.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) {
    throw new Error("El día de la meta tiene que venir como AAAA-MM-DD.");
  }

  const { data, error } = await supabase
    .from("metas_venta")
    .upsert(
      { canal, vigente_desde: dia, monto_usd: Math.round(montoUsd * 100) / 100 },
      { onConflict: "canal,vigente_desde" }
    )
    .select("canal");
  if (error) throw error;
  assertRowsAffected(data);
}

/**
 * Interruptor "Reasignar si el asesor tarda" (T10b-5, plan "Seba encuentra…",
 * 29/9/2026, columnas de la migración 20260929020000). Solo supervisor/admin
 * en RLS (`agent_settings_update`).
 *
 * ENCENDER escribe `demora_activa = true` Y `demora_activa_desde = now()`: es
 * el corte del backlog —el cron de demora ignora todo episodio anterior a
 * esa fecha, para que al encender no dispare de golpe sobre los casos que
 * llevaban horas esperando—. Sin la segunda columna el corte quedaría en la
 * fecha de una encendida anterior (o `null`) y el backlog sí dispararía.
 *
 * APAGAR escribe solo `demora_activa = false` y CONSERVA `demora_activa_desde`:
 * deja constancia de cuándo estuvo encendida por última vez, no cuesta nada
 * y no hay riesgo, porque el cron mira `demora_activa` primero y al volver a
 * encender la fecha se renueva. Devuelve la fecha escrita al encender (para
 * que la pantalla la muestre sin releer la fila) y `null` al apagar.
 */
export async function setDemoraActiva(
  supabase: SupabaseClient,
  agent: Agent,
  activa: boolean
): Promise<string | null> {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("agent_settings")
    .update({
      demora_activa: activa,
      ...(activa ? { demora_activa_desde: now } : {}),
      updated_by: agent.id,
      updated_at: now,
    })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
  return activa ? now : null;
}

/**
 * Guarda el horario de atención (B5, "El reloj dice la verdad", 5/9/2026).
 * El panel ya valida el borrador con `validateDraft` antes de llamar acá; RLS
 * deja escribir `agent_settings` solo a supervisor/admin, igual que el tope
 * de gasto.
 */
export async function updateBusinessHours(supabase: SupabaseClient, agent: Agent, hours: BusinessHours) {
  const { data, error } = await supabase
    .from("agent_settings")
    .update({ business_hours: hours, updated_by: agent.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/**
 * Reglas de las fotos de una respuesta rápida (14/10/2026), las mismas del
 * CHECK de la base (máx. 10, rutas `quick-replies/…` sin `..`) más una que la
 * base no puede saber: sin fotos el texto sigue siendo obligatorio, con al
 * menos una el texto puede ir vacío (una respuesta de solo fotos). Se valida
 * ANTES de tocar la base para que el asesor lea un mensaje claro y no un 23514.
 */
function assertQuickReplyContent(content: string, mediaPaths: string[]) {
  if (mediaPaths.length > QUICK_REPLY_MAX_PHOTOS) {
    throw new Error(`Máximo ${QUICK_REPLY_MAX_PHOTOS} fotos por respuesta rápida.`);
  }
  if (!mediaPaths.every(isQuickReplyPath)) {
    throw new Error("Una de las fotos tiene una ruta inválida.");
  }
  if (!content.trim() && mediaPaths.length === 0) {
    throw new Error("Escribe el mensaje o agrega al menos una foto.");
  }
}

/**
 * `ownerId` (T5b, "La ronda del cliente", 30/9/2026): `null` = compartido (lo
 * ven todos los asesores, como hasta hoy); un id = personal, solo ese asesor.
 * Un INSERT con el `owner_id` de OTRO asesor lo rechaza la RLS con 42501, así
 * que no hace falta verificar filas acá.
 *
 * `mediaPaths` (14/10/2026): rutas de fotos ya subidas con
 * `uploadQuickReplyPhoto`. Una respuesta puede ser solo fotos (`content` vacío).
 */
export async function createQuickReply(
  supabase: SupabaseClient,
  label: string,
  content: string,
  ownerId: string | null = null,
  mediaPaths: string[] = []
) {
  assertQuickReplyContent(content, mediaPaths);
  const { error } = await supabase
    .from("quick_replies")
    .insert({ label, content: content.trim(), owner_id: ownerId, media_paths: mediaPaths });
  if (error) throw error;
}

/**
 * No toca `owner_id`: editar no convierte un mensaje personal en compartido ni
 * al revés (la política de UPDATE también lo impide con su `with check`). Bajo
 * RLS, editar el mensaje personal de otro asesor, o uno ya borrado, afecta 0
 * filas SIN error: `.select("id")` + `assertRowsAffected` lo vuelve un error
 * visible en vez de un "guardado" falso (T7, 28/9/2026, mismo mecanismo).
 *
 * `mediaPaths` es OBLIGATORIO (14/10/2026) y reemplaza la lista entera: un
 * valor por omisión de `[]` borraría las fotos de una respuesta en silencio si
 * un llamador futuro se olvidara de pasarlo.
 */
export async function updateQuickReply(
  supabase: SupabaseClient,
  id: string,
  label: string,
  content: string,
  mediaPaths: string[]
) {
  assertQuickReplyContent(content, mediaPaths);
  const { data, error } = await supabase
    .from("quick_replies")
    .update({ label, content: content.trim(), media_paths: mediaPaths })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data, QUICK_REPLY_NOT_YOURS_MESSAGE);
}

/**
 * Sube UNA foto de una respuesta rápida al bucket privado y devuelve su ruta
 * (`quick-replies/<uuid>.jpg|png`), la que va en `media_paths`. Valida tipo y
 * peso aquí también (no solo en el modal): Meta solo acepta JPEG/PNG de hasta
 * 5 MB como `image`, y descubrirlo cuando el cliente no recibe la foto es tarde.
 *
 * Las fotos NUNCA se borran del bucket (ni al quitarlas de la respuesta ni al
 * borrar la respuesta): un mensaje ya enviado guarda `media_url` apuntando a
 * esta misma ruta y borrarla dejaría la burbuja con una imagen rota.
 */
export async function uploadQuickReplyPhoto(supabase: SupabaseClient, file: File): Promise<string> {
  const rejection = validateQuickReplyPhotos(0, [file]);
  if (rejection) throw new Error(rejection);
  const path = quickReplyPhotoPath(file.type);
  const { error } = await supabase.storage.from(MEDIA_BUCKET).upload(path, file, { contentType: file.type });
  if (error) throw error;
  return path;
}

/** `deleteQuickReply` NO toca storage: ver `uploadQuickReplyPhoto`. */
export async function deleteQuickReply(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase.from("quick_replies").delete().eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data, QUICK_REPLY_NOT_YOURS_MESSAGE);
}

/**
 * Anota que un asesor envió mensajes rápidos (T8, plan "Presupuestos y
 * mensajes rápidos", 21/10/2026, decisión D8): una fila en `quick_reply_uses`
 * por mensaje distinto, para el ranking «Más usados» del modal.
 *
 * `agent_id` NO se manda: la base lo pone (`default auth.uid()`) y la política
 * de insert exige que sea el de quien escribe. Sin ids no toca la base. Un
 * INSERT que la RLS rechaza lanza 42501 por sí solo, así que no necesita
 * `assertRowsAffected`. El composer lo llama sin esperarlo: registrar un uso
 * nunca puede retrasar ni tumbar el envío del mensaje.
 */
export async function registrarUsoMensajesRapidos(
  supabase: SupabaseClient,
  quickReplyIds: string[],
  conversationId: string | null
): Promise<void> {
  const ids = [...new Set(quickReplyIds)];
  if (ids.length === 0) return;
  const { error } = await supabase
    .from("quick_reply_uses")
    .insert(ids.map((quick_reply_id) => ({ quick_reply_id, conversation_id: conversationId })));
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Escenarios de la IA (respuestas predeterminadas). RLS solo deja escribir a
// supervisores y admins: esto es lo que la IA le dice sola a los clientes.
// ---------------------------------------------------------------------------

/**
 * Campos editables de un escenario. `id` e `isActive` se manejan aparte.
 *
 * Las etiquetas entran como ids y no como `Tag[]`: la relación guarda ids, y
 * pedirle al formulario que arrastre el nombre y el color de vuelta solo
 * abriría la puerta a guardar un nombre que ya no es el de esa etiqueta.
 */
export type PlaybookDraft = Omit<Playbook, "id" | "isActive" | "tags"> & { tagIds: string[] };

/**
 * El 26-27/8/2026 la IA se presentó 60 veces como "asistente automatizado":
 * la prohibición vivía solo en el guion y el modelo la rompió igual. Los
 * escenarios son la ÚNICA otra vía —aparte del modelo— por la que sale texto
 * al cliente sin pasar por la guarda en caliente de `agent.ts` (los escribe
 * el supervisor, se envían tal cual), así que la cerradura tiene que estar
 * en la puerta de entrada: acá, antes de tocar la base.
 */
export class PlaybookIdentityError extends Error {
  readonly match: IdentityMatch;
  name = "PlaybookIdentityError";

  constructor(match: IdentityMatch) {
    super(
      match.categoria === "automatizacion"
        ? `El texto describe a la tienda como automatizada: «${match.fragmento}»`
        : `El texto describe a la tienda como una persona concreta: «${match.fragmento}»`
    );
    this.match = match;
  }
}

function assertPlaybookIdentity(draft: PlaybookDraft) {
  const match = revealsIdentity(draft.responseText);
  if (match) throw new PlaybookIdentityError(match);
}

function playbookRow(draft: PlaybookDraft) {
  return {
    name: draft.name,
    trigger_description: draft.triggerDescription,
    response_text: draft.responseText,
    attachment_url: draft.attachmentUrl,
    attachment_type: draft.attachmentType,
    after_send: draft.afterSend,
    // T4, plan "El catálogo configurado sale siempre" (21/9/2026): la cuarta
    // condición de "el repuesto manda" (columna `cede_al_inventario`, T1)
    // viaja igual que cualquier otro campo del borrador, en insert y update.
    cede_al_inventario: draft.cedeAlInventario,
    // T5, plan "Seba encuentra, no insiste..." (28/9/2026, D7): permiso para
    // salir mientras el cliente espera al asesor (columna
    // `disponible_en_espera`, migración 20260928030000).
    disponible_en_espera: draft.disponibleEnEspera,
  };
}

/**
 * Deja la relación de etiquetas igual a la del borrador, quitando lo que
 * sobra y agregando lo que falta.
 *
 * El atajo obvio —borrar todas e insertarlas de nuevo— deja una ventana en la
 * que el escenario no tiene ninguna, y si el insert falla ahí se queda: un
 * escenario que responde sin etiquetar y nadie se entera hasta leer un caso
 * mal clasificado. Calcular la diferencia no toca las filas que se quedan.
 */
async function syncPlaybookTags(supabase: SupabaseClient, playbookId: string, tagIds: string[]) {
  const { data, error: readError } = await supabase
    .from("ai_playbook_tags")
    .select("tag_id")
    .eq("playbook_id", playbookId);
  if (readError) throw readError;

  const actuales = new Set((data ?? []).map((row) => row.tag_id as string));
  const pedidas = new Set(tagIds);

  const sobran = [...actuales].filter((tagId) => !pedidas.has(tagId));
  if (sobran.length > 0) {
    const { data: borradas, error } = await supabase
      .from("ai_playbook_tags")
      .delete()
      .eq("playbook_id", playbookId)
      .in("tag_id", sobran)
      .select("tag_id");
    if (error) throw error;
    assertRowsAffected(borradas);
  }

  const faltan = tagIds.filter((tagId) => !actuales.has(tagId));
  if (faltan.length > 0) {
    const { error } = await supabase
      .from("ai_playbook_tags")
      .insert(faltan.map((tagId) => ({ playbook_id: playbookId, tag_id: tagId })));
    if (error) throw error;
  }
}

export async function createPlaybook(supabase: SupabaseClient, draft: PlaybookDraft) {
  assertPlaybookIdentity(draft);
  const { data, error } = await supabase
    .from("ai_playbooks")
    .insert(playbookRow(draft))
    .select("id")
    .single();
  if (error) throw error;
  await syncPlaybookTags(supabase, data.id as string, draft.tagIds);
}

export async function updatePlaybook(supabase: SupabaseClient, id: string, draft: PlaybookDraft) {
  assertPlaybookIdentity(draft);
  const { data, error } = await supabase.from("ai_playbooks").update(playbookRow(draft)).eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data);
  await syncPlaybookTags(supabase, id, draft.tagIds);
}

export async function deletePlaybook(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase.from("ai_playbooks").delete().eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/** Apagar un escenario lo saca del reconocimiento sin perder el texto. */
export async function setPlaybookActive(supabase: SupabaseClient, id: string, isActive: boolean) {
  const { data, error } = await supabase.from("ai_playbooks").update({ is_active: isActive }).eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

// ---------------------------------------------------------------------------
// "Lecciones de Seba" (T5, plan "Seba atiende el mostrador", 18/9/2026,
// requisito 7 del cliente): correcciones y notas cortas que un asesor le
// escribe a la IA desde el chat — "Enseñar a Seba…" — sin tocar código. Ver
// `public.ai_lessons` (supabase/migrations/20260917020000_ai_lessons.sql).
// ---------------------------------------------------------------------------

/** Tope del extracto del mensaje citado: es solo contexto para la lista del panel, no hace falta el texto completo. */
const LESSON_EXCERPT_MAX_CHARS = 80;

/** Campos que llegan del formulario/menú "Enseñar a Seba…"; `id`, `isActive`, `createdBy`, `authorName` y las fechas los pone la base. */
export type LessonDraft = Pick<
  AiLesson,
  "scope" | "kind" | "content" | "synonymFrom" | "synonymTo" | "messageId" | "messageExcerpt" | "conversationId" | "contactId"
>;

/**
 * Mismo patrón que `PlaybookIdentityError`: una lección es OTRA vía por la
 * que texto escrito por un humano llega al modelo (como instrucción, no
 * como respuesta directa al cliente, pero igual de capaz de colarle a Seba
 * una autodescripción prohibida si el asesor la escribe sin querer). La
 * cerradura va en la puerta de entrada, antes de tocar la base.
 */
export class LessonIdentityError extends Error {
  readonly match: IdentityMatch;
  name = "LessonIdentityError";

  constructor(match: IdentityMatch) {
    super(
      match.categoria === "automatizacion"
        ? `La lección describe a Seba como automatizado: «${match.fragmento}»`
        : `La lección describe a Seba como una persona concreta: «${match.fragmento}»`
    );
    this.match = match;
  }
}

function assertLessonIdentity(draft: LessonDraft) {
  const match = revealsIdentity(draft.content);
  if (match) throw new LessonIdentityError(match);
}

function lessonRow(draft: LessonDraft, createdBy: string) {
  return {
    scope: draft.scope,
    kind: draft.kind,
    content: draft.content,
    synonym_from: draft.synonymFrom,
    synonym_to: draft.synonymTo,
    message_id: draft.messageId,
    // Recortado acá y no solo confiado al CHECK de la base
    // (`ai_lessons_message_excerpt_length`, tope 200): el extracto es solo
    // contexto de dónde salió la lección, no el contenido en sí — no hace
    // falta guardar más de lo que la lista del panel va a mostrar.
    message_excerpt: draft.messageExcerpt ? draft.messageExcerpt.slice(0, LESSON_EXCERPT_MAX_CHARS) : draft.messageExcerpt,
    conversation_id: draft.conversationId,
    contact_id: draft.contactId,
    created_by: createdBy,
  };
}

export async function createLesson(supabase: SupabaseClient, agent: Agent, draft: LessonDraft) {
  assertLessonIdentity(draft);
  const { error } = await supabase.from("ai_lessons").insert(lessonRow(draft, agent.id));
  if (error) throw error;
}

/** `false` la saca del prompt del turno sin perder el texto ni el historial — mismo criterio que `setPlaybookActive`. */
export async function setLessonActive(supabase: SupabaseClient, id: string, isActive: boolean) {
  const { data, error } = await supabase.from("ai_lessons").update({ is_active: isActive }).eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data, ONLY_AUTHOR_LESSON_MESSAGE);
}

export async function deleteLesson(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase.from("ai_lessons").delete().eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data, ONLY_AUTHOR_LESSON_MESSAGE);
}

/**
 * «No corregir esta palabra» (T9 de A2, decisión D5 del plan "Seba no cotiza
 * lo que no es", 30/9/2026): una lección GLOBAL `kind = 'no_corregir'` que
 * el corrector de tipeos suma a sus palabras protegidas (`corregirTerminos`).
 * La palabra va en `synonym_from`, en minúsculas; `synonym_to` es `null` y el
 * alcance siempre global — el CHECK `ai_lessons_no_corregir_requires_word`
 * (migración 20260930050000) lo exige. El caso que la motivó: "pareja" se
 * corregía a "para" y Seba buscaba lo que el cliente nunca pidió.
 *
 * Pide la fila insertada (`.select("id")`) y la pasa por `assertRowsAffected`:
 * un INSERT que la base no escribió no puede pasar por guardado. Si la
 * palabra ya estaba protegida y activa NO se duplica: eso lo decide el
 * llamador (que ya tiene la lista de lecciones y no ofrece el botón).
 */
export async function protectWordFromCorrection(supabase: SupabaseClient, agent: Agent, word: string) {
  const palabra = word.trim().toLowerCase().slice(0, 100);
  if (!palabra) throw new Error("La palabra a proteger está vacía.");

  const { data, error } = await supabase
    .from("ai_lessons")
    .insert({
      scope: "global",
      kind: "no_corregir",
      content: `No corregir «${palabra}»`,
      synonym_from: palabra,
      synonym_to: null,
      created_by: agent.id,
    })
    .select("id");
  if (error) throw error;
  assertRowsAffected(data, ONLY_AUTHOR_LESSON_MESSAGE);
}

// ---------------------------------------------------------------------------
// Interruptores de herramientas del agente. RLS solo deja escribir a
// supervisores y admins; las filas las siembran las migraciones, no la app.
// ---------------------------------------------------------------------------

export async function setAgentToolEnabled(supabase: SupabaseClient, agent: Agent, key: string, enabled: boolean) {
  const { data, error } = await supabase
    .from("agent_tools")
    .update({ is_enabled: enabled, updated_by: agent.id })
    .eq("key", key)
    .select("key");
  if (error) throw error;
  assertRowsAffected(data);
}

// ---------------------------------------------------------------------------
// Biblioteca de conocimiento de la IA. RLS solo deja escribir a supervisores
// y admins: es la información con la que la IA redacta frente a clientes.
// ---------------------------------------------------------------------------

export async function createKnowledgeCategory(supabase: SupabaseClient, name: string, description: string | null) {
  const { error } = await supabase.from("knowledge_categories").insert({ name, description });
  if (error) throw error;
}

/** Borra también sus entradas (on delete cascade): quien la borra ve la advertencia en el panel. */
export async function deleteKnowledgeCategory(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase.from("knowledge_categories").delete().eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/** Campos editables de una entrada. `id` e `isActive` se manejan aparte. */
export interface KnowledgeEntryDraft {
  categoryId: string;
  title: string;
  content: string;
  sourceFilename: string | null;
}

function knowledgeEntryRow(draft: KnowledgeEntryDraft, agent: Agent) {
  return {
    category_id: draft.categoryId,
    title: draft.title,
    content: draft.content,
    source_filename: draft.sourceFilename,
    updated_by: agent.id,
  };
}

export async function createKnowledgeEntry(supabase: SupabaseClient, agent: Agent, draft: KnowledgeEntryDraft) {
  const { error } = await supabase.from("knowledge_entries").insert(knowledgeEntryRow(draft, agent));
  if (error) throw error;
}

export async function updateKnowledgeEntry(
  supabase: SupabaseClient,
  agent: Agent,
  id: string,
  draft: KnowledgeEntryDraft
) {
  const { data, error } = await supabase
    .from("knowledge_entries")
    .update(knowledgeEntryRow(draft, agent))
    .eq("id", id)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/** Apagar una entrada la esconde de la IA sin perder el texto. */
export async function setKnowledgeEntryActive(supabase: SupabaseClient, id: string, isActive: boolean) {
  const { data, error } = await supabase
    .from("knowledge_entries")
    .update({ is_active: isActive })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

export async function deleteKnowledgeEntry(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase.from("knowledge_entries").delete().eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/**
 * Este comentario prometía que `is_active` cortaba la entrada al CRM (login,
 * páginas, envío de mensajes). Eso lo eliminó la migración
 * 20260825040000_agent_switch_only_gates_ai.sql (25/8/2026): `is_agent()` ya
 * no exige `is_active` y el trigger `no_self_deactivation` no existe.
 * Apagado o no, el asesor sigue entrando al CRM y trabajando.
 *
 * Hoy el interruptor solo hace dos cosas: saca al agente del reparto
 * automático de la IA (`claimNextAvailableAgent`, que filtra
 * `is_active = true`) y lo saca de la lista de asesores del panel de inicio
 * (`fetchAgents`). Sacar a alguien de verdad de la operación es borrar o
 * banear su cuenta en auth, no este interruptor.
 */
export async function setAgentActive(supabase: SupabaseClient, agentId: string, isActive: boolean) {
  const { data, error } = await supabase.from("agents").update({ is_active: isActive }).eq("id", agentId).select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

export async function createAgentSuggestion(supabase: SupabaseClient, agent: Agent, content: string) {
  const { error } = await supabase.from("agent_suggestions").insert({ agent_id: agent.id, content });
  if (error) throw error;
}

export async function markSuggestionReviewed(supabase: SupabaseClient, suggestionId: string, reviewer: Agent) {
  const { data, error } = await supabase
    .from("agent_suggestions")
    .update({ status: "reviewed", reviewed_at: new Date().toISOString(), reviewed_by: reviewer.id })
    .eq("id", suggestionId)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

export async function updateModelPricing(
  supabase: SupabaseClient,
  model: string,
  inputPricePerMillion: number,
  outputPricePerMillion: number,
  agent: Agent
) {
  // Un upsert bajo RLS SÍ lanza 42501 (el INSERT propuesto también pasa por
  // `with check`), a diferencia del UPDATE puro; se pide la fila igual por
  // uniformidad y para no depender de ese detalle de Postgres.
  const { data, error } = await supabase
    .from("model_pricing")
    .upsert({
      model,
      input_price_per_million: inputPricePerMillion,
      output_price_per_million: outputPricePerMillion,
      updated_at: new Date().toISOString(),
      updated_by: agent.id,
    })
    .select("model");
  if (error) throw error;
  assertRowsAffected(data);
}

// ---------------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------------

/**
 * Datos de la persona, editables desde la ficha del cliente.
 *
 * Son las mismas columnas que llena el cierre de venta; la diferencia es que
 * acá se corrigen sin tener que cerrar una venta de nuevo. El comprobante de
 * pago NO está: ese pertenece a la venta, no al perfil.
 */
export interface ContactProfileEdit {
  displayName: string | null;
  cedulaType: CedulaType | null;
  cedulaNumber: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
}

/** Deja el campo en null cuando queda vacío: "" y null significan lo mismo acá, y null es lo que ya guarda el resto del CRM. */
function orNull(value: string | null): string | null {
  const text = value?.trim() ?? "";
  return text ? text : null;
}

export async function updateContactProfile(
  supabase: SupabaseClient,
  contactId: string,
  edit: ContactProfileEdit
) {
  const { error } = await supabase
    .from("contacts")
    .update({
      display_name: orNull(edit.displayName),
      cedula_type: edit.cedulaType,
      cedula_number: orNull(edit.cedulaNumber),
      state: orNull(edit.state),
      city: orNull(edit.city),
      address: orNull(edit.address),
      updated_at: new Date().toISOString(),
    })
    .eq("id", contactId);

  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Inventario
//
// Desde el 25/9/2026 (T2, plan "El inventario llega de Saint y no se toca a
// mano", migración 20260925010000) Saint es el único dueño de nombre,
// precio, existencia e `is_active` de `products`: los copia
// `saint.sync_products()` cada minuto y la base tiene un candado (grants +
// trigger `security invoker`) que impide que la app los escriba. El peso es
// el ÚNICO dato del inventario que se sigue editando desde el CRM —Saint no
// lo trae— y queda auditado en `product_weight_audit` por un segundo
// trigger. `updateProductStock` y `setProductActive` se borraron ese día:
// escribir `stock_quantity`/`is_active` desde acá ya no tiene efecto (el
// trigger lo revertiría) y, apenas el VPS complete el revoke pendiente,
// directamente fallaría por falta de permiso.
// ---------------------------------------------------------------------------

/**
 * Peso en kilos para el envío (T4, "Seis frentes del buzón", 8/9/2026).
 *
 * `weightKg: null` es un guardado válido: vuelve a dejar el repuesto "sin
 * cargar", el mismo estado en el que nace un producto nuevo. Cashea exige el
 * peso para calcular si el envío sale gratis; la IA no lo lee (fuera de
 * alcance de esta tarea).
 *
 * El payload manda SOLO `weight_kg`, sin `updated_at` (T2, "El inventario
 * llega de Saint y no se toca a mano", 25/9/2026): el trigger de la base
 * fuerza `updated_at` a su valor viejo cuando escribe un asesor —mandarlo acá
 * no lograba nada— y el VPS va a revocar el `grant update (updated_at)` a
 * `authenticated` después de desplegar esta corrida, así que mandarlo
 * rompería el UPDATE entero por falta de permiso sobre esa columna.
 *
 * `updateProductPrice` —el mismo patrón, sobre `price`— se borró el
 * 19/9/2026 ("El precio se lee en bolívares"): el precio dejó de editarse
 * desde el CRM, llega de `products` cargada por fuera (D2 del plan).
 */
export async function updateProductWeight(supabase: SupabaseClient, productId: string, weightKg: number | null) {
  // T10 (21/10/2026): un UPDATE que la RLS ignora afecta 0 filas SIN error;
  // `.select("id")` + `assertRowsAffected` lo vuelve un error que el toast muestra.
  const { data, error } = await supabase.from("products").update({ weight_kg: weightKg }).eq("id", productId).select("id");

  if (error) throw error;
  assertRowsAffected(data, PRODUCT_WEIGHT_NOT_SAVED_MESSAGE);
}

// ---------------------------------------------------------------------------
// Cerrar y reabrir una conversación (T2.1, 5/9/2026).
//
// A diferencia del resto de este archivo, estas dos NO tocan Supabase
// directo desde el navegador: `record_handoff()` está concedida SOLO a
// `service_role` (20260830040000_conversation_handoffs.sql), así que el
// cierre pasa por una ruta del servidor que comprueba la sesión y recién
// ahí abre un cliente admin para esa RPC — mismo patrón que
// `postSendMessage` de más arriba, que por la misma razón (el token de Meta
// no puede viajar al navegador) tampoco corre en el cliente.
// ---------------------------------------------------------------------------

async function postConversationAction(conversationId: string, action: "close" | "reopen"): Promise<void> {
  const res = await fetch(`/api/conversations/${conversationId}/${action}`, { method: "POST" });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "No se pudo actualizar la conversación.");
  }
}

/** Cierra la conversación: sale de "Pendientes" y de las píldoras que descuentan lo cerrado. */
export async function closeConversation(conversationId: string): Promise<void> {
  await postConversationAction(conversationId, "close");
}

/** Reabre a mano una conversación cerrada, dejándola a cargo de quien la reabrió. */
export async function reopenConversation(conversationId: string): Promise<void> {
  await postConversationAction(conversationId, "reopen");
}

/**
 * "Escribiendo…" hacia el cliente, mientras el asesor redacta en el composer
 * (T3.1, 4/9/2026). Nunca lanza: un typing que no salió no puede interrumpir
 * al asesor a mitad de un mensaje, igual que `sendReadReceipt` de arriba.
 */
export async function sendTypingSignal(conversationId: string): Promise<void> {
  try {
    await fetch(`/api/conversations/${conversationId}/typing`, { method: "POST" });
  } catch {
    // Nunca rompe: ver el comentario de arriba.
  }
}

// ---------------------------------------------------------------------------
// Pines de conversación (T2.2 del plan "La bandeja que no pierde", 5/9/2026)
//
// `agentId` viaja explícito en el `.eq()`/insert aunque la RLS de
// `conversation_pins` (`agent_id = auth.uid()`) ya baste para que un agente
// no pueda tocar los pines de otro: mismo motivo que `fetchPinnedIds`
// (data.ts) — la condición explícita es la que un mock de test puede
// afirmar, y no depende de que el fake reproduzca RLS.
//
// El error del cuarto pin (el trigger `conversation_pins_limit_before_insert`
// de 20260905040000_conversation_pins.sql) sube tal cual: no se traduce acá
// a nada más simple porque el mensaje que trae ya está en español y listo
// para mostrarse. `inbox-sidebar.tsx` decide qué hacer si falla (revertir el
// optimismo y refrescar).
// ---------------------------------------------------------------------------

/** Fija una conversación para el agente que la pide. Falla si ya tiene tres. */
export async function pinConversation(supabase: SupabaseClient, agentId: string, conversationId: string) {
  const { error } = await supabase
    .from("conversation_pins")
    .insert({ agent_id: agentId, conversation_id: conversationId });
  if (error) throw error;
}

/** Desfija una conversación. No falla si ya estaba desfijada: no hay nada que deshacer. */
export async function unpinConversation(supabase: SupabaseClient, agentId: string, conversationId: string) {
  const { error } = await supabase
    .from("conversation_pins")
    .delete()
    .eq("agent_id", agentId)
    .eq("conversation_id", conversationId);
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Biblioteca de stickers (T3a, "Seis frentes del buzón", 8/9/2026). El
// archivo vive en el mismo bucket privado `whatsapp-media` que el resto del
// multimedia, bajo `stickers/<uuid>.webp` — nunca en un bucket aparte, para
// reusar las políticas de storage que ya existen.
// ---------------------------------------------------------------------------

function newStickerPath(): string {
  return `stickers/${crypto.randomUUID()}.webp`;
}

interface RawStickerRow {
  id: string;
  storage_path: string;
  name: string | null;
  animated: boolean;
  created_by: string | null;
  created_at: string;
}

function mapStickerRow(row: RawStickerRow): Sticker {
  return {
    id: row.id,
    url: mediaUrlFor(row.storage_path),
    name: row.name,
    animated: row.animated,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

const STICKER_SELECT = "id, storage_path, name, animated, created_by, created_at";

/**
 * Guarda en la biblioteca el sticker de un mensaje ya recibido (clic derecho
 * → "Guardar sticker" en el chat). Sube el archivo a su propia ruta en vez
 * de apuntar `storage_path` al original: el mensaje puede borrarse
 * (`source_message_id` tiene `on delete set null`) y el sticker guardado
 * tiene que sobrevivirlo.
 *
 * T2 ("Ponele balanza a la biblioteca", 8/9/2026): en producción el primer
 * sticker saliente rebotó con el 131053 de Meta — "Sticker file has size
 * 973668 bytes but must be atmost 512000 bytes and non-empty" — porque esta
 * función copiaba el WebP del cliente tal cual, sin pesarlo ni mirarlo, y
 * dejaba `animated` en su default `false` aunque el archivo fuera un WebP
 * animado de 951 KB. Los límites de peso de Meta son de SALIDA: WhatsApp
 * entrega al cliente stickers entrantes más pesados de lo que la Cloud API
 * deja reenviar, así que nada de lo que llega acá es reenviable por
 * definición — hay que medirlo antes de guardarlo.
 *
 * Por eso ahora la función baja el archivo primero (por la ruta propia
 * `/api/media/...`, que ya valida la sesión) y solo si entra en su límite
 * —102400 bytes estático, 512000 animado, según lo que `isAnimatedWebp`
 * detecte en los bytes reales— sube y hace el insert. Antes existía también
 * un camino rápido con `storage.copy` (mover el archivo dentro del mismo
 * bucket sin bajarlo a este proceso) con este `fetch`+`upload` como
 * respaldo si `.copy` no estaba disponible; se eliminó porque, para pesar y
 * detectar animación, los bytes hay que traerlos de todos modos — mantener
 * `.copy` como camino "rápido" habría dejado dos caminos de escritura
 * distintos (uno que nunca ve los bytes que acaba de medir) sin ahorrar la
 * única parte cara, que es la descarga. Con un solo camino, además, es
 * simple no dejar nada escrito cuando se rechaza: si el peso no entra, la
 * función tira ANTES de tocar storage o la tabla `stickers`.
 */
export async function saveStickerFromMessage(
  supabase: SupabaseClient,
  message: Message,
  agent: Agent
): Promise<Sticker> {
  if (!message.mediaUrl) throw new Error("Este mensaje no tiene un sticker que guardar.");
  const sourcePath = storagePathFromUrl(message.mediaUrl);
  if (!sourcePath) throw new Error("No se pudo ubicar el archivo del sticker en el almacenamiento.");

  const response = await fetch(message.mediaUrl);
  if (!response.ok) throw new Error("No se pudo descargar el sticker para guardarlo.");
  const buffer = await response.arrayBuffer();

  const animated = isAnimatedWebp(buffer);
  if (!isWithinStickerLimit(buffer.byteLength, animated)) {
    throw new Error(stickerRejectionMessage(buffer.byteLength, animated));
  }

  const destinationPath = newStickerPath();
  const { error: uploadError } = await supabase.storage
    .from(MEDIA_BUCKET)
    .upload(destinationPath, new Blob([buffer]), { contentType: "image/webp" });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase
    .from("stickers")
    .insert({
      storage_path: destinationPath,
      animated,
      created_by: agent.id,
      source_message_id: message.id,
    })
    .select(STICKER_SELECT)
    .single();
  if (error) throw error;
  return mapStickerRow(data as RawStickerRow);
}

/** Sube un sticker armado desde cero (T3b arma el WebP; acá solo se sube e inserta). */
export async function createSticker(
  supabase: SupabaseClient,
  blob: Blob,
  name: string | null,
  agent: Agent
): Promise<Sticker> {
  const path = newStickerPath();

  const { error: uploadError } = await supabase.storage
    .from(MEDIA_BUCKET)
    .upload(path, blob, { contentType: "image/webp" });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase
    .from("stickers")
    .insert({ storage_path: path, name, created_by: agent.id })
    .select(STICKER_SELECT)
    .single();
  if (error) throw error;
  return mapStickerRow(data as RawStickerRow);
}

/**
 * Borra un sticker de la biblioteca: primero la fila (la RLS de `stickers`
 * decide si este agente puede — `created_by = auth.uid()` o
 * supervisor/admin — y el error sube tal cual para que la UI lo traduzca),
 * y solo si eso funcionó el archivo del bucket. En ese orden: si el borrado
 * de la fila lo frena la RLS, el archivo no debe desaparecer con la fila
 * todavía apuntándolo.
 */
export async function deleteSticker(supabase: SupabaseClient, sticker: Sticker): Promise<void> {
  const { data, error } = await supabase.from("stickers").delete().eq("id", sticker.id).select("id");
  if (error) throw error;
  // 0 filas = la RLS (`stickers_delete`) lo ignoró: el archivo NO se toca.
  assertRowsAffected(data, ONLY_AUTHOR_STICKER_MESSAGE);

  const path = storagePathFromUrl(sticker.url);
  if (!path) return;
  const { error: removeError } = await supabase.storage.from(MEDIA_BUCKET).remove([path]);
  if (removeError) throw removeError;
}

/**
 * Manda un sticker por el mismo camino que cualquier adjunto (`kind:
 * "media"`), sin `content`: Meta rechaza un sticker con caption
 * (`meta-client.ts`), así que ni se ofrece mandar uno.
 */
export async function sendStickerMessage(conversationId: string, mediaUrl: string): Promise<string | null> {
  return postSendMessage({ conversationId, kind: "media", mediaUrl, mediaType: "sticker" });
}

// ---------------------------------------------------------------------------
// Facturas (T5, plan "Seis frentes del buzón", 8/9/2026). El armado del
// snapshot y el cálculo de totales viven en `invoices.ts` (puro); acá solo
// se lee lo que hace falta de la base para armarlo y se escribe el
// resultado. `INVOICE_SELECT`/`mapInvoice` se reusan de `invoices-data.ts`
// para devolver la fila recién escrita ya mapeada, sin una segunda consulta.
// ---------------------------------------------------------------------------

function rawInvoiceFrom(data: unknown): RawInvoice {
  return data as RawInvoice;
}

/**
 * Genera el borrador de una factura para una venta cerrada. El monto sale
 * SIEMPRE de `order_items` —lo que armó `closeSaleWithContactInfo` al
 * cerrar la venta—, nunca de un número escrito a mano: mismo principio que
 * gobierna el resto del cierre.
 *
 * Sin `conversations.order_id` (la venta no llegó a tener orden registrada,
 * caso que en la práctica no debería darse pero que el tipo `Sale` no
 * descarta) falla con un mensaje claro en vez de generar una factura vacía.
 */
export async function createInvoiceForSale(
  supabase: SupabaseClient,
  sale: Sale,
  agent: Agent,
  bcvRate: number | null
): Promise<Invoice> {
  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("order_id")
    .eq("id", sale.id)
    .maybeSingle();
  if (conversationError) throw conversationError;

  const orderId = (conversation as { order_id: string | null } | null)?.order_id ?? null;
  if (!orderId) {
    throw new Error("Esta venta no tiene orden registrada");
  }

  const orderItems = await fetchOrderItems(supabase, orderId);
  const draft = buildInvoiceDraft({ sale, orderId, orderItems, contact: sale.contact, bcvRate });

  const { data, error } = await supabase
    .from("invoices")
    .insert({
      conversation_id: draft.conversationId,
      order_id: draft.orderId,
      contact_id: draft.contactId,
      customer: draft.customer,
      items: draft.items,
      subtotal: draft.subtotal,
      tax_rate: draft.taxRate,
      tax_amount: draft.taxAmount,
      total: draft.total,
      currency: draft.currency,
      bcv_rate: draft.bcvRate,
    })
    .select(INVOICE_SELECT)
    .single();
  if (error || !data) throw error ?? new Error("No se pudo crear la factura.");

  const invoice = mapInvoice(rawInvoiceFrom(data));
  await insertSystemEvent(
    supabase,
    sale.id,
    agent.id,
    `${agent.displayName} generó la factura ${formatInvoiceNumber(invoice.number)}`
  );
  return invoice;
}

/** Emitir es sensible (RLS lo exige de supervisor/admin): la factura pasa a `issued` con quién y cuándo. */
export async function issueInvoice(supabase: SupabaseClient, id: string, agent: Agent): Promise<Invoice> {
  const { data, error } = await supabase
    .from("invoices")
    .update({ status: "issued", issued_at: new Date().toISOString(), issued_by: agent.id })
    .eq("id", id)
    .select(INVOICE_SELECT)
    .single();
  if (error || !data) throw error ?? new Error("No se pudo emitir la factura.");

  const invoice = mapInvoice(rawInvoiceFrom(data));
  if (invoice.conversationId) {
    await insertSystemEvent(
      supabase,
      invoice.conversationId,
      agent.id,
      `${agent.displayName} emitió la factura ${formatInvoiceNumber(invoice.number)}`
    );
  }
  return invoice;
}

/**
 * Anula una factura (RLS lo exige de supervisor/admin). Sin `agent`, a
 * propósito: la migración no tiene una columna `voided_by` —si hace falta
 * saber quién anuló, esa columna se agrega aparte, con su propio trazo—.
 */
export async function voidInvoice(supabase: SupabaseClient, id: string): Promise<Invoice> {
  const { data, error } = await supabase
    .from("invoices")
    .update({ status: "void", voided_at: new Date().toISOString() })
    .eq("id", id)
    .select(INVOICE_SELECT)
    .single();
  if (error || !data) throw error ?? new Error("No se pudo anular la factura.");

  return mapInvoice(rawInvoiceFrom(data));
}

// ---------------------------------------------------------------------------
// Un contacto nuevo nace desde la bandeja (T6 del plan "Seis frentes del
// buzón", 8/9/2026)
//
// Hasta hoy un contacto solo existía cuando escribía primero por WhatsApp.
// El operador quería un botón para adelantarse: cargar nombre + teléfono y
// abrir la conversación antes de que el cliente mande el primer mensaje.
//
// `contacts.phone_number` es `unique` y `conversations` tiene
// `unique (contact_id, whatsapp_channel_id)` — el código postgres `23505`
// en cualquiera de los dos inserts significa "ya existe", no un error: se
// recupera la fila existente y se marca `existed`. Repetir el mismo número
// dos veces es justamente el caso de uso más probable ("¿ya tengo a este
// cliente?"), así que reintentar en silencio en vez de romper es lo
// correcto acá.
//
// La invariante "ningún lead invisible" (CLAUDE.md) exige traspaso cuando
// `awaiting_reply` queda `true` sin dueño. Esa columna es GENERADA a partir
// de si hubo respuesta después del último mensaje del CLIENTE — y acá no
// hay ningún mensaje del cliente todavía, así que `awaiting_reply` nace en
// `false` y la invariante no aplica: crear un contacto mudo no le debe
// ningún traspaso a `conversation_handoffs`.
// ---------------------------------------------------------------------------

export interface CreateContactConversationParams {
  displayName: string;
  /** Ya normalizado a E.164 por `normalizePhoneInput` (`lib/whatsapp/phone.ts`); esta función no vuelve a validarlo. */
  phoneNumber: string;
  agent: Agent;
}

export interface CreateContactConversationResult {
  conversationId: string;
  /** `true` si el contacto o la conversación YA existían (número repetido). */
  existed: boolean;
}

const UNIQUE_VIOLATION = "23505";

export async function createContactConversation(
  supabase: SupabaseClient,
  { displayName, phoneNumber, agent }: CreateContactConversationParams
): Promise<CreateContactConversationResult> {
  const channel = await fetchDefaultChannel(supabase);
  if (!channel) throw new Error("No hay ningún canal de WhatsApp configurado todavía.");

  let contactId: string;
  let contactExisted = false;
  const { data: newContact, error: contactError } = await supabase
    .from("contacts")
    .insert({ display_name: displayName, phone_number: phoneNumber })
    .select("id")
    .single();

  if (contactError) {
    if (contactError.code !== UNIQUE_VIOLATION) throw contactError;
    contactExisted = true;
    const { data: existing, error: findError } = await supabase
      .from("contacts")
      .select("id")
      .eq("phone_number", phoneNumber)
      .single();
    if (findError) throw findError;
    contactId = (existing as { id: string }).id;
  } else {
    contactId = (newContact as { id: string }).id;
  }

  let conversationId: string;
  let conversationExisted = false;
  const { data: newConversation, error: conversationError } = await supabase
    .from("conversations")
    .insert({ contact_id: contactId, whatsapp_channel_id: channel.id, status: "open" })
    .select("id")
    .single();

  if (conversationError) {
    if (conversationError.code !== UNIQUE_VIOLATION) throw conversationError;
    conversationExisted = true;
    const { data: existing, error: findError } = await supabase
      .from("conversations")
      .select("id")
      .eq("contact_id", contactId)
      .eq("whatsapp_channel_id", channel.id)
      .single();
    if (findError) throw findError;
    conversationId = (existing as { id: string }).id;
  } else {
    conversationId = (newConversation as { id: string }).id;
  }

  const existed = contactExisted || conversationExisted;
  if (!existed) {
    // Nota interna, no `insertSystemEvent` de arriba: esa deja
    // `is_internal_note` en su default `false` y esto es auditoría para el
    // equipo, no algo con vocación de mostrarse como si el sistema le
    // "hablara" al cliente en la burbuja del chat.
    const { error: noteError } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      direction: "outbound",
      sender_type: "system",
      sender_agent_id: agent.id,
      message_type: "system_event",
      content: `Contacto agregado desde la bandeja por ${agent.displayName}`,
      is_internal_note: true,
    });
    if (noteError) throw noteError;
  }

  return { conversationId, existed };
}

// ---------------------------------------------------------------------------
// Enlaces de catálogo (T2, plan "Nada sin leer, un solo catálogo y la
// factura Saint", 18/9/2026, D3). Fuente única que resuelve los marcadores
// `{{catalogo:<key>}}`/`{{catalogos}}` (`catalog-links.ts`) para la IA (T3)
// y los mensajes rápidos de los asesores (T4b). La validación de formato
// (clave/etiqueta/URL) vive en `validateCatalogLinkDraft` y la corre el
// panel ANTES de llamar acá — el CHECK de `catalog_links`
// (20260918010000_catalog_links.sql) es la segunda barrera. No se repite acá
// como sí hace `createPlaybook`/`createLesson` con `revealsIdentity`: un
// enlace de catálogo no es texto que el modelo pueda usar para describirse,
// así que no hay ningún riesgo de identidad que cerrar antes de escribir.
// ---------------------------------------------------------------------------

/**
 * `sort_order` es la única columna que puede quedar AUSENTE a propósito: sin
 * ella, un INSERT toma el default de la base (0) y un UPDATE simplemente no
 * la toca —deja el orden que ya tenía la fila—. Es la misma función para las
 * dos mutaciones porque el comportamiento que hace falta en cada una
 * (nacer en 0 / no tocarla) es EXACTAMENTE lo que Postgres hace solo con
 * omitir la clave.
 */
function catalogLinkRow(draft: CatalogLinkDraft, agent: Agent) {
  const row: Record<string, unknown> = {
    key: draft.key,
    label: draft.label,
    url: draft.url,
    updated_by: agent.id,
  };
  if (draft.sortOrder !== undefined) row.sort_order = draft.sortOrder;
  return row;
}

export async function createCatalogLink(supabase: SupabaseClient, agent: Agent, draft: CatalogLinkDraft) {
  const { error } = await supabase.from("catalog_links").insert(catalogLinkRow(draft, agent));
  if (error) throw error;
}

export async function updateCatalogLink(supabase: SupabaseClient, agent: Agent, id: string, draft: CatalogLinkDraft) {
  const { data, error } = await supabase
    .from("catalog_links")
    .update(catalogLinkRow(draft, agent))
    .eq("id", id)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

export async function deleteCatalogLink(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase.from("catalog_links").delete().eq("id", id).select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/**
 * Apagar un catálogo lo saca de `{{catalogos}}` y deja SIN RESOLVER
 * cualquier `{{catalogo:<key>}}` que lo referencie (D6: fase 0 del turno lo
 * descarta como candidato, el composer avisa con un toast) sin perder la
 * URL guardada — mismo criterio que `setPlaybookActive`/`setLessonActive`.
 */
export async function setCatalogLinkActive(supabase: SupabaseClient, agent: Agent, id: string, isActive: boolean) {
  const { data, error } = await supabase
    .from("catalog_links")
    .update({ is_active: isActive, updated_by: agent.id })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

// ---------------------------------------------------------------------------
// Seba v2: formas de pago, bienvenida, modo, Cashea y áreas (16/11/2026)
//
// Entrega 2 de Seba v2, "Los datos del negocio". Tipos y validación en
// `payment-methods.ts` y `seba-v2-config.ts`; las tablas y sus candados, en las
// migraciones 20261116020000 y 20261116030000. Todas escriben solo
// supervisor/admin EN RLS (salvo `setAgentAreas`, que además tiene un trigger),
// así que cada UPDATE/DELETE pide las filas afectadas y pasa por
// `assertRowsAffected` (un UPDATE que la política ignora afecta 0 filas SIN
// error). El INSERT no lo necesita: una política de INSERT que rechaza SÍ
// lanza 42501.
//
// Cada mutación repite la validación del módulo puro como SEGUNDA barrera: el
// panel ya validó, pero estas funciones se pueden llamar desde cualquier otro
// lado y un error de constraint en un toast no le dice nada al supervisor.
// ---------------------------------------------------------------------------

function firstMessage(errors: Record<string, unknown>): string {
  const first = Object.values(errors)[0];
  return typeof first === "string" ? first : "Revisa los datos.";
}

/**
 * Crea una forma de pago de contado. `sortOrder` lo decide el llamador
 * (`nextPaymentMethodSortOrder`): la nueva va al final. La clave no se podrá
 * cambiar después, porque la referencia la herramienta de pago de Seba.
 */
export async function createPaymentMethod(
  supabase: SupabaseClient,
  agent: Agent,
  draft: PaymentMethodDraft,
  sortOrder: number
): Promise<void> {
  const errors = validatePaymentMethodDraft(draft);
  if (Object.keys(errors).length > 0) throw new Error(firstMessage(errors));

  const { error } = await supabase.from("payment_methods").insert({
    key: draft.key,
    label: draft.label.trim(),
    currency: draft.currency,
    instructions: draft.instructions.trim(),
    seba_entrega: draft.sebaEntrega,
    sort_order: sortOrder,
    updated_by: agent.id,
  });
  if (error) {
    const code = (error as { code?: string }).code;
    // 23505: la clave ya existe (la validación del panel mira la lista que cargó,
    // pero otro supervisor pudo crearla un segundo antes).
    if (code === "23505") throw new Error("Ya existe una forma de pago con esa clave.");
    // 42501: la RLS de INSERT la rechazó (no es supervisor ni admin).
    if (code === "42501") throw new ConfigWriteDeniedError(CONFIG_WRITE_DENIED_MESSAGE);
    throw error;
  }
}

/** La clave NO se cambia nunca (la referencia la herramienta de pago de Seba): solo el resto del borrador. */
export async function updatePaymentMethod(
  supabase: SupabaseClient,
  agent: Agent,
  key: string,
  draft: Omit<PaymentMethodDraft, "key">
): Promise<void> {
  const errors = validatePaymentMethodDraft({ ...draft, key });
  if (Object.keys(errors).length > 0) throw new Error(firstMessage(errors));

  const { data, error } = await supabase
    .from("payment_methods")
    .update({
      label: draft.label.trim(),
      currency: draft.currency,
      instructions: draft.instructions.trim(),
      seba_entrega: draft.sebaEntrega,
      updated_by: agent.id,
    })
    .eq("key", key)
    .select("key");
  if (error) throw error;
  assertRowsAffected(data);
}

/** Apagarla la saca de lo que Seba entrega sin perder los datos guardados. */
export async function setPaymentMethodActive(supabase: SupabaseClient, agent: Agent, key: string, isActive: boolean) {
  const { data, error } = await supabase
    .from("payment_methods")
    .update({ is_active: isActive, updated_by: agent.id })
    .eq("key", key)
    .select("key");
  if (error) throw error;
  assertRowsAffected(data);
}

export async function deletePaymentMethod(supabase: SupabaseClient, key: string) {
  const { data, error } = await supabase.from("payment_methods").delete().eq("key", key).select("key");
  if (error) throw error;
  assertRowsAffected(data);
}

/** Guarda el texto de bienvenida y sus frases de seguimiento, ya normalizados (sin espacios en los bordes). */
export async function updateWelcomeTexts(supabase: SupabaseClient, agent: Agent, draft: WelcomeDraft) {
  const errors = validateWelcomeDraft(draft);
  const first = errors.welcomeText ?? errors.followups ?? Object.values(errors.followupItems ?? {})[0];
  if (first) throw new Error(first);

  const { welcomeText, followups } = normalizeWelcomeDraft(draft);
  const { data, error } = await supabase
    .from("agent_settings")
    .update({
      welcome_text: welcomeText,
      welcome_followups: followups,
      updated_by: agent.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/**
 * Cambia el modo de Seba v2. El panel pide confirmación antes de los dos modos
 * en que le escribe sola al cliente (`modeNeedsConfirmation`); acá solo se
 * frena un valor que la base rechazaría con un error de constraint.
 */
export async function setSebaV2Mode(supabase: SupabaseClient, agent: Agent, modo: SebaV2Mode) {
  if (!(SEBA_V2_MODES as readonly string[]).includes(modo)) throw new Error("Modo de Seba v2 desconocido.");

  const { data, error } = await supabase
    .from("agent_settings")
    .update({ seba_v2_modo: modo, updated_by: agent.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/** Tope de gasto diario de la sombra (USD) y porcentaje de conversaciones que se muestrea (entero 0-100). */
export async function updateShadowLimits(
  supabase: SupabaseClient,
  agent: Agent,
  limits: { capUsd: number; samplePct: number }
) {
  const { capUsd, samplePct } = limits;
  const capOk = Number.isFinite(capUsd) && capUsd >= 0 && capUsd <= USD_AMOUNT_MAX;
  const pctOk = Number.isInteger(samplePct) && samplePct >= 0 && samplePct <= 100;
  if (!capOk || !pctOk) throw new Error("Los límites de la sombra no son válidos.");

  const { data, error } = await supabase
    .from("agent_settings")
    .update({
      shadow_daily_cap_usd: capUsd,
      shadow_sample_pct: samplePct,
      updated_by: agent.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

// ---------------------------------------------------------------------------
// Sombra y copiloto de Seba v2 (entrega 3, 17/11/2026). Corren en el navegador
// con la sesión del agente: la RLS decide quién puede.
// ---------------------------------------------------------------------------

/**
 * Guarda (o corrige) la revisión de un supervisor sobre un borrador de sombra:
 * una por borrador (`draft_id` es la clave), `reviewed_by` = quien guarda. Solo
 * supervisor/admin en RLS; un UPDATE ignorado afecta 0 filas y lanza el mensaje
 * de siempre. La validación se repite acá (segunda barrera): el panel ya la
 * corrió, pero esta función se puede llamar desde cualquier otro lado.
 */
export async function saveShadowReview(
  supabase: SupabaseClient,
  agent: Agent,
  draftId: string,
  review: { veredicto: ShadowVerdict; errorTipo: string | null; correccion: string | null; destino: string | null }
) {
  const errors = validateShadowReview({
    veredicto: review.veredicto,
    errorTipo: review.errorTipo ?? "",
    correccion: review.correccion ?? "",
    destino: review.destino ?? "",
  });
  const first = errors.veredicto ?? errors.errorTipo ?? errors.correccion;
  if (first) throw new Error(first);
  if (review.errorTipo && !ERROR_TIPOS.some((e) => e.value === review.errorTipo)) {
    throw new Error("El tipo de error no es uno de los conocidos.");
  }
  if (review.destino && !DESTINOS.some((d) => d.value === review.destino)) {
    throw new Error("El destino de la corrección no es uno de los conocidos.");
  }

  const correccion = review.correccion?.trim() ?? "";
  const { data, error } = await supabase
    .from("shadow_reviews")
    .upsert(
      {
        draft_id: draftId,
        veredicto: review.veredicto,
        error_tipo: review.errorTipo || null,
        correccion: correccion || null,
        destino: review.destino || null,
        reviewed_by: agent.id,
        reviewed_at: new Date().toISOString(),
      },
      { onConflict: "draft_id" }
    )
    .select("draft_id");
  if (error) throw error;
  assertRowsAffected(data);
}

/**
 * Resuelve la sugerencia de copiloto de un borrador. Devuelve `true` si ESTA
 * llamada la resolvió y `false` si ya no estaba pendiente (otro asesor llegó
 * antes: es la carrera normal entre dos asesores mirando el mismo chat, no un
 * error, así que NO lanza). La condición `sugerencia_estado = 'pendiente'` es
 * el candado: sin ella, el segundo asesor pisaría el estado del primero y
 * mandaría la misma sugerencia dos veces. El UPDATE toca solo las tres
 * columnas de la sugerencia: el grant de columna de la migración no le deja
 * más a un asesor.
 */
export async function resolveSuggestion(
  supabase: SupabaseClient,
  agent: Agent,
  draftId: string,
  estado: Exclude<SuggestionState, "pendiente">
): Promise<boolean> {
  if (!["enviada", "editada", "descartada", "vencida"].includes(estado)) {
    throw new Error("Estado de sugerencia desconocido.");
  }

  const { data, error } = await supabase
    .from("agent_shadow_drafts")
    .update({
      sugerencia_estado: estado,
      sugerencia_resuelta_por: agent.id,
      sugerencia_resuelta_at: new Date().toISOString(),
    })
    .eq("id", draftId)
    .eq("sugerencia_estado", "pendiente")
    .select("id");
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

/** Texto que pide los datos de Cashea y sus dos montos (mínimo de compra y desde cuánto se ofrecen seis cuotas). */
export async function updateCasheaSettings(
  supabase: SupabaseClient,
  agent: Agent,
  settings: { datosText: string; minimoUsd: number; seisCuotasDesdeUsd: number }
) {
  const datosText = settings.datosText.trim();
  const montoOk = (n: number) => Number.isFinite(n) && n >= 0 && n <= USD_AMOUNT_MAX;
  if (
    !datosText ||
    datosText.length > CASHEA_TEXT_MAX ||
    !montoOk(settings.minimoUsd) ||
    !montoOk(settings.seisCuotasDesdeUsd)
  ) {
    throw new Error("Los datos de Cashea no son válidos.");
  }

  const { data, error } = await supabase
    .from("agent_settings")
    .update({
      cashea_datos_text: datosText,
      cashea_minimo_usd: settings.minimoUsd,
      cashea_seis_cuotas_desde_usd: settings.seisCuotasDesdeUsd,
      updated_by: agent.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
}

/**
 * Áreas de un asesor (pagos, ventas, envíos, reclamos). Un trigger de la base
 * lanza 42501 si un asesor intenta cambiar SUS PROPIAS áreas; cambiar las de
 * otro asesor sin ser supervisor afecta 0 filas sin error. Los dos casos
 * terminan en `ConfigWriteDeniedError`. Lo que viaja pasa por `parseAreas`:
 * un valor ajeno o repetido no llega a la base.
 */
export async function setAgentAreas(supabase: SupabaseClient, agentId: string, areas: readonly Area[]) {
  const { data, error } = await supabase
    .from("agents")
    .update({ areas: parseAreas(areas) })
    .eq("id", agentId)
    .select("id");
  if (error) {
    if ((error as { code?: string }).code === "42501") throw new ConfigWriteDeniedError(CONFIG_WRITE_DENIED_MESSAGE);
    throw error;
  }
  assertRowsAffected(data);
}

// ---------------------------------------------------------------------------
// Entrenamiento de 48 h de Seba v2 en la sombra (T5, 29/11/2026). Corren en el
// navegador con la sesión del agente: la política `agent_settings_update`
// (20260820050000) exige supervisor/admin y un UPDATE ignorado afecta 0 filas
// sin error, así que van con `.select("id")` + `assertRowsAffected`.
// ---------------------------------------------------------------------------

/**
 * Empieza a contar las 48 h desde AHORA: fija `entrenamiento_inicio`, vacía los
 * reinicios y, si el operador lo pide, deja `seba_v2_modo = 'sombra'` en el
 * MISMO UPDATE (un solo paso: nunca queda iniciado sin sombra por un corte
 * entre dos escrituras). Devuelve el instante, para que la pantalla lo
 * muestre sin esperar a releer.
 */
export async function iniciarEntrenamiento(
  supabase: SupabaseClient,
  agent: Agent,
  options: { pasarASombra: boolean }
): Promise<string> {
  const inicio = new Date().toISOString();
  const { data, error } = await supabase
    .from("agent_settings")
    .update({
      entrenamiento_inicio: inicio,
      entrenamiento_reinicios: [],
      ...(options.pasarASombra ? { seba_v2_modo: "sombra" } : {}),
      updated_by: agent.id,
      updated_at: inicio,
    })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
  return inicio;
}

/**
 * Anota un reinicio manual (un deploy, por ejemplo): la ventana limpia de 24 h
 * vuelve a contar desde este instante. Lee el arreglo y escribe arreglo + ahora;
 * SIN concurrencia optimista a propósito: dos supervisores registrando un
 * reinicio en el mismo segundo es un caso que no existe, y si pasara, el peor
 * efecto es perder uno de dos instantes casi idénticos. Devuelve el arreglo
 * nuevo.
 */
export async function registrarReinicioEntrenamiento(supabase: SupabaseClient, agent: Agent): Promise<string[]> {
  const { data: actual, error: readError } = await supabase
    .from("agent_settings")
    .select("entrenamiento_reinicios")
    .eq("id", true);
  if (readError) throw readError;
  const previos = (actual as { entrenamiento_reinicios?: unknown }[] | null)?.[0]?.entrenamiento_reinicios;
  const reinicios = [
    ...(Array.isArray(previos) ? previos.filter((x): x is string => typeof x === "string") : []),
    new Date().toISOString(),
  ];

  const { data, error } = await supabase
    .from("agent_settings")
    .update({ entrenamiento_reinicios: reinicios, updated_by: agent.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
  if (error) throw error;
  assertRowsAffected(data);
  return reinicios;
}
