import type { SupabaseClient } from "@supabase/supabase-js";
import { orExpression, pgrstLiteral } from "@/lib/ai/pgrst";
import { conversationsWrittenByHumans } from "@/lib/ai/human-handled";
import { DEFAULT_BUSINESS_HOURS, parseBusinessHours, type BusinessHours } from "@/lib/business-hours";
import { freeformWindowCutoff, isTicketTag } from "@/lib/dashboard";
import { CASE_BOARD_LIMIT } from "@/lib/case-board";
import { isUnassignedLead, type InboxAreaChoice } from "@/lib/inbox-filters";
import type { ConversationCursor } from "@/lib/inbox-paging";
import { normalizeForSearch } from "@/lib/message-search";
import { mapMessageReading } from "@/lib/media-reading-map";
import { CRM_TIME_ZONE, currentDayRange } from "@/lib/time-zone";
import { failureReason } from "@/lib/whatsapp/failure-reason";
import { subDelToken } from "@/lib/supabase/claims-del-token";
import { mapProduct, PRODUCT_SELECT, type RawProduct } from "@/lib/inventory-data";
// Entrega 2 de Seba v2 (16/11/2026): import aparte, en su propia línea, para no tocar el bloque de abajo.
import type { PaymentMethodConfig, PaymentMethodCurrency } from "@/lib/payment-methods";
import { isArea, parseAreas, parseSebaV2Mode, type Area, type SebaV2Config } from "@/lib/seba-v2-config";
import type {
  Agent,
  AgentMetrics,
  AgentRef,
  AgentSettings,
  AgentSuggestion,
  AgentTool,
  AgentTurn,
  AgentTurnAction,
  AiLesson,
  BoardConversation,
  CanalBuzon,
  CatalogCorrection,
  CatalogLink,
  CatalogNoticeType,
  CatalogSearchNotice,
  CatalogSearchQuery,
  CatalogSearchResult,
  CatalogSearchTurn,
  Contact,
  ContactName,
  ContactSummary,
  Conversation,
  ConversationCartItem,
  ConversationQuote,
  ConversationSummary,
  HourlyActivity,
  InstagramChannel,
  KnowledgeCategory,
  KnowledgeEntry,
  Message,
  ModelPricing,
  ModelUsageSummary,
  Note,
  Playbook,
  QuickReply,
  Sale,
  SearchCorrectionRow,
  SearchMissingTerm,
  SearchSummary,
  SearchTerms,
  Tag,
  TicketTagsByContact,
  TokenUsageDay,
  TokenUsageSummary,
  TurnCallsByPhase,
  WhatsappChannel,
  WhatsappChannelHealth,
  WhatsappTemplate,
} from "@/lib/types";

// ---------------------------------------------------------------------------
// Formas crudas de fila devueltas por Supabase (reflejan el `select` usado
// más abajo). Se reemplazará por los tipos generados (`database.types.ts`)
// cuando el schema esté estable en producción.
// ---------------------------------------------------------------------------

interface RawAgent {
  id: string;
  display_name: string;
  full_name: string | null;
  avatar_url: string | null;
  role: Agent["role"];
  is_active: boolean;
}

interface RawTag {
  id: string;
  label: string;
  color: Tag["color"];
}

export interface RawContact extends RawContactName {
  avatar_url: string | null;
  cedula_type: Contact["cedulaType"];
  cedula_number: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
  contact_tags: { tag: RawTag }[] | null;
}

interface RawChannel {
  id: string;
  label: string;
  phone_number: string;
  phone_number_id: string | null;
  status: WhatsappChannel["status"];
}

interface RawChannelHealth {
  id: string;
  label: string;
  quality_rating: string | null;
  messaging_limit: string | null;
  account_restrictions: Record<string, unknown> | null;
  health_updated_at: string | null;
}

interface RawAgentRef {
  id: string;
  display_name: string;
}

interface RawContactName {
  id: string;
  phone_number: string | null;
  instagram_username?: string | null;
  display_name: string | null;
  profile_name: string | null;
}

export interface RawContactSummary extends RawContactName {
  avatar_url: string | null;
  contact_tags: { tag: RawTag }[] | null;
}

interface RawBoardConversation {
  id: string;
  instagram_channel_id?: string | null;
  status: Conversation["status"];
  unread_count: number;
  manually_unread: boolean;
  ai_enabled: boolean;
  deal_status: Conversation["dealStatus"];
  deal_verified: boolean;
  last_customer_message_at: string | null;
  last_message_at: string | null;
  last_reply_at: BoardConversation["lastReplyAt"];
  last_reply_sender: BoardConversation["lastReplySender"];
  has_reply: boolean;
  created_at: string;
  journey_stage: Conversation["journeyStage"];
  intent: string | null;
  active_tool: string | null;
  welcome_sent_at: string | null;
  contact: RawContactName;
  assigned_agent: RawAgentRef | null;
}

interface RawConversationSummary extends RawBoardConversation {
  last_message_preview: string | null;
  last_message_direction: Conversation["lastMessageDirection"];
  last_message_status: Conversation["lastMessageStatus"];
  /** Área derivada por Seba v2 (píldora «Área», 16/11/2026). Texto libre en la base: se valida al mapear. */
  escalation_area?: string | null;
  contact: RawContactSummary;
}

interface RawSale {
  id: string;
  deal_status: Conversation["dealStatus"];
  deal_closed_at: string | null;
  deal_payment_proof_url: string | null;
  deal_verified: boolean;
  deal_verified_at: string | null;
  deal_payment_method: Conversation["dealPaymentMethod"];
  created_at: string;
  order: { total_amount: number; currency: string; saint_invoice_number: string | null } | null;
  contact: RawContact;
  deal_verified_by: RawAgentRef | null;
  deal_closed_by: RawAgentRef | null;
}

interface RawConversation {
  id: string;
  instagram_channel_id?: string | null;
  status: Conversation["status"];
  unread_count: number;
  manually_unread: boolean;
  ai_enabled: boolean;
  deal_status: Conversation["dealStatus"];
  deal_closed_at: string | null;
  deal_payment_proof_url: string | null;
  order: { total_amount: number; currency: string } | null;
  deal_verified: boolean;
  deal_verified_at: string | null;
  deal_verified_by: RawAgent | null;
  deal_payment_method: Conversation["dealPaymentMethod"];
  deal_closed_by: RawAgent | null;
  last_customer_message_at: string | null;
  last_message_at: string | null;
  last_reply_at: BoardConversation["lastReplyAt"];
  last_reply_sender: BoardConversation["lastReplySender"];
  last_message_preview: string | null;
  last_message_direction: Conversation["lastMessageDirection"];
  last_message_status: Conversation["lastMessageStatus"];
  has_reply: boolean;
  created_at: string;
  journey_stage: Conversation["journeyStage"];
  intent: string | null;
  active_tool: string | null;
  welcome_sent_at: string | null;
  /** Área derivada por Seba v2 (16/11/2026); ver `RawConversationSummary`. */
  escalation_area?: string | null;
  /** De qué anuncio "Click to WhatsApp" vino, para el banner de la cabecera del chat (T3.2, 5/9/2026). */
  referral: Conversation["referral"];
  contact: RawContact;
  channel: RawChannel | null;
  instagram_channel?: InstagramChannel | null;
  assigned_agent: RawAgent | null;
}

interface RawMessage {
  id: string;
  conversation_id: string;
  direction: Message["direction"];
  sender_type: Message["senderType"];
  message_type: Message["messageType"];
  content: string | null;
  template_name: string | null;
  media_url: string | null;
  is_internal_note: boolean;
  whatsapp_status: Message["whatsappStatus"];
  whatsapp_error_code: number | null;
  whatsapp_error_detail: string | null;
  reaction_emoji: string | null;
  reply_to_message_id: string | null;
  /** Datos crudos del tipo de mensaje sin columna propia (T3.2, 5/9/2026). */
  payload: Message["payload"];
  created_at: string;
  sender_agent: RawAgent | null;
  /**
   * Lectura automática del adjunto (`message_readings`, uno a uno): PostgREST
   * la embebe como objeto o `null`; por defensa se acepta un arreglo.
   */
  reading?: unknown;
}

interface RawQuickReply {
  id: string;
  label: string;
  content: string;
  owner_id: string | null;
  /** Rutas `quick-replies/…` (14/10/2026). Defensivo: puede faltar o no ser un arreglo. */
  media_paths?: unknown;
}

interface RawHourlyActivity {
  hour: number | string;
  inbound: number | string;
  ai: number | string;
  agent: number | string;
}

interface RawNote {
  id: string;
  contact_id: string;
  content: string;
  created_at: string;
  agent: RawAgent | null;
}

interface RawConversationQuote {
  id: string;
  product_id: string | null;
  product_name: string;
  price_usd: number;
  price_bs: number;
  bcv_rate: number;
  quoted_at: string;
}

interface RawTemplate {
  id: string;
  name: string;
  language: string;
  category: WhatsappTemplate["category"];
  body_preview: string;
  status: WhatsappTemplate["status"];
}

// ---------------------------------------------------------------------------
// Mappers: fila cruda -> tipo de dominio
// ---------------------------------------------------------------------------

function mapAgent(row: RawAgent | null): Agent | null {
  if (!row) return null;
  return {
    id: row.id,
    displayName: row.display_name,
    fullName: row.full_name,
    avatarUrl: row.avatar_url,
    role: row.role,
    isActive: row.is_active,
  };
}

function mapTag(row: RawTag): Tag {
  return { id: row.id, label: row.label, color: row.color };
}

export function mapContact(row: RawContact): Contact {
  return {
    ...mapContactName(row),
    avatarUrl: row.avatar_url,
    cedulaType: row.cedula_type,
    cedulaNumber: row.cedula_number,
    state: row.state,
    city: row.city,
    address: row.address,
    tags: (row.contact_tags ?? []).map((ct) => mapTag(ct.tag)),
  };
}

function mapAgentRef(row: RawAgentRef | null): AgentRef | null {
  if (!row) return null;
  return { id: row.id, displayName: row.display_name };
}

function mapContactName(row: RawContactName): ContactName {
  return {
    id: row.id,
    phoneNumber: row.phone_number ?? "",
    ...(row.instagram_username ? { instagramUsername: row.instagram_username } : {}),
    displayName: row.display_name,
    profileName: row.profile_name,
  };
}

export function mapContactSummary(row: RawContactSummary): ContactSummary {
  return {
    ...mapContactName(row),
    avatarUrl: row.avatar_url,
    tags: (row.contact_tags ?? []).map((ct) => mapTag(ct.tag)),
  };
}

function mapBoardConversation(row: RawBoardConversation): BoardConversation {
  return {
    id: row.id,
    canal: row.instagram_channel_id ? "instagram" : "whatsapp",
    contact: mapContactName(row.contact),
    status: row.status,
    unreadCount: row.unread_count,
    manuallyUnread: row.manually_unread,
    assignedAgent: mapAgentRef(row.assigned_agent),
    aiEnabled: row.ai_enabled,
    dealStatus: row.deal_status,
    dealVerified: row.deal_verified,
    lastCustomerMessageAt: row.last_customer_message_at,
    lastMessageAt: row.last_message_at,
    // Crudas, sin `new Date`: lo mismo que ya hacían el resto de las fechas
    // de esta fila — la conversión a `Date` queda para quien las consuma.
    lastReplyAt: row.last_reply_at,
    lastReplySender: row.last_reply_sender,
    hasReply: row.has_reply,
    createdAt: row.created_at,
    journeyStage: row.journey_stage,
    intent: row.intent,
    activeTool: row.active_tool,
    welcomeSentAt: row.welcome_sent_at,
  };
}

function mapConversationSummary(row: RawConversationSummary): ConversationSummary {
  return {
    ...mapBoardConversation(row),
    contact: mapContactSummary(row.contact),
    lastMessagePreview: row.last_message_preview,
    lastMessageDirection: row.last_message_direction,
    lastMessageStatus: row.last_message_status,
    // Un valor que no sea un área conocida se trata como sin área.
    escalationArea: isArea(row.escalation_area) ? row.escalation_area : null,
  };
}

function mapSale(row: RawSale): Sale {
  return {
    id: row.id,
    contact: mapContact(row.contact),
    dealStatus: row.deal_status,
    dealClosedAt: row.deal_closed_at,
    dealPaymentProofUrl: row.deal_payment_proof_url,
    dealAmount: row.order?.total_amount ?? null,
    dealCurrency: row.order?.currency ?? null,
    dealVerified: row.deal_verified,
    dealVerifiedAt: row.deal_verified_at,
    dealVerifiedBy: mapAgentRef(row.deal_verified_by),
    dealPaymentMethod: row.deal_payment_method,
    dealClosedBy: mapAgentRef(row.deal_closed_by),
    saintInvoiceNumber: row.order?.saint_invoice_number ?? null,
    createdAt: row.created_at,
  };
}

function mapChannel(row: RawChannel): WhatsappChannel {
  return {
    id: row.id,
    label: row.label,
    phoneNumber: row.phone_number,
    phoneNumberId: row.phone_number_id,
    status: row.status,
  };
}

function mapChannelHealth(row: RawChannelHealth): WhatsappChannelHealth {
  return {
    id: row.id,
    label: row.label,
    qualityRating: row.quality_rating,
    messagingLimit: row.messaging_limit,
    accountRestrictions: row.account_restrictions,
    healthUpdatedAt: row.health_updated_at,
  };
}

function mapConversation(row: RawConversation): Conversation {
  const canal = row.instagram_channel_id ? "instagram" : "whatsapp";
  // Si el embebido del buzón no está disponible, el hilo sigue siendo legible
  // y se presenta como desconectado para evitar elegir otro transporte.
  const channel: Conversation["channel"] = row.instagram_channel_id
    ? row.instagram_channel ?? {
        id: row.instagram_channel_id,
        label: "Instagram",
        status: "disconnected",
      }
    : row.channel
      ? mapChannel(row.channel)
      : { id: "", label: "WhatsApp", status: "disconnected" };

  return {
    id: row.id,
    canal,
    contact: mapContact(row.contact),
    channel,
    status: row.status,
    unreadCount: row.unread_count,
    manuallyUnread: row.manually_unread,
    assignedAgent: mapAgent(row.assigned_agent),
    aiEnabled: row.ai_enabled,
    dealStatus: row.deal_status,
    dealClosedAt: row.deal_closed_at,
    dealPaymentProofUrl: row.deal_payment_proof_url,
    dealAmount: row.order?.total_amount ?? null,
    dealCurrency: row.order?.currency ?? null,
    dealVerified: row.deal_verified,
    dealVerifiedAt: row.deal_verified_at,
    dealVerifiedBy: mapAgent(row.deal_verified_by),
    dealPaymentMethod: row.deal_payment_method,
    dealClosedBy: mapAgent(row.deal_closed_by),
    lastCustomerMessageAt: row.last_customer_message_at,
    lastMessageAt: row.last_message_at,
    lastReplyAt: row.last_reply_at,
    lastReplySender: row.last_reply_sender,
    lastMessagePreview: row.last_message_preview,
    lastMessageDirection: row.last_message_direction,
    lastMessageStatus: row.last_message_status,
    hasReply: row.has_reply,
    createdAt: row.created_at,
    journeyStage: row.journey_stage,
    intent: row.intent,
    activeTool: row.active_tool,
    welcomeSentAt: row.welcome_sent_at,
    referral: row.referral,
    escalationArea: isArea(row.escalation_area) ? row.escalation_area : null,
  };
}

// Reexportada para quien lee `data.ts` como la puerta de los mapeos.
export { mapMessageReading };

function mapMessage(row: RawMessage): Message {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    direction: row.direction,
    senderType: row.sender_type,
    senderAgent: mapAgent(row.sender_agent),
    messageType: row.message_type,
    content: row.content,
    templateName: row.template_name,
    mediaUrl: row.media_url,
    isInternalNote: row.is_internal_note,
    whatsappStatus: row.whatsapp_status,
    whatsappError: failureReason(row.whatsapp_error_code, row.whatsapp_error_detail),
    whatsappErrorCode: row.whatsapp_error_code,
    reactionEmoji: row.reaction_emoji,
    replyToMessageId: row.reply_to_message_id,
    payload: row.payload,
    reading: mapMessageReading(row.reading),
    createdAt: row.created_at,
  };
}

function mapQuickReply(row: RawQuickReply): QuickReply {
  return {
    id: row.id,
    label: row.label,
    content: row.content,
    ownerId: row.owner_id ?? null,
    // Defensivo: la columna es `not null default '{}'`, pero un select viejo o
    // un fake sin ella no debe tumbar la bandeja entera por un `.map` de null.
    mediaPaths: Array.isArray(row.media_paths)
      ? row.media_paths.filter((path): path is string => typeof path === "string")
      : [],
  };
}

function mapNote(row: RawNote): Note {
  return {
    id: row.id,
    contactId: row.contact_id,
    agent: mapAgent(row.agent),
    content: row.content,
    createdAt: row.created_at,
  };
}

function mapConversationQuote(row: RawConversationQuote): ConversationQuote {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    priceUsd: row.price_usd,
    priceBs: row.price_bs,
    bcvRate: row.bcv_rate,
    quotedAt: row.quoted_at,
  };
}

function mapTemplate(row: RawTemplate): WhatsappTemplate {
  return {
    id: row.id,
    name: row.name,
    language: row.language,
    category: row.category,
    bodyPreview: row.body_preview,
    status: row.status,
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * Lo común a toda fila de lista. El select completo
 * (`CONVERSATION_DETAIL_SELECT`) arrastraba siete relaciones por fila —235 KB
 * medidos en una lista de 200— para paneles que solo se abren de a una
 * conversación.
 */
const CONVERSATION_BOARD_COLUMNS = `
  id, instagram_channel_id, status, unread_count, manually_unread, ai_enabled, deal_status, deal_verified,
  last_customer_message_at, last_message_at, last_reply_at, last_reply_sender, has_reply, created_at,
  journey_stage, intent, active_tool, welcome_sent_at
`;

/**
 * La fila del tablero y de Control de IA. Un solo embebido, y plano.
 *
 * Esas vistas piden todo el trabajo abierto de una vez para contar por etapa
 * y por asesor, así que cada campo se paga cientos de veces. Fuera quedan la
 * vista previa del último mensaje (el campo más gordo, y ninguna de las dos
 * lo pinta), el estado de entrega, el avatar y —sobre todo— las etiquetas
 * del contacto: `contact_tags(tag:tags(...))` es una relación anidada que
 * PostgREST resuelve con un lateral por fila. Los reclamos llegan por
 * `fetchTicketTags`, que son dos consultas planas y chicas.
 */
const CONVERSATION_BOARD_SELECT = `
  ${CONVERSATION_BOARD_COLUMNS},
  contact:contacts(id, phone_number, instagram_username, display_name, profile_name),
  assigned_agent:agents!conversations_assigned_agent_id_fkey(id, display_name)
`;

/**
 * La fila de la bandeja: la del tablero más lo que pinta una línea de chat.
 *
 * ADVERTENCIA (16/11/2026, píldora «Área»): `escalation_area` entra acá y en
 * `CONVERSATION_DETAIL_SELECT`, no en las columnas del tablero (el Recorrido
 * no usa el área). Desde este cambio la bandeja ENTERA depende de la migración
 * `20261116030000`: sin la columna, PostgREST responde 400 a toda la lista. Por
 * eso la migración se aplica antes de que el código llegue a producción.
 */
const CONVERSATION_LIST_SELECT = `
  ${CONVERSATION_BOARD_COLUMNS},
  last_message_preview, last_message_direction, last_message_status, escalation_area,
  contact:contacts(id, phone_number, instagram_username, display_name, profile_name, avatar_url,
    contact_tags(tag:tags(id, label, color))),
  assigned_agent:agents!conversations_assigned_agent_id_fkey(id, display_name)
`;

/** La conversación entera, para el chat abierto: canal, ficha del contacto y venta. */
const CONVERSATION_DETAIL_SELECT = `
  id, instagram_channel_id, status, unread_count, manually_unread, ai_enabled, deal_status, deal_closed_at,
  deal_payment_proof_url, deal_verified, deal_verified_at, deal_payment_method,
  last_customer_message_at, last_message_at, last_reply_at, last_reply_sender, last_message_preview,
  last_message_direction, last_message_status, has_reply, created_at,
  journey_stage, intent, active_tool, welcome_sent_at, referral, escalation_area,
  order:orders(total_amount, currency),
  contact:contacts(id, phone_number, instagram_username, display_name, profile_name, avatar_url,
    cedula_type, cedula_number, state, city, address,
    contact_tags(tag:tags(id, label, color))),
  channel:whatsapp_channels(id, label, phone_number, phone_number_id, status),
  instagram_channel:instagram_channels(id, label, status),
  assigned_agent:agents!conversations_assigned_agent_id_fkey(id, display_name, full_name, avatar_url, role, is_active),
  deal_verified_by:agents!conversations_deal_verified_by_fkey(id, display_name, full_name, avatar_url, role, is_active),
  deal_closed_by:agents!conversations_deal_closed_by_fkey(id, display_name, full_name, avatar_url, role, is_active)
`;

// Mismo tope de filas que en `fetchMessages`, por el mismo motivo: sin
// `.range()`, PostgREST corta la respuesta al llegar a su límite y devuelve
// `error: null`. La bandeja se vería normal, sin las conversaciones más
// viejas y sin nada que delatara la pérdida.
export const CONVERSATIONS_PAGE_SIZE = 1000;

/**
 * Cuántas conversaciones carga la bandeja por tirada: lo que entra en
 * pantalla y un poco más. Al llegar al fondo se pide la siguiente tanda; lo
 * que quede más atrás también se encuentra por la búsqueda, que consulta
 * contra la base y no contra lo que ya está en pantalla.
 */
export const INBOX_PAGE_SIZE = 50;

/** Las dos columnas del orden de la bandeja, en la fila CRUDA. */
interface CursorableRow {
  id: string;
  last_message_at: string | null;
}

/**
 * El cursor que retoma DESPUÉS de esta fila. Gemelo crudo de
 * `cursorAfterPage` (src/lib/inbox-paging.ts): los dos deben dar el mismo
 * valor para la misma fila, y lo hacen porque el timestamp viaja como el
 * string crudo de Supabase — pasarlo por `Date` pierde microsegundos y
 * rompe el desempate por igualdad exacta.
 */
function cursorFromRow(row: CursorableRow): ConversationCursor {
  return { lastMessageAt: row.last_message_at, id: row.id };
}

/**
 * Tope de contactos que resuelve el filtro por etiqueta (`tagId`, más abajo).
 *
 * El filtro se resuelve en dos pasos —los `contact_id` de la etiqueta,
 * después por `contactIds`— en vez de un embed filtrado sobre
 * `conversations` (ver el comentario de `tagId`). El primer paso pasa por
 * `contact_tags`, una tabla puente sin paginado propio en este archivo, así
 * que igual que `CONTACT_SEARCH_LIMIT` para la búsqueda por nombre, el tope
 * es explícito y no exhaustivo: hoy (30/8/2026, medido contra la base local)
 * son 9 etiquetas con 4 en uso y como mucho un contacto por etiqueta, muy
 * por debajo del tope. Una etiqueta que algún día supere los 1000 contactos
 * dejaría fuera de este filtro las conversaciones de los que no entraron en
 * esa página — sin orden explícito en la consulta, cuáles quedan fuera no
 * está definido. Aceptable para un chip de filtro de bandeja (recorta, no
 * audita); una necesidad de conjunto completo pediría paginar `contact_tags`
 * entero, como hace `fetchSales` con `conversations`.
 */
export const TAG_FILTER_CONTACT_LIMIT = 1000;

export interface FetchConversationsOptions {
  canal?: CanalBuzon;
  /**
   * Cuántas conversaciones traer, de la más reciente hacia atrás.
   *
   * Sin tope se recorre lo que el filtro deje pasar, así que toda llamada
   * sin `limit` debe acotar por otro lado: `activeOnly` (el trabajo vivo,
   * que no crece con el histórico), `unassignedOnly`/`awaitingReplyOnly`
   * (subconjuntos suyos, más chicos todavía) o `contactIds`/`ids` (una lista
   * concreta).
   */
  limit?: number;
  /**
   * Desde dónde retomar: la última fila de la última página recibida
   * (`cursorAfterPage`, `src/lib/inbox-paging.ts`). Reemplaza a un `offset`
   * de posición (retirado el 29/8/2026): un cursor de posición se rompe
   * apenas una fila cruza el borde de página mientras alguien sigue bajando
   * la lista —sube al tope y corre a todas las de abajo una posición— y la
   * página siguiente, pedida por número de fila, salta justo la que cruzó.
   * Confirmado en producción: la píldora "Todos" reordenaba ~3 veces/minuto
   * y esas filas no volvían nunca (`mergeById`, en `src/lib/inbox-paging.ts`,
   * deduplica lo que llega; no recupera lo que jamás se pidió). El cursor
   * por valor no depende de la posición: pide "lo que sigue después de esta
   * fila, en este orden", así que un reordenamiento en el medio no le afecta.
   *
   * Solo gobierna la PRIMERA página interna de `fetchConversationRows`: de
   * ahí en más lo reemplaza el cursor de continuación (`cursorFromRow`,
   * calculado con la última fila de cada página interna) — el mismo
   * problema de posición que resolvió esto en la carga entre páginas
   * EXTERNAS (`crm-shell.tsx`) también existía puertas adentro, en el
   * recorrido de `>1000` filas del tablero y Control de IA (29/8/2026).
   */
  cursor?: ConversationCursor;
  /**
   * El orden de la bandeja: `"recent"` (default, hoy el único) es
   * `last_message_at desc nulls last, id desc`. `"oldest"` (T1.3 del plan
   * "Bandeja que no pierde", 5/9/2026, píldora "Más antiguas") es el mismo
   * orden pero DADO VUELTA: `last_message_at asc nulls first, id asc` — la
   * conversación más vieja de TODA la base, no solo de la ventana cargada.
   *
   * El cursor de continuación (más abajo, junto a `pageCursor`) se arma
   * distinto según este valor porque la posición de la zona nula se invierte
   * con el orden: en descendente la zona nula va AL FINAL (`nullsFirst:
   * false`) y en ascendente va AL PRINCIPIO (`nullsFirst: true`). Verificado
   * contra PostgREST local el 5/9/2026 con filas fabricadas a mano (dos sin
   * `last_message_at` y dos con la misma fecha, para forzar los dos cruces
   * de zona y el desempate por `id`):
   *
   *   - Cursor en la zona con fecha (p. ej. `{lastMessageAt: "2020-01-01...",
   *     id: "...003"}` con un empate en `...004`): `or=(last_message_at.gt."2020-01-01...",
   *     and(last_message_at.eq."2020-01-01...",id.gt."...003"))` devolvió
   *     `...004` (el empate, por `id` mayor) y de ahí en más todo lo
   *     posterior, SIN los nulos — correcto: en ascendente la zona nula ya
   *     quedó atrás, un cursor con fecha no necesita volver a buscarla.
   *   - Cursor en la zona nula (`{lastMessageAt: null, id: "...001"}`):
   *     `or=(and(last_message_at.is.null,id.gt."...001"),last_message_at.not.is.null)`
   *     devolvió el resto de la zona nula (por `id` mayor) Y TODA la zona con
   *     fecha — correcto: sin el segundo término (`not.is.null`) el cursor
   *     nunca cruzaría de la zona nula, que ordena primero, a la zona con
   *     fecha, que ordena después.
   *
   * Es la imagen especular de lo que ya hace el cursor descendente: ahí un
   * cursor con fecha SÍ necesita un tercer término (`last_message_at.is.null`)
   * para cruzar hacia la zona nula, que en ese orden va al final; acá es el
   * cursor SIN fecha el que necesita el término extra, por la razón simétrica.
   */
  order?: "recent" | "oldest";
  /** Solo lo que no está cerrado: el tablero y el roster miran el trabajo vivo. */
  activeOnly?: boolean;
  /** Solo las que no tiene nadie: el trabajo libre, disponible para agarrar. */
  unassignedOnly?: boolean;
  /**
   * Solo aquellas cuyo último mensaje sigue siendo del cliente.
   *
   * Se apoya en la columna generada `awaiting_reply`: la condición compara dos
   * columnas de la misma fila y PostgREST solo filtra contra literales.
   */
  awaitingReplyOnly?: boolean;
  /**
   * Solo aquellas donde nunca salió una respuesta.
   *
   * Se apoya en `has_reply` (migración 20260827020000), una columna
   * vitalicia: una vez en `true` no vuelve a `false`, así que no distingue
   * "hace falta responder ahora" de "alguna vez se respondió" — un chat
   * contestado hace meses la sigue teniendo en `true` aunque hoy esté
   * esperando de nuevo. Por eso NO sirve como corte de "sin atender": ese fue
   * el plan de la entrega 2 (segmentar la píldora por `has_reply`), y
   * probarlo así vació la píldora en producción el 28/8/2026. La decisión de
   * ese día reemplazó esa entrega por la partición en `buildInboxSections`
   * (src/lib/inbox-sections.ts), que corta por la ventana de 24 h de Meta —
   * un corte de tiempo, no de historial.
   *
   * La opción se conserva como herramienta disponible; hoy ningún filtro de
   * la bandeja la usa (ver `inbox-filters.ts`).
   */
  neverRepliedOnly?: boolean;
  /**
   * Corta el subconjunto "pendiente" (pensado para usarse junto a
   * `awaitingReplyOnly`) por la ventana de 24 h de WhatsApp: `"fresh"` trae
   * lo que sigue dentro (se le puede escribir texto libre ahora mismo),
   * `"stale"` lo que ya se salió.
   *
   * Alimentaba la sección "Esperando +24 h" de `inbox-sections.ts` hasta el
   * 28/8/2026 (tarde), cuando la reforma de píldoras Todos/No leídas/Mías la
   * retiró de la bandeja. La píldora "Pendientes" volvió a la bandeja el
   * 30/8/2026, pero partida por LECTURA (`buildInboxSections`, case
   * "pending"), no por esta ventana — la opción sigue sin consumidor propio
   * en la bandeja, viva para quien la necesite igual que `neverRepliedOnly`
   * (`pendingStale` de `InboxCounts` la sigue usando para el panel de
   * inicio).
   *
   * Mismo corte que `freeformWindowCutoff`/`withinFreeformWindow`
   * (src/lib/dashboard.ts) y mismo operador estricto que usa
   * `fetchBacklogCounts` más abajo: `gt` para "dentro", todo lo demás para
   * "fuera". En el instante exacto del corte `withinFreeformWindow` ya
   * devuelve `false`, así que ese instante tiene que caer del lado de
   * `"stale"` y no repetirse en los dos lados.
   *
   * `"stale"` incluye además `last_customer_message_at is null`: sin fecha
   * del cliente no hay ventana abierta, mismo criterio de "fallar cerrado"
   * que usa `withinFreeformWindow` (YA NO la partición de
   * `buildInboxSections`, que desde el 30/8/2026 no corta por ventana de
   * 24h — ver `ventana-24h-contrato.test.ts`). En la práctica no debería
   * darse para filas con `awaiting_reply` en `true` — la columna generada
   * exige `last_customer_message_at is not null` — pero la opción es
   * genérica y no asume que siempre se combine con `awaitingReplyOnly`.
   */
  pendingWindow?: "fresh" | "stale";
  /**
   * Instante contra el que se calcula el corte de `pendingWindow`. Por
   * defecto `Date.now()`; existe para que los tests puedan fijarlo, igual que
   * en `fetchBacklogConversationIds`/`fetchBacklogCounts`.
   */
  now?: number;
  /** Solo las conversaciones de estos contactos (los reclamos, una búsqueda). */
  contactIds?: string[];
  /** Solo estas conversaciones (las coincidencias de la búsqueda por mensaje). */
  ids?: string[];
  /**
   * Solo las conversaciones cuyo contacto tiene esta etiqueta (la píldora de
   * etiqueta de la barra de la bandeja).
   *
   * Se resuelve ANTES de tocar `conversations`: primero los `contact_id` que
   * tienen la etiqueta (`contact_tags`, acotada por
   * `TAG_FILTER_CONTACT_LIMIT`), después por `contactIds` — el mismo camino
   * que ya usa `searchConversationSummaries`. A propósito NO se resuelve con
   * un embed `contact:contacts!inner(contact_tags!inner(tag_id))` filtrado
   * en el `select` de la lista: un embed `!inner` filtrado recorta los HIJOS
   * a los que casan, así que cada fila de conversación volvería con SOLO la
   * etiqueta filtrada en `contact.tags`, no con las demás que también tiene
   * ese contacto — la bandeja perdería los otros chips de color de esa
   * conversación. Comprobado el 30/8/2026 contra la base local con el
   * equivalente en `tags` (`fetchTagsInUse`, más abajo): un `!inner` sobre
   * una relación to-many devuelve una fila por PADRE con todos sus hijos que
   * casan, no una por hijo — así que el riesgo de recorte real está del lado
   * de filtrar `conversations` con la etiqueta adentro del embed, no de leer
   * `tags`/`contact_tags` sueltas como hace este camino.
   *
   * Si `contactIds` también viene puesto (hoy ningún llamador combina los
   * dos), el resultado es la INTERSECCIÓN: los contactos de la etiqueta que
   * además están en la lista pedida.
   */
  tagId?: string;
  /**
   * Solo lo que tiene algo sin leer: `unread_count > 0 OR manually_unread` —
   * la misma definición de `isUnread` que usa el frontend. Sin condición de
   * estado a propósito, igual que `assignedTo`: una conversación CERRADA con
   * mensajes sin leer sigue sin leer, así que la píldora "No leídas" también
   * la muestra.
   */
  unreadOnly?: boolean;
  /**
   * Solo las asignadas a este perfil: la píldora "Mías". Sin condición de
   * estado a propósito — es cola y archivo personal a la vez, paridad con
   * `counts.mine` y con el corte que ya vivía en memoria antes de esta
   * entrega.
   */
  assignedTo?: string;
  /**
   * Solo lo derivado a un área: la píldora "Área" (16/11/2026, rework de Seba
   * v2). `"todas"` = cualquier área (`escalation_area is not null`); un área
   * concreta = `escalation_area = <área>`. Sin condición de estado, igual que
   * `assignedTo`. Usa el índice parcial `conversations_escalation_area_idx`.
   */
  escalationArea?: InboxAreaChoice;
  /**
   * Solo la píldora "Escaladas" (T1.5 del plan "La bandeja que no pierde",
   * 5/9/2026): `journey_stage = 'assigned' and ai_enabled = false and
   * status <> 'closed' and (last_reply_sender is distinct from 'agent' or
   * awaiting_reply)` — mismo predicado que `matchesFilter` (inbox-filters.ts)
   * vuelve a comprobar en memoria, y el mismo que cuenta `fetchInboxCounts`.
   *
   * Las primeras tres condiciones son `.eq()`/`.neq()` normales; la última
   * viaja como un grupo más de `orGroups` (ver más abajo) porque es una
   * disyunción propia, igual que `unreadOnly`/`pendingWindow: "stale"`.
   *
   * `last_reply_sender is distinct from 'agent'` no se traduce con `.neq()`
   * a secas: en SQL, comparar con `<>` contra una fila con `last_reply_sender
   * null` da `null` (ni verdadero ni falso), así que haría falta un
   * `last_reply_sender.is.null` aparte para no perder esas filas — y por eso
   * el grupo de abajo lleva los dos términos. `awaiting_reply` entra en el
   * mismo OR (no como condición aparte con AND) porque el matiz que trajo
   * esta píldora es justo ese: la IA manda un mensaje de cortesía al escalar
   * sin asesores disponibles, que SÍ cuenta como respuesta real
   * (`last_reply_sender = 'ai'`, `awaiting_reply` se apaga) sin que ningún
   * humano haya escrito nada — sin el `or`, esa conversación desaparecería
   * de "Escaladas" apenas la IA se despide.
   *
   * Usa el índice parcial `conversations_escalated_idx` (migración
   * 20260905010000, T0.1): su predicado (`journey_stage = 'assigned' and not
   * ai_enabled and status <> 'closed'`) calza exacto con las primeras tres
   * condiciones de acá.
   */
  escalatedOnly?: boolean;
  /**
   * Para la píldora "Sin dueño" (T1.6, plan "Ningún lead invisible"): cuando
   * el `select` de la llamada embebe `conversation_handoffs(...)`, esto
   * encadena `.order(..., {referencedTable}).limit(1, {referencedTable})`
   * para que PostgREST entregue SOLO el traspaso MÁS RECIENTE de cada conversación,
   * no la bitácora entera.
   *
   * Por qué esto no es un N+1 ni una consulta que fuerza el paginador (la
   * advertencia de T1.6): PostgREST resuelve "top 1 por grupo" en una
   * relación embebida con un LATERAL por fila, indexado por
   * `conversation_handoffs_conversation_id_created_at_idx` (la migración de
   * T1.1) — sigue siendo UNA consulta SQL, nunca recorre la bitácora
   * completa, y las filas que la piden ya llegaron acotadas por
   * `awaitingReplyOnly` antes de llegar acá. `false`/`undefined` (todo
   * llamador existente) no agrega ninguna cláusula nueva: el comportamiento
   * de los otros cuatro cortes queda exactamente igual.
   */
  embedLatestHandoff?: boolean;
  /**
   * "Habló hoy" **o** "no leída" (D1 del plan "Nada sin leer, un solo
   * catálogo y la factura Saint", 18/9/2026). Hasta esa fecha la fórmula
   * tenía solo la primera mitad (T1 del plan "Seis frentes del buzón",
   * 8/9/2026): con la bandeja en "solo hoy", un chat con mensajes SIN LEER
   * desaparecía de la lista y del conteo si su último mensaje era de ayer o
   * de antes, hasta que llegara otro mensaje o alguien tocara "Ver todo" —
   * "si el mensaje no está leído, no importa eso" fue el pedido del
   * cliente. `dayCutGroup` (definida más abajo, junto a
   * `fetchConversationRows`) arma el grupo de CUATRO términos: conversaciones
   * con `last_message_at` desde este instante ISO en adelante, o SIN
   * `last_message_at` todavía pero `created_at` desde ese instante — T6
   * (plan "Seis frentes del buzón") crea contactos y su conversación desde
   * la bandeja antes de que exista el primer mensaje, así que exigir solo
   * `last_message_at` las dejaría fuera de "hoy" el mismo día en que se
   * crean — o `unread_count > 0`, o `manually_unread`. Sigue habiendo UNA
   * sola fuente (`useInboxDay` → `dayStart`, `src/lib/use-inbox-day.ts`):
   * cambió la fórmula, no el número de relojes. `undefined` (todo llamador
   * antes de la tarea T1 del 8/9/2026) no agrega ninguna condición: la
   * bandeja abre en la medianoche de `America/Caracas` calculada por
   * `useInboxDay`, y el interruptor "Ver todo" del sidebar lo manda
   * `undefined` a propósito.
   *
   * Viaja como un grupo más de `orGroups` (igual que `unreadOnly`/
   * `pendingWindow: "stale"`/`escalatedOnly`/el cursor), nunca como un
   * `.or()` propio: dos `.or()` encadenados en la misma consulta no se
   * combinan de forma confiable en PostgREST (ver el comentario de
   * `orExpression` en `src/lib/ai/pgrst.ts`), así que este corte tiene que
   * entrar a la MISMA disyunción combinada que ya arma `fetchConversationRows`
   * para que "hoy o no leída" quede en AND con el resto de los cortes
   * (`unreadOnly`, el cursor de continuación, etc.) en vez de reemplazarlos.
   */
  since?: string;
}

/**
 * El recorrido de páginas, común a las dos formas de fila. Devuelve las filas
 * crudas para que cada llamador las mapee con lo que pidió.
 *
 * El recorrido INTERNO (las llamadas sin `limit`: tablero y Control de IA
 * vía `fetchBoardConversations`, y cualquier `fetchConversations` que junte
 * más de `CONVERSATIONS_PAGE_SIZE` filas) también avanza por cursor desde el
 * 29/8/2026: cada página interna pide `range(0, pageSize-1)` con el
 * predicado armado desde la última fila de la página anterior
 * (`cursorFromRow`), no un `range(rows.length, …)` posicional. Ese `from`
 * contaba posiciones sobre un conjunto que se movía entre peticiones — si
 * una fila SALÍA del conjunto (un chat que se cierra con `activeOnly`) entre
 * dos páginas internas, la fila que quedaba justo en el borde no la pedía
 * ninguna página: pérdida silenciosa, sin error.
 */
/**
 * El grupo OR de "habló hoy o no leída" que comparten `fetchConversationRows`
 * y `fetchInboxCounts` para el corte `since` (ver su comentario en
 * `FetchConversationsOptions`).
 *
 * D1 del plan "Nada sin leer, un solo catálogo y la factura Saint"
 * (18/9/2026): antes de esta fecha la fórmula tenía solo los primeros dos
 * términos, y un chat con mensajes sin leer se esfumaba de la bandeja "solo
 * hoy" apenas su último mensaje quedaba fuera del día — el agujero que
 * reportó el cliente ("si el mensaje no está leído, no importa eso"). Los
 * cuatro términos son alternativas: calzar con cualquiera alcanza para pasar
 * el corte. `unread_count`/`manually_unread` no llevan ninguna condición de
 * fecha a propósito — una no leída pasa el corte sin importar cuándo fue su
 * último mensaje, esa es la exigencia completa.
 */
function dayCutGroup(since: string): string[] {
  const sinceLiteral = pgrstLiteral(since);
  return [
    `last_message_at.gte.${sinceLiteral}`,
    `and(last_message_at.is.null,created_at.gte.${sinceLiteral})`,
    "unread_count.gt.0",
    "manually_unread.is.true",
  ];
}

/** Limita el canal antes de ordenar, contar, paginar o recortar coincidencias. */
function acotarCanal<T extends {
  is(columna: string, valor: null): T;
  not(columna: string, operador: "is", valor: null): T;
}>(consulta: T, canal: CanalBuzon): T {
  if (canal === "whatsapp") return consulta.is("instagram_channel_id", null);
  if (canal === "instagram") return consulta.not("instagram_channel_id", "is", null);
  return consulta;
}

async function fetchConversationRows<Raw extends CursorableRow>(
  supabase: SupabaseClient,
  select: string,
  {
    canal = "todos",
    limit,
    cursor,
    order = "recent",
    activeOnly,
    unassignedOnly,
    awaitingReplyOnly,
    neverRepliedOnly,
    pendingWindow,
    now,
    contactIds,
    ids,
    unreadOnly,
    assignedTo,
    escalationArea,
    escalatedOnly,
    embedLatestHandoff,
    tagId,
    since,
  }: FetchConversationsOptions
): Promise<Raw[]> {
  // `tagId` se resuelve primero, contra `contact_tags`, y de ahí en más viaja
  // como un `contactIds` más — ver el comentario de `tagId` en
  // `FetchConversationsOptions` sobre por qué NO es un embed filtrado en el
  // `select` de abajo. Si `contactIds` también vino puesto, el resultado es
  // la intersección de los dos.
  let resolvedContactIds = contactIds;
  if (tagId) {
    const { data: tagLinks, error: tagLinksError } = await supabase
      .from("contact_tags")
      .select("contact_id")
      .eq("tag_id", tagId)
      // El orden importa solo cuando la etiqueta pasa el tope, pero entonces
      // importa mucho: sin `order`, cuáles contactos quedan afuera lo decide
      // el plan de Postgres y puede cambiar entre dos consultas seguidas —la
      // misma etiqueta mostraría chats distintos sin que nadie tocara nada.
      // Por fecha de etiquetado descendente, lo que queda afuera es lo más
      // viejo, que es coherente con una bandeja que ordena por lo reciente.
      .order("created_at", { ascending: false })
      .limit(TAG_FILTER_CONTACT_LIMIT);

    if (tagLinksError) throw tagLinksError;

    const taggedContactIds = ((tagLinks ?? []) as { contact_id: string }[]).map(
      (row) => row.contact_id
    );
    resolvedContactIds = resolvedContactIds
      ? resolvedContactIds.filter((id) => taggedContactIds.includes(id))
      : taggedContactIds;
  }

  // `.in()` con lista vacía no es una consulta válida en PostgREST, y acá
  // además significa «nada que buscar»: no hay filas que devolver.
  if (
    (resolvedContactIds && resolvedContactIds.length === 0) ||
    (ids && ids.length === 0)
  )
    return [];

  // Se calcula una sola vez, antes de paginar: recalcularlo en cada vuelta
  // del `for` movería el corte mientras la bandeja todavía está bajando
  // páginas, y una fila podría quedar "fresh" en una página y "stale" en la
  // siguiente.
  const pendingWindowCutoff = pendingWindow ? freeformWindowCutoff(now) : undefined;

  const rows: Raw[] = [];

  // El cursor de ENTRADA (`options.cursor`) gobierna solo la primera vuelta
  // de este `for`. De ahí en más lo REEMPLAZA el de continuación (calculado
  // al final de cada vuelta, con la última fila de esa página): es un punto
  // más abajo en el mismo orden total, no uno adicional — sumar los dos
  // cursores multiplicaría los términos del `.or()` sin cambiar el conjunto
  // que describen.
  let pageCursor = cursor;

  for (;;) {
    // Con tope pedido, la última página se recorta para no traer de más.
    const pageSize = limit
      ? Math.min(CONVERSATIONS_PAGE_SIZE, limit - rows.length)
      : CONVERSATIONS_PAGE_SIZE;

    // Orden canónico de la bandeja: `last_message_at desc nulls last`, y
    // `id desc` como desempate. Sin el segundo `.order()` el empate queda
    // arbitrario para PostgREST — confirmado contra la base real: hay 3
    // empates de `last_message_at` en 1.851 filas (29/8/2026) — y un cursor
    // que solo mira `last_message_at` podría repetir o saltar cualquiera de
    // esas filas empatadas entre una página y la siguiente.
    //
    // Con `order: "oldest"` (T1.3, "Más antiguas") el mismo orden se da
    // vuelta entero, columna por columna: ascendente y con la zona nula AL
    // PRINCIPIO en vez de al final. Es el mismo desempate por `id`, solo que
    // en la otra dirección — ver el comentario de `order` en
    // `FetchConversationsOptions` para el porqué del cursor más abajo.
    const ascending = order === "oldest";
    let request = supabase
      .from("conversations")
      .select(select)
      .order("last_message_at", { ascending, nullsFirst: ascending })
      .order("id", { ascending });

    request = acotarCanal(request, canal);
    if (activeOnly) request = request.neq("status", "closed");
    if (unassignedOnly) request = request.is("assigned_agent_id", null);
    if (awaitingReplyOnly) request = request.eq("awaiting_reply", true);
    if (neverRepliedOnly) request = request.eq("has_reply", false);
    if (pendingWindow === "fresh") {
      request = request.gt("last_customer_message_at", pendingWindowCutoff!);
    }
    if (resolvedContactIds) request = request.in("contact_id", resolvedContactIds);
    if (ids) request = request.in("id", ids);
    if (assignedTo) request = request.eq("assigned_agent_id", assignedTo);
    if (escalationArea === "todas") request = request.not("escalation_area", "is", null);
    else if (escalationArea) request = request.eq("escalation_area", escalationArea);
    if (escalatedOnly) {
      request = request
        .eq("journey_stage", "assigned")
        .eq("ai_enabled", false)
        .neq("status", "closed");
    }
    if (embedLatestHandoff) {
      // Sin esto, `conversation_handoffs(...)` embebido en el `select` trae
      // TODA la bitácora de cada conversación. Con esto, Postgres resuelve
      // el LATERAL con el índice `(conversation_id, created_at desc)` y
      // entrega solo la fila más reciente — ver el comentario de
      // `embedLatestHandoff` en `FetchConversationsOptions`.
      // `referencedTable` y no `foreignTable`: el segundo está deprecado en
      // postgrest-js a favor del primero, mismo significado.
      request = request
        .order("created_at", { referencedTable: "conversation_handoffs", ascending: false })
        .limit(1, { referencedTable: "conversation_handoffs" });
    }

    // PostgREST junta con AND los parámetros repetidos de forma poco
    // predecible: dos `.or()` en la misma consulta no son fiables
    // (`orExpression`, src/lib/ai/pgrst.ts). `pendingWindow: "stale"`,
    // `unreadOnly` y el cursor son disyunciones propias; se acumulan acá y
    // se emiten juntas en una sola llamada.
    const orGroups: string[][] = [];

    if (pendingWindow === "stale") {
      // `last_customer_message_at is null` cae acá: sin fecha del cliente no
      // hay ventana abierta (fallar cerrado), mismo criterio que
      // `withinFreeformWindow` (dashboard.ts) — YA NO `buildInboxSections`
      // (inbox-sections.ts), que desde el 30/8/2026 parte "Pendientes" por
      // lectura, no por ventana de 24h. Lo que hoy amarra esta pata con la
      // de memoria es `ventana-24h-contrato.test.ts`.
      orGroups.push([
        `last_customer_message_at.lte.${pendingWindowCutoff}`,
        "last_customer_message_at.is.null",
      ]);
    }
    if (unreadOnly) orGroups.push(["unread_count.gt.0", "manually_unread.is.true"]);
    // Ver el comentario de `since` en `FetchConversationsOptions` y el de
    // `dayCutGroup` más arriba: D1 (18/9/2026) sumó los dos términos de "no
    // leída" al grupo de "hoy".
    if (since) orGroups.push(dayCutGroup(since));
    if (escalatedOnly) {
      orGroups.push([
        "last_reply_sender.neq.agent",
        "last_reply_sender.is.null",
        "awaiting_reply.is.true",
      ]);
    }

    if (pageCursor) {
      const idLiteral = pgrstLiteral(pageCursor.id);
      if (pageCursor.lastMessageAt !== null) {
        const dateLiteral = pgrstLiteral(pageCursor.lastMessageAt);
        if (ascending) {
          // "Más antiguas" (T1.3, 5/9/2026): filas con `last_message_at`
          // estrictamente mayor, o igual con `id` mayor (el desempate). Sin
          // tercer término para la zona nula: en ascendente esa zona va AL
          // PRINCIPIO, así que un cursor que YA tiene fecha significa que la
          // zona nula entera quedó atrás — nada que volver a buscar ahí.
          // Verificado contra PostgREST local el 5/9/2026 (ver el comentario
          // de `order` en `FetchConversationsOptions`).
          orGroups.push([
            `last_message_at.gt.${dateLiteral}`,
            `and(last_message_at.eq.${dateLiteral},id.gt.${idLiteral})`,
          ]);
        } else {
          // Verificado contra PostgREST local el 29/8/2026: filas con
          // `last_message_at` estrictamente menor, o igual con `id` menor
          // (el desempate), o en la zona nula (que ordena al final y sería
          // inalcanzable desde cualquier página con cursor no-nulo si faltara
          // este tercer término).
          orGroups.push([
            `last_message_at.lt.${dateLiteral}`,
            `and(last_message_at.eq.${dateLiteral},id.lt.${idLiteral})`,
            "last_message_at.is.null",
          ]);
        }
      } else if (ascending) {
        // El cursor sigue en la zona nula, pero acá esa zona va AL
        // PRINCIPIO: lo que falta es el resto de la zona nula (desempatada
        // por `id`) Y, a continuación, TODA la zona con fecha —sin el
        // segundo término (`not.is.null`) el cursor jamás cruzaría hacia
        // ella—. Simétrico al `else` de abajo, que resuelve el mismo cruce
        // para el orden descendente (ahí no hace falta: la zona con fecha ya
        // se agotó antes de llegar a la nula). Verificado contra PostgREST
        // local el 5/9/2026.
        orGroups.push([
          `and(last_message_at.is.null,id.gt.${idLiteral})`,
          "last_message_at.not.is.null",
        ]);
      } else {
        // El cursor ya está en la zona nula: lo que sigue es solo lo demás
        // sin fecha, desempatado por `id`.
        orGroups.push([`and(last_message_at.is.null,id.lt.${idLiteral})`]);
      }
    }

    if (orGroups.length > 0) request = request.or(orExpression(orGroups));

    // Siempre desde 0: lo que ya se entregó lo descarta el PREDICADO del
    // cursor, no una posición. Contar filas sobre un conjunto que se mueve
    // entre peticiones (`range(rows.length, …)`) era justo lo que perdía la
    // fila del borde cuando algo salía del conjunto activo a mitad de
    // camino. `pageSize` se sigue calculando igual arriba: el cursor
    // garantiza que las páginas no se solapan, así que el tope exacto
    // (`limit`) se preserva sin necesidad de contar posiciones.
    const { data, error } = await request.range(0, pageSize - 1);

    if (error) throw error;

    const page = (data as unknown as Raw[]) ?? [];
    rows.push(...page);

    // Página incompleta: no hay más filas que pedir.
    if (page.length < pageSize) break;
    if (limit && rows.length >= limit) break;

    // Solo se llega acá con la página COMPLETA (page.length === pageSize, y
    // pageSize >= 1): la última fila existe siempre, el cursor de
    // continuación no puede quedar nulo.
    pageCursor = cursorFromRow(page[page.length - 1]);
  }

  return rows;
}

export async function fetchConversations(
  supabase: SupabaseClient,
  options: FetchConversationsOptions = {}
): Promise<ConversationSummary[]> {
  const rows = await fetchConversationRows<RawConversationSummary>(
    supabase,
    CONVERSATION_LIST_SELECT,
    options
  );
  return rows.map(mapConversationSummary);
}

/**
 * Los chats abiertos para el tablero de «Casos» (T7, plan "La ronda del
 * cliente", 30/9/2026), con las etiquetas del contacto que definen su
 * columna. Tope de `CASE_BOARD_LIMIT`: se pide uno de más para saber si hubo
 * corte y que la pantalla lo diga, en vez de recortar en silencio.
 */
export async function fetchCaseBoard(
  supabase: SupabaseClient
): Promise<{ conversations: ConversationSummary[]; truncated: boolean }> {
  const { data, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_LIST_SELECT)
    // «Abiertos» = todo lo que no está cerrado (incluye `pending`), igual que
    // `activeOnly` de la bandeja (decisión del orquestador, 30/9/2026).
    .neq("status", "closed")
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(CASE_BOARD_LIMIT + 1);

  if (error) throw error;
  const rows = (data as unknown as RawConversationSummary[] | null) ?? [];
  return {
    conversations: rows.slice(0, CASE_BOARD_LIMIT).map(mapConversationSummary),
    truncated: rows.length > CASE_BOARD_LIMIT,
  };
}

/** La misma consulta, con la fila liviana del tablero y de Control de IA. */
export async function fetchBoardConversations(
  supabase: SupabaseClient,
  options: FetchConversationsOptions = {}
): Promise<BoardConversation[]> {
  const rows = await fetchConversationRows<RawBoardConversation>(
    supabase,
    CONVERSATION_BOARD_SELECT,
    options
  );
  return rows.map(mapBoardConversation);
}

/** La forma cruda de un candidato a "Sin dueño": lo justo para decidir, nada de lo que pinta la fila. */
interface RawUnassignedCandidate {
  id: string;
  last_message_at: string | null;
  awaiting_reply: boolean;
  /** A lo sumo un elemento: `embedLatestHandoff` lo garantiza (ver `FetchConversationsOptions`). */
  conversation_handoffs: { to_kind: string; created_at: string }[];
}

/**
 * Los ids de la píldora "Sin dueño" (T1.6 del plan "Ningún lead invisible"):
 * `awaiting_reply = true` cuyo ÚLTIMO traspaso en `conversation_handoffs` fue
 * a `unassigned` — el sistema soltó la conversación y nadie la retomó desde
 * entonces.
 *
 * CAMINO (a) del reporte de T1.6, no (b): candidatos acotados por
 * `awaiting_reply = true` (el mismo filtro e índice parcial que ya usa
 * "Pendientes", ver `fetchInboxCounts`), cruzados con el traspaso más
 * reciente de cada uno EN LA MISMA consulta gracias a
 * `embedLatestHandoff` — nunca se toca la bitácora completa (la advertencia
 * de T1.6 sobre timeouts contra 10.000 filas), y `fetchConversationRows` es
 * el mismo motor con paginación por cursor que usan los otros cuatro cortes:
 * si algún día los candidatos pasan de `CONVERSATIONS_PAGE_SIZE`, sigue
 * paginando solo internamente, sin ningún tope arbitrario acá. Por eso esto
 * entrega el conjunto REAL completo — conteo y lista a la vez — y no una
 * primera página recortada.
 *
 * `isUnassignedLead` (inbox-filters.ts) es la única regla de negocio: pura,
 * sin Supabase, probada aparte con traspasos fabricados a mano.
 *
 * Lo que SÍ queda fuera del alcance de esta tarea: la paginación
 * INCREMENTAL de esta píldora desde el navegador. Eso vive en
 * `inbox-sidebar.tsx` (`pillQueryOptions`/`resolvedOnServer`, el mismo
 * mecanismo que ya usan "Pendientes"/"No leídas"/"Mías") y ese archivo no
 * está entre los que T1.6 puede tocar — ver el reporte de la tarea.
 */
async function fetchUnassignedConversationIds(
  supabase: SupabaseClient,
  since?: string,
  canal?: CanalBuzon
): Promise<string[]> {
  const rows = await fetchConversationRows<RawUnassignedCandidate>(
    supabase,
    "id, last_message_at, awaiting_reply, conversation_handoffs(to_kind, created_at)",
    { awaitingReplyOnly: true, embedLatestHandoff: true, since, canal }
  );

  return rows
    .filter((row) =>
      isUnassignedLead(
        row.awaiting_reply,
        row.conversation_handoffs.map((h) => ({ toKind: h.to_kind, createdAt: h.created_at }))
      )
    )
    .map((row) => row.id);
}

/**
 * Las conversaciones de "Sin dueño", ya en la forma de fila de bandeja.
 *
 * Dos consultas y no una: los ids acá arriba (con la bitácora embebida) y
 * las filas completas acá abajo, vía `fetchConversations(..., { ids })` —
 * `CONVERSATION_LIST_SELECT` (la fila que de verdad pinta la lista, viaja
 * por decenas en cada respuesta) no tiene por qué cargar
 * `conversation_handoffs` para dibujarse.
 *
 * Sirve para las dos cosas que pide la píldora: la lista (esto) y el
 * contador (`.length` de esto, o de `fetchUnassignedConversationIds` si solo
 * hace falta el número).
 */
export async function fetchUnassignedConversations(
  supabase: SupabaseClient,
  { tagId, since, canal }: { tagId?: string; since?: string; canal?: CanalBuzon } = {}
): Promise<ConversationSummary[]> {
  const ids = await fetchUnassignedConversationIds(supabase, since, canal);
  // La etiqueta baja hasta la consulta y no se filtra después en el
  // componente: son dos cortes de base (los ids sin dueño y los contactos con
  // la etiqueta) y `fetchConversations` ya sabe combinarlos. Filtrarlo arriba
  // significaría traerse el conjunto entero de "Sin dueño" para descartar la
  // mayor parte en el navegador, y dejaría circulando por el estado filas que
  // no se van a pintar. `since` NO se repite en esta segunda consulta: los
  // `ids` que trajo `fetchUnassignedConversationIds` ya salieron del mismo
  // corte de "hoy" — pedirlo de nuevo acá sería filtrar dos veces el mismo
  // conjunto por el mismo criterio.
  return fetchConversations(supabase, { ids, tagId, canal });
}

/**
 * Una sola fila de lista, por id.
 *
 * Es la contraparte de `fetchConversation` para las vistas que solo pintan
 * filas: cuando el evento de tiempo real trae un cambio que la fila no
 * resuelve sola —cambió el asesor asignado, se cerró la venta—, esto cuesta
 * ~1 KB en vez de volver a bajar la lista entera.
 */
export async function fetchConversationRow(
  supabase: SupabaseClient,
  conversationId: string
): Promise<ConversationSummary | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_LIST_SELECT)
    .eq("id", conversationId)
    .maybeSingle();

  if (error) throw error;
  return data ? mapConversationSummary(data as unknown as RawConversationSummary) : null;
}

/**
 * El id de la conversación más reciente de un teléfono, o `null` si no hay
 * contacto o el contacto no tiene ninguna.
 *
 * Nace del botón "Abrir el chat de {newPhone}" del aviso de cambio de número
 * (D2, "El cliente que cambió de número", 6/9/2026; botón del 8/9/2026):
 * cuando el número nuevo YA tenía contacto, el webhook no fusiona nada y deja
 * un `system_event` en el hilo viejo — esto es lo que resuelve a qué
 * conversación saltar. Dos consultas y no un join porque `contacts` y
 * `conversations` son las tablas de siempre y esto no corre en un listado:
 * es un clic aislado.
 *
 * El UNIQUE de `conversations` es `(contact_id, whatsapp_channel_id)`, así
 * que un contacto puede tener más de una fila (un canal distinto, o una
 * cerrada y otra abierta) — se abre la más reciente por `last_message_at`.
 */
export async function fetchConversationIdByPhone(
  supabase: SupabaseClient,
  phone: string
): Promise<string | null> {
  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("id")
    .eq("phone_number", phone)
    .maybeSingle();

  if (contactError) throw contactError;
  if (!contact) return null;

  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id")
    .eq("contact_id", contact.id)
    .is("instagram_channel_id", null)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  if (conversationError) throw conversationError;
  return conversation?.id ?? null;
}

/** La misma fila suelta, en la forma liviana del tablero. */
export async function fetchBoardConversationRow(
  supabase: SupabaseClient,
  conversationId: string
): Promise<BoardConversation | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_BOARD_SELECT)
    .eq("id", conversationId)
    .maybeSingle();

  if (error) throw error;
  return data ? mapBoardConversation(data as unknown as RawBoardConversation) : null;
}

export async function fetchConversation(
  supabase: SupabaseClient,
  conversationId: string
): Promise<Conversation | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_DETAIL_SELECT)
    .eq("id", conversationId)
    .maybeSingle();

  if (error) throw error;
  return data ? mapConversation(data as unknown as RawConversation) : null;
}

/**
 * Los contadores de las píldoras de la bandeja. Antes se contaban sobre la
 * lista cargada; con la bandeja paginada la lista es una ventana, y contar
 * sobre una ventana miente. Esto le pregunta a la base cinco conteos sin
 * filas (`head: true`), que cuestan lo mismo con 600 conversaciones que con
 * 60.000, más la lista de "Sin dueño" (que sí trae filas — ver su comentario
 * más abajo).
 *
 * `pending`/`pendingStale` datan de la reforma del 28/8/2026 (píldoras
 * "Pendientes"/"Lo mío"/"Todos"). La reforma siguiente esa misma tarde le
 * quitó a `pending` su píldora en la bandeja (quedó Todos/No leídas/Mías) y
 * lo dejó solo para el panel de inicio; la tercera reforma, el 30/8/2026,
 * se la devolvió —medida contra producción: "No leídas" resultó subconjunto
 * ESTRICTO de "Pendientes", así que 231 chats leídos-y-sin-responder no
 * tenían ninguna píldora que los alcanzara—, así que hoy `pending` sirve a
 * las dos vistas otra vez. `unread` es el conteo de la segunda reforma,
 * para la píldora "No leídas". `escalated` es de T1.5 (5/9/2026, plan "La
 * bandeja que no pierde"), para la píldora "Escaladas". `mineUnread` es de
 * T3 ("Los números del día", 10/9/2026), para la tarjeta "Tuyas sin leer"
 * del panel de inicio.
 */
export interface InboxCounts {
  /**
   * Total de la píldora "Pendientes" (bandeja y panel de inicio):
   * `awaiting_reply and status <> 'closed'`, sin condición de asesor (a
   * propósito — ver la migración 20260828020000). Cuenta contra toda la
   * base, no contra lo que la bandeja tenga cargado.
   */
  pending: number;
  /** El subconjunto de `pending` que ya se salió de la ventana de 24 h de Meta (panel de inicio). */
  pendingStale: number;
  /** Asignadas al asesor que mira la pantalla: la píldora "Mías". */
  mine: number;
  /**
   * Total de la píldora "No leídas": mismo predicado OR que `unreadOnly` de
   * `FetchConversationsOptions` (`unread_count > 0 OR manually_unread`), sin
   * condición de estado a propósito — una conversación cerrada con mensajes
   * sin leer sigue contando.
   */
  unread: number;
  /**
   * "Tuyas sin leer" del panel de inicio (T3, "Los números del día",
   * 10/9/2026): el mismo OR de `unread` pero además `assigned_agent_id =
   * viewerId` — las conversaciones que el asesor tiene asignadas y todavía no
   * leyó, para no obligarlo a cruzar "Mías" con "No leídas" a mano. Mismo
   * criterio "sin condición de estado" que `unread`: una asignada y cerrada
   * con mensajes sin leer sigue contando.
   */
  mineUnread: number;
  /**
   * Total de la píldora "Sin dueño": conversaciones que siguen esperando y
   * cuya ÚLTIMA fila de `conversation_handoffs` las dejó sin nadie a cargo.
   *
   * Es el único contador que no sale de un `count` de Postgres sino del
   * largo de la lista ya resuelta, y es a propósito: el corte no es una
   * columna de `conversations` —vive en la bitácora— así que contar y listar
   * cuestan lo mismo. Traer el conjunto y medirlo evita dos consultas que
   * podrían además contradecirse entre sí. En la Etapa 2, con `owner_kind`
   * como columna, vuelve a ser un `count` igual que sus vecinos.
   */
  unassigned: number;
  /**
   * Total de la píldora "Escaladas" (T1.5, 5/9/2026): mismo predicado que
   * `escalatedOnly` de `FetchConversationsOptions` y que `matchesFilter`
   * (inbox-filters.ts) — `journey_stage = 'assigned' and ai_enabled = false
   * and status <> 'closed' and (last_reply_sender is distinct from 'agent'
   * or awaiting_reply)`. A diferencia de `unassigned`, este SÍ es un `count`
   * de Postgres: el corte vive en columnas de `conversations`
   * (`journey_stage`/`ai_enabled`/`last_reply_sender`/`awaiting_reply`), no
   * en la bitácora de traspasos.
   */
  escalated: number;
}

export async function fetchInboxCounts(
  supabase: SupabaseClient,
  viewerId: string,
  now: number = Date.now(),
  { since, canal = "todos" }: { since?: string; canal?: CanalBuzon } = {}
): Promise<InboxCounts> {
  const cutoff = freeformWindowCutoff(now);
  const count = () => acotarCanal(
    supabase.from("conversations").select("id", { count: "exact", head: true }),
    canal
  );

  // "Habló hoy o no leída" (D1 del plan "Nada sin leer, un solo catálogo y
  // la factura Saint", 18/9/2026): el mismo grupo de CUATRO términos que
  // arma `dayCutGroup` para `fetchConversationRows` (ver su comentario y el
  // de `since` en `FetchConversationsOptions`) — se combina con el `.or()`
  // propio de cada conteo (cuando lo tiene) en una sola llamada vía
  // `orExpression`, nunca como un segundo `.or()` encadenado (PostgREST no
  // combina de forma confiable dos `.or()` en la misma consulta). `null` con
  // "Ver todo" (`since` sin valor): los conteos vuelven a mirar toda la
  // base, igual que antes de esta tarea — por eso cada consulta de abajo
  // solo agrega `.or()` cuando `dayCut` o su propio grupo existen, nunca
  // incondicional. En "unread"/"mineUnread" el grupo NO se cruza (ver más
  // abajo, D1): una fila no leída ya pasa el corte por sí sola —cruzarlo ahí
  // era, hasta esta fecha, lo que hacía desaparecer del CONTEO "No leídas"
  // justo lo que esa píldora existe para mostrar cuando su último mensaje
  // quedaba fuera de "hoy".
  const dayCut = since ? dayCutGroup(since) : null;

  let pendingQuery = count().eq("awaiting_reply", true).neq("status", "closed");
  if (dayCut) pendingQuery = pendingQuery.or(orExpression([dayCut]));

  // Mismo predicado de "Pendientes" más el corte de ventana invertido, con
  // el mismo criterio de "fallar cerrado" que `withinFreeformWindow`: lo
  // sin fecha de cliente también cuenta como fuera de la ventana. En la
  // práctica `awaiting_reply` ya garantiza la fecha no nula (columna
  // generada), pero el filtro no depende de esa garantía.
  const pendingStaleGroups: string[][] = [
    [`last_customer_message_at.lte.${cutoff}`, "last_customer_message_at.is.null"],
  ];
  if (dayCut) pendingStaleGroups.push(dayCut);
  const pendingStaleQuery = count()
    .eq("awaiting_reply", true)
    .neq("status", "closed")
    .or(orExpression(pendingStaleGroups));

  let mineQuery = count().eq("assigned_agent_id", viewerId);
  if (dayCut) mineQuery = mineQuery.or(orExpression([dayCut]));

  // D1 (18/9/2026): SIN cruzar `dayCut` acá a propósito (ver el comentario
  // de arriba, donde se calcula) — el grupo de día ya incluye
  // `unread_count.gt.0`/`manually_unread.is.true`, así que cruzarlo con el
  // OR propio de "No leídas" es una condición redundante que, antes de esta
  // fecha, dejaba afuera del CONTEO una conversación no leída cuyo último
  // mensaje quedaba fuera de "hoy" — el mismo agujero que R1 le cerró a la
  // LISTA.
  const unreadGroups: string[][] = [["unread_count.gt.0", "manually_unread.is.true"]];
  // Cerca del final del Promise.all para no correr los índices que ya usan
  // los tests de "pending"/"pendingStale"/"mine".
  const unreadQuery = count().or(orExpression(unreadGroups));

  // "Tuyas sin leer" (T3, "Los números del día", 10/9/2026): mismo OR que
  // "unread" de arriba, más `assigned_agent_id = viewerId` por `.eq()` (se
  // combina con AND, como el resto de las condiciones sueltas de esta
  // función). Va justo al lado de "unread" en el Promise.all, a propósito —
  // mismo motivo del comentario de arriba. Tampoco cruza `dayCut`, por el
  // mismo motivo que "unread".
  const mineUnreadGroups: string[][] = [["unread_count.gt.0", "manually_unread.is.true"]];
  const mineUnreadQuery = count()
    .eq("assigned_agent_id", viewerId)
    .or(orExpression(mineUnreadGroups));

  // "Escaladas" (T1.5, 5/9/2026), después de "unread" por el mismo motivo:
  // mismo predicado que `escalatedOnly` (`FetchConversationsOptions`) y que
  // `matchesFilter` (inbox-filters.ts) — ver el comentario de `escalated`
  // en `InboxCounts` para el porqué del `or` final.
  const escalatedGroups: string[][] = [
    ["last_reply_sender.neq.agent", "last_reply_sender.is.null", "awaiting_reply.is.true"],
  ];
  if (dayCut) escalatedGroups.push(dayCut);
  const escalatedQuery = count()
    .eq("journey_stage", "assigned")
    .eq("ai_enabled", false)
    .neq("status", "closed")
    .or(orExpression(escalatedGroups));

  const [pending, pendingStale, mine, unread, mineUnread, escalated, sinDueno] = await Promise.all([
    pendingQuery,
    pendingStaleQuery,
    mineQuery,
    unreadQuery,
    mineUnreadQuery,
    escalatedQuery,
    // Al final por el mismo motivo que "unread": no compite con los índices
    // que las otras cinco acaban de usar. Devuelve ids, no un conteo — ver
    // el comentario de `unassigned` en InboxCounts.
    fetchUnassignedConversationIds(supabase, since, canal),
  ]);

  const first = [pending, pendingStale, mine, unread, mineUnread, escalated].find((r) => r.error);
  if (first?.error) throw first.error;

  return {
    pending: pending.count ?? 0,
    pendingStale: pendingStale.count ?? 0,
    mine: mine.count ?? 0,
    unread: unread.count ?? 0,
    mineUnread: mineUnread.count ?? 0,
    escalated: escalated.count ?? 0,
    unassigned: sinDueno.length,
  };
}

/**
 * Los ids que el agente que mira tiene fijados (T2.2 del plan "La bandeja
 * que no pierde", 5/9/2026): `conversation_pins`, hasta tres por agente.
 *
 * `agentId` viaja explícito en el `.eq()`, aunque la RLS de la tabla
 * (`agent_id = auth.uid()`) ya filtra lo mismo del lado de la base — mismo
 * patrón que `fetchInboxCounts(supabase, viewerId, ...)`: la condición
 * explícita es lo que un mock de `supabase.from(...).select(...).eq(...)` en
 * los tests puede afirmar con `toHaveBeenCalledWith`, y no depende de que el
 * fake reproduzca RLS.
 *
 * Devuelve un `Set`, no un arreglo: `applyInboxFilters` (inbox-filters.ts)
 * solo necesita responder "¿está fijada?" por id, y un `Set` es lo que esa
 * pregunta pide sin tener que armarlo de nuevo en cada llamador.
 */
export async function fetchPinnedIds(
  supabase: SupabaseClient,
  agentId: string
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("conversation_pins")
    .select("conversation_id")
    .eq("agent_id", agentId);
  if (error) throw error;
  return new Set((data ?? []).map((row) => row.conversation_id as string));
}

/** Tope de contactos que aporta la búsqueda por nombre, usuario o número. */
export const CONTACT_SEARCH_LIMIT = 40;

/**
 * Las conversaciones que responden a una búsqueda, estén o no cargadas en la
 * bandeja. Con la lista paginada, buscar solo sobre lo que está en pantalla
 * escondería justo lo que se busca: lo viejo. Se combinan los dos caminos
 * que ya existen —el contacto (nombre, usuario, número) acá y el contenido de los
 * mensajes vía `search_conversations_by_message`, cuyos ids llegan en
 * `messageHitIds`— y se devuelven como filas de lista normales.
 *
 * El nombre se compara sin acentos ni mayúsculas (F13, 5/9/2026): «jose»
 * encuentra a «José» aunque el contacto no esté cargado en pantalla. Antes
 * comparaba `display_name`/`profile_name`/`phone_number` con un `ilike`
 * directo —lo que la sección Clientes sigue haciendo— y solo el filtro en
 * memoria de la bandeja normalizaba; por eso la búsqueda contra la base
 * (esta función) no encontraba lo que ya había salido de la ventana
 * cargada. `contacts.search_text` (20260905020000) es esas tres columnas
 * juntas, sin acentos y en minúsculas, con `public.immutable_unaccent` —el
 * mismo wrapper de `products.search_text`/`messages.search_text`—, y
 * `normalizeForSearch` (`message-search.ts`) normaliza el término en el
 * cliente con el mismo criterio para que la comparación calce.
 */
export async function searchConversationSummaries(
  supabase: SupabaseClient,
  query: string,
  messageHitIds: string[],
  { canal = "todos" }: { canal?: CanalBuzon } = {}
): Promise<ConversationSummary[]> {
  const normalizado = normalizeForSearch(query).trim();
  const filtros = [`search_text.ilike.${pgrstLiteral(`%${normalizado}%`)}`];
  const usuario = normalizado.replace(/^@/, "");
  if (canal !== "whatsapp" && /^[a-z0-9_.]+$/.test(usuario)) {
    const literal = pgrstLiteral(`%${usuario.replaceAll("_", "\\_")}%`);
    filtros.push(`instagram_username.ilike.${literal}`);
  }

  const { data, error } = await acotarCanal(supabase.from("contacts").select("id"), canal)
    .or(filtros.join(","))
    .limit(CONTACT_SEARCH_LIMIT);

  if (error) throw error;
  const contactIds = ((data ?? []) as { id: string }[]).map((row) => row.id);

  const [byContact, byMessage] = await Promise.all([
    fetchConversations(supabase, { contactIds, limit: CONTACT_SEARCH_LIMIT, canal }),
    fetchConversations(supabase, { ids: messageHitIds, canal }),
  ]);

  const seen = new Set(byContact.map((c) => c.id));
  return [...byContact, ...byMessage.filter((c) => !seen.has(c.id))];
}

/**
 * Las ventas cerradas (ganadas o devueltas), más recientes primero.
 *
 * Es la consulta que la sección Ventas hacía al revés: pedía el histórico
 * completo de conversaciones para quedarse con las vendidas. El filtro ahora
 * es de la base, y la fila trae la ficha del contacto que el detalle de la
 * venta sí muestra — pero ni canal, ni etiquetas, ni nada de bandeja.
 */
const SALE_SELECT = `
  id, deal_status, deal_closed_at, deal_payment_proof_url, deal_verified,
  deal_verified_at, deal_payment_method, created_at,
  order:orders(total_amount, currency, saint_invoice_number),
  contact:contacts(id, phone_number, display_name, profile_name, avatar_url,
    cedula_type, cedula_number, state, city, address),
  deal_verified_by:agents!conversations_deal_verified_by_fkey(id, display_name),
  deal_closed_by:agents!conversations_deal_closed_by_fkey(id, display_name)
`;

/**
 * Qué etiquetas de reclamo tiene cada contacto («Reclamo · …», ver
 * dashboard.ts).
 *
 * Dos consultas chicas y planas en vez de embeber `contact_tags(tag:tags())`
 * en cada fila del tablero: esa es una relación anidada que PostgREST
 * resuelve con un lateral por fila, y el tablero pide cientos. Acá el
 * catálogo de etiquetas tiene decenas de filas y los contactos con reclamo
 * son pocos. Es el mismo patrón de dos pasos que `fetchBuyerContactIds` en
 * la sección Clientes.
 *
 * El catálogo se trae entero y se filtra con `isTicketTag`, el mismo
 * criterio que usa la vista: un `ilike 'reclamo%'` en SQL no ignora los
 * acentos y se dejaría fuera una etiqueta escrita «Réclamo».
 */
export async function fetchTicketTags(supabase: SupabaseClient): Promise<TicketTagsByContact> {
  const { data: tagRows, error: tagError } = await supabase
    .from("tags")
    .select("id, label, color");

  if (tagError) throw tagError;

  const ticketTags = new Map(
    ((tagRows ?? []) as RawTag[]).map(mapTag).filter(isTicketTag).map((tag) => [tag.id, tag])
  );
  if (ticketTags.size === 0) return new Map();

  const { data: linkRows, error: linkError } = await supabase
    .from("contact_tags")
    .select("contact_id, tag_id")
    .in("tag_id", [...ticketTags.keys()]);

  if (linkError) throw linkError;

  const byContact = new Map<string, Tag[]>();
  for (const link of (linkRows ?? []) as { contact_id: string; tag_id: string }[]) {
    const tag = ticketTags.get(link.tag_id);
    if (!tag) continue;
    const current = byContact.get(link.contact_id);
    if (current) current.push(tag);
    else byContact.set(link.contact_id, [tag]);
  }

  return byContact;
}

export interface DashboardConversations {
  conversations: BoardConversation[];
  ticketTags: TicketTagsByContact;
}

/**
 * Lo que mira el tablero: el trabajo vivo (nada cerrado) más los reclamos,
 * abiertos o resueltos — la estadística de reclamos compara los dos. Ninguno
 * de los dos conjuntos crece con el histórico de conversaciones: uno es la
 * carga del día y el otro son contactos etiquetados a mano.
 */
export async function fetchDashboardConversations(
  supabase: SupabaseClient
): Promise<DashboardConversations> {
  const ticketTags = await fetchTicketTags(supabase);
  const ticketContactIds = [...ticketTags.keys()];

  const [active, tickets] = await Promise.all([
    fetchBoardConversations(supabase, { activeOnly: true }),
    fetchBoardConversations(supabase, { contactIds: ticketContactIds }),
  ]);

  const seen = new Set(active.map((c) => c.id));
  return {
    conversations: [...active, ...tickets.filter((c) => !seen.has(c.id))],
    ticketTags,
  };
}

export async function fetchSales(supabase: SupabaseClient): Promise<Sale[]> {
  const rows: RawSale[] = [];
  let from = 0;

  // Paginado por el mismo motivo que `fetchConversations`: PostgREST corta
  // en silencio. El día que las ventas pasen de mil, la sección pedirá
  // ventana propia; mientras tanto esto no las pierde.
  for (;;) {
    const { data, error } = await supabase
      .from("conversations")
      .select(SALE_SELECT)
      .in("deal_status", ["won", "returned"])
      .order("deal_closed_at", { ascending: false, nullsFirst: false })
      .range(from, from + CONVERSATIONS_PAGE_SIZE - 1);

    if (error) throw error;

    const page = (data as unknown as RawSale[]) ?? [];
    rows.push(...page);

    if (page.length < CONVERSATIONS_PAGE_SIZE) break;
    from += CONVERSATIONS_PAGE_SIZE;
  }

  return rows.map(mapSale);
}

// PostgREST (el API REST de Supabase) limita cada respuesta a un máximo de
// filas (1000 por defecto). Sin `.range()`, una conversación con más
// mensajes que ese límite se trunca en silencio (sin error). Paginamos
// explícitamente con este tamaño de página hasta agotar los resultados.
const MESSAGES_PAGE_SIZE = 1000;

const MESSAGE_SELECT = `id, conversation_id, direction, sender_type, message_type, content, template_name,
         media_url, is_internal_note, whatsapp_status, whatsapp_error_code, whatsapp_error_detail,
         reaction_emoji, reply_to_message_id, payload, created_at,
         reading:message_readings(kind, status, text, fields, created_at),
         sender_agent:agents(id, display_name, full_name, avatar_url, role, is_active)`;

/**
 * Cuántos mensajes se pintan al abrir un chat.
 *
 * Abrir una conversación traía su historial completo: en un hilo viejo son
 * miles de filas que viajan al navegador cada vez que se hace clic, para
 * mostrar una pantalla que entra en pocas decenas. Lo anterior sigue estando
 * y se pide con `fetchMessagesBefore` al subir.
 */
export const CHAT_MESSAGES_WINDOW = 100;

export interface FetchMessagesOptions {
  /** Trae solo los últimos N mensajes, en orden cronológico. */
  limit?: number;
}

/**
 * Los últimos `limit` mensajes anteriores a `beforeCreatedAt`, en orden
 * cronológico. Es lo que permite acotar la ventana inicial sin esconderle
 * nada al asesor: el historial viejo se carga cuando lo pide.
 */
export async function fetchMessagesBefore(
  supabase: SupabaseClient,
  conversationId: string,
  beforeCreatedAt: string,
  limit: number = CHAT_MESSAGES_WINDOW
): Promise<Message[]> {
  const { data, error } = await supabase
    .from("messages")
    .select(MESSAGE_SELECT)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .lt("created_at", beforeCreatedAt)
    .limit(limit);

  if (error) throw error;

  // Se piden DESCENDENTES —los más nuevos de ese tramo— y se invierten para
  // que la conversación se lea de arriba hacia abajo.
  return [...((data as unknown as RawMessage[]) ?? [])].reverse().map(mapMessage);
}

export async function fetchMessages(
  supabase: SupabaseClient,
  conversationId: string,
  options: FetchMessagesOptions = {}
): Promise<Message[]> {
  // Ventana: una sola consulta, sin recorrer el historial entero.
  if (options.limit) {
    const { data, error } = await supabase
      .from("messages")
      .select(MESSAGE_SELECT)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(options.limit);

    if (error) throw error;
    return [...((data as unknown as RawMessage[]) ?? [])].reverse().map(mapMessage);
  }

  const allRows: RawMessage[] = [];
  let from = 0;

  // El orden por `created_at` ya es estable para la paginación en la
  // práctica: `created_at` se asigna con `now()` al insertar y no se
  // repite entre mensajes de una misma conversación en este esquema. Si
  // en el futuro pudiera haber empates (p.ej. inserciones en lote con el
  // mismo timestamp), habría que añadir un desempate secundario por `id`
  // (que es un UUID, no ordenable de forma útil) o por una columna
  // secuencial dedicada para garantizar `.range()` consistente entre páginas.
  for (;;) {
    const to = from + MESSAGES_PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from("messages")
      .select(MESSAGE_SELECT)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true })
      .range(from, to);

    if (error) throw error;

    const page = (data as unknown as RawMessage[]) ?? [];
    allRows.push(...page);

    if (page.length < MESSAGES_PAGE_SIZE) break;
    from += MESSAGES_PAGE_SIZE;
  }

  return allRows.map(mapMessage);
}

export async function fetchNotes(supabase: SupabaseClient, contactId: string): Promise<Note[]> {
  const { data, error } = await supabase
    .from("notes")
    .select(
      `id, contact_id, content, created_at,
       agent:agents(id, display_name, full_name, avatar_url, role, is_active)`
    )
    .eq("contact_id", contactId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data as unknown as RawNote[]).map(mapNote);
}

/** Cotizaciones reales que la IA le dio al cliente en esta conversación, más recientes primero. */
export async function fetchConversationQuotes(
  supabase: SupabaseClient,
  conversationId: string
): Promise<ConversationQuote[]> {
  const { data, error } = await supabase
    .from("conversation_quotes")
    .select("id, product_id, product_name, price_usd, price_bs, bcv_rate, quoted_at")
    .eq("conversation_id", conversationId)
    .order("quoted_at", { ascending: false })
    .limit(20);

  if (error) throw error;
  return (data as RawConversationQuote[]).map(mapConversationQuote);
}

/**
 * Carrito persistente de la conversación (T8, plan "Seba encuentra, no
 * insiste, y el mostrador no deja a nadie esperando", 28/9/2026): cada
 * renglón con su producto completo y, si vino de una cotización de Seba, el
 * precio que se cotizó (`quotedPriceUsd`, solo para el aviso «cotizado $X ·
 * hoy $Y» — el precio que cuenta es el vigente, ver `conversation-cart.ts`).
 * Orden de llegada: el renglón nuevo queda abajo. Propaga el error: un
 * carrito que no se pudo leer NO se pinta como vacío.
 */
interface RawCartItem {
  id: string;
  conversation_id: string;
  product_id: string;
  quantity: number;
  origin: ConversationCartItem["origin"];
  quote_id: string | null;
  /** 14/10/2026: la columna es `not null` con check, pero un valor raro se lee como promoción. */
  price_kind?: string | null;
  added_by: string | null;
  created_at: string;
  updated_at: string;
  quote: { price_usd: number | string } | null;
  product: RawProduct;
}

export async function fetchCart(
  supabase: SupabaseClient,
  conversationId: string
): Promise<ConversationCartItem[]> {
  const { data, error } = await supabase
    .from("conversation_cart_items")
    .select(
      `id, conversation_id, product_id, quantity, origin, quote_id, price_kind, added_by, created_at, updated_at,
       quote:conversation_quotes(price_usd),
       product:products(${PRODUCT_SELECT})`
    )
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    // Desempate estable: "Agregar cotizaciones" inserta varios renglones en
    // una sola sentencia y todos comparten `created_at`; sin esto el orden de
    // la lista podría saltar de un refresco a otro.
    .order("id", { ascending: true });

  if (error) throw error;
  return ((data ?? []) as unknown as RawCartItem[]).map((row) => ({
    id: row.id,
    conversationId: row.conversation_id,
    productId: row.product_id,
    quantity: row.quantity,
    origin: row.origin,
    quoteId: row.quote_id,
    quotedPriceUsd: row.quote ? Number(row.quote.price_usd) : null,
    // Defensivo: solo "estandar" cobra el envío; cualquier otra cosa es promoción.
    priceKind: row.price_kind === "estandar" ? "estandar" : "promocion",
    addedBy: row.added_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    product: mapProduct(row.product, supabase),
  }));
}

export async function fetchTemplates(
  supabase: SupabaseClient,
  channelId: string
): Promise<WhatsappTemplate[]> {
  const { data, error } = await supabase
    .from("templates")
    .select("id, name, language, category, body_preview, status")
    .eq("whatsapp_channel_id", channelId)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return (data as RawTemplate[]).map(mapTemplate);
}

/**
 * La salud del número de WhatsApp (T3.4, 5/9/2026): calidad, límite de
 * mensajería, restricciones de cuenta y cuándo llegó el último webhook de
 * cualquiera de esas dos cosas. Prefiere el canal `connected` -- el que de
 * verdad envía -- y si no hay ninguno (demo, o a mitad de la puesta en
 * producción) cae al primero que exista, para que el panel tenga algo que
 * enseñar en vez de desaparecer. Null solo si no hay ningún canal creado.
 */
export async function fetchWhatsappChannelHealth(
  supabase: SupabaseClient
): Promise<WhatsappChannelHealth | null> {
  const columns = "id, label, quality_rating, messaging_limit, account_restrictions, health_updated_at";

  const { data: connected, error: connectedError } = await supabase
    .from("whatsapp_channels")
    .select(columns)
    .eq("status", "connected")
    .order("created_at", { ascending: true })
    .limit(1);

  if (connectedError) throw connectedError;
  const connectedRow = (connected as RawChannelHealth[] | null)?.[0];
  if (connectedRow) return mapChannelHealth(connectedRow);

  const { data, error } = await supabase
    .from("whatsapp_channels")
    .select(columns)
    .order("created_at", { ascending: true })
    .limit(1);

  if (error) throw error;
  const row = (data as RawChannelHealth[] | null)?.[0];
  return row ? mapChannelHealth(row) : null;
}

export async function fetchTags(supabase: SupabaseClient): Promise<Tag[]> {
  const { data, error } = await supabase.from("tags").select("id, label, color").order("label");
  if (error) throw error;
  return (data as RawTag[]).map(mapTag);
}

/**
 * El canal que usa el CRM para una conversación que nace sin que el cliente
 * haya escrito primero (T6, 8/9/2026: "Agregar contacto" desde la bandeja).
 * Mismo criterio que `fetchWhatsappChannelHealth` arriba -- `connected`
 * primero, y si no hay ninguno el primer canal que exista -- para que un
 * ambiente de demo (sin ningún canal `connected` todavía) también pueda
 * crear el contacto en vez de quedarse sin ningún destino. Null solo si no
 * hay ni un solo canal creado.
 */
export async function fetchDefaultChannel(supabase: SupabaseClient): Promise<WhatsappChannel | null> {
  const columns = "id, label, phone_number, phone_number_id, status";

  const { data: connected, error: connectedError } = await supabase
    .from("whatsapp_channels")
    .select(columns)
    .eq("status", "connected")
    .order("created_at", { ascending: true })
    .limit(1);

  if (connectedError) throw connectedError;
  const connectedRow = (connected as RawChannel[] | null)?.[0];
  if (connectedRow) return mapChannel(connectedRow);

  const { data, error } = await supabase
    .from("whatsapp_channels")
    .select(columns)
    .order("created_at", { ascending: true })
    .limit(1);

  if (error) throw error;
  const row = (data as RawChannel[] | null)?.[0];
  return row ? mapChannel(row) : null;
}

/**
 * Las etiquetas que de verdad tiene aplicadas algún contacto, ordenadas por
 * `label` igual que `fetchTags`.
 *
 * Es la que alimenta la barra de etiquetas de la bandeja: esa barra se
 * deducía de `conversations` en memoria (las ~30 filas de la ventana
 * cargada, `inbox-sidebar.tsx:499`), así que una etiqueta aplicada a un chat
 * fuera de esa ventana no aparecía nunca — y la IA suele etiquetar
 * conversaciones que atiende sola, más abajo en la lista, así que el sesgo
 * se notaba justo con las suyas. `fetchTags` (arriba) sigue sirviendo al
 * gestor de etiquetas, que necesita ver también las que nadie usa todavía;
 * esta consulta es a propósito la que las descarta.
 *
 * Se resuelve con el embed interno `tags?select=...,contact_tags!inner(...)`
 * en vez de dos consultas planas (el patrón de `fetchTicketTags`): acá basta
 * con SABER que el vínculo existe, no con leerlo, así que un solo viaje con
 * `!inner` alcanza. Verificado contra la base local el 30/8/2026 (9
 * etiquetas, 4 en uso, un contacto por etiqueta): un embed `!inner` sobre una
 * relación to-many devuelve UNA fila por padre (`tags`), no una por hijo —
 * dos vínculos de la misma etiqueta no duplicarían la fila. El `Set` de abajo
 * es igual la red de seguridad: barato, y no depende de que ese
 * comportamiento de PostgREST se mantenga si algún día cambia la versión.
 */
export async function fetchTagsInUse(supabase: SupabaseClient): Promise<Tag[]> {
  const { data, error } = await supabase
    .from("tags")
    .select("id, label, color, contact_tags!inner(contact_id)")
    .order("label");

  if (error) throw error;

  const seen = new Set<string>();
  const tags: Tag[] = [];
  for (const row of data as RawTag[]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    tags.push(mapTag(row));
  }
  return tags;
}

/**
 * Mensajes por hora de un día, ya agregados en la base de datos. Devuelve
 * siempre las 24 horas, con ceros donde no hubo movimiento, para que el
 * gráfico tenga el eje completo aunque el día vaya por la mitad.
 */
export async function fetchTodayActivity(
  supabase: SupabaseClient,
  timeZone: string = CRM_TIME_ZONE
): Promise<HourlyActivity[]> {
  const { from, to } = currentDayRange(timeZone);

  const { data, error } = await supabase.rpc("message_activity_by_hour", {
    from_ts: from.toISOString(),
    to_ts: to.toISOString(),
    tz: timeZone,
  });

  if (error) throw error;

  const byHour = new Map<number, HourlyActivity>();
  for (const row of (data ?? []) as RawHourlyActivity[]) {
    byHour.set(Number(row.hour), {
      hour: Number(row.hour),
      inbound: Number(row.inbound),
      ai: Number(row.ai),
      agent: Number(row.agent),
    });
  }

  return Array.from({ length: 24 }, (_, hour) => byHour.get(hour) ?? { hour, inbound: 0, ai: 0, agent: 0 });
}

/**
 * Los asesores asignables (selectores de "asignar a", Recorrido, Casos). El
 * rol `caja` (13/10/2026) queda fuera EN LA CONSULTA: solo ve el Inventario,
 * `is_agent()` le da false y no puede abrir una conversación, así que asignarle
 * un chat lo dejaría invisible. El rol `seguridad` (2/12/2026, D2) también: es la
 * cuenta de los dueños, no un asesor, y su sesión ni siquiera lee `conversations`.
 */
export async function fetchAgents(supabase: SupabaseClient): Promise<Agent[]> {
  const { data, error } = await supabase
    .from("agents")
    .select("id, display_name, full_name, avatar_url, role, is_active")
    .eq("is_active", true)
    .neq("role", "caja")
    .neq("role", "seguridad")
    .order("display_name");

  if (error) throw error;
  return (data as RawAgent[]).map((row) => mapAgent(row)!);
}

/**
 * Roster completo (activos e inactivos) para la sección "Control de agentes".
 * Incluye las cuentas de caja a propósito: la pestaña «Equipo» (solo admin) las
 * administra; el roster de asesores las filtra en pantalla.
 *
 * La cuenta `seguridad` (2/12/2026, D4/D14) NO viene, ni activa ni inactiva:
 * nadie del CRM, ni un admin, puede tocarla (solo el script del VPS), así que
 * no hay motivo para listarla ahí. Se excluye EN LA CONSULTA.
 */
export async function fetchAllAgents(supabase: SupabaseClient): Promise<Agent[]> {
  const { data, error } = await supabase
    .from("agents")
    .select("id, display_name, full_name, avatar_url, role, is_active")
    .neq("role", "seguridad")
    .order("display_name");

  if (error) throw error;
  return (data as RawAgent[]).map((row) => mapAgent(row)!);
}

interface RawAgentMetrics {
  agent_id: string;
  mensajes_hoy: number;
  mensajes_periodo: number;
  conversaciones_hoy: number;
  conversaciones_periodo: number;
  ventas_hoy: number;
  ventas_periodo: number;
  monto_hoy: string | number;
  monto_periodo: string | number;
  verificadas_hoy: number;
  verificadas_periodo: number;
  primera_respuesta_mediana_seg: string | number | null;
}

/**
 * Rendimiento de cada persona del equipo. `days` define el período largo; el
 * dato de «hoy» siempre es el día en curso en hora de Caracas.
 */
export async function fetchAgentMetrics(supabase: SupabaseClient, days = 30): Promise<AgentMetrics[]> {
  const { data, error } = await supabase.rpc("agent_metrics", { p_days: days });
  if (error) throw error;

  // Postgres devuelve numeric como texto para no perder precisión.
  return (data as RawAgentMetrics[]).map((row) => ({
    agentId: row.agent_id,
    messagesToday: row.mensajes_hoy,
    messagesPeriod: row.mensajes_periodo,
    conversationsToday: row.conversaciones_hoy,
    conversationsPeriod: row.conversaciones_periodo,
    salesToday: row.ventas_hoy,
    salesPeriod: row.ventas_periodo,
    salesAmountToday: Number(row.monto_hoy),
    salesAmountPeriod: Number(row.monto_periodo),
    verifiedToday: row.verificadas_hoy,
    verifiedPeriod: row.verificadas_periodo,
    firstReplyMedianSeconds:
      row.primera_respuesta_mediana_seg === null ? null : Number(row.primera_respuesta_mediana_seg),
  }));
}

export async function fetchQuickReplies(supabase: SupabaseClient): Promise<QuickReply[]> {
  const { data, error } = await supabase
    .from("quick_replies")
    .select("id, label, content, owner_id, media_paths")
    .order("label");
  if (error) throw error;
  return (data as RawQuickReply[]).map(mapQuickReply);
}

/** Un mensaje rápido del ranking «Más usados» y cuántas veces lo enviaron. */
export interface MensajeRapidoMasUsado {
  quickReplyId: string;
  usos: number;
}

/**
 * Los 5 mensajes rápidos más enviados por el EQUIPO en los últimos 30 días
 * (T8, plan "Presupuestos y mensajes rápidos", 21/10/2026, decisión D8).
 *
 * `hasta` es la medianoche de Caracas de hoy: el MISMO string de
 * `useInboxDay("today")` que usa la bandeja (CLAUDE.md, trampa del corte
 * "habló hoy"; no se recalcula acá). La RPC cuenta usos en
 * `[hasta - 30 días, hasta)`, así que el ranking no se mueve en todo el día.
 * `quick_reply_uses` no tiene política de select a propósito (una política
 * `is_agent()` por fila es la trampa de 20260921030000): se lee SOLO por la
 * RPC, que ya filtra lo que quien consulta puede ver. `usos` llega como
 * bigint (texto en JSON si desborda): se pasa a número.
 */
export async function fetchMensajesRapidosMasUsados(
  supabase: SupabaseClient,
  hasta: string
): Promise<MensajeRapidoMasUsado[]> {
  const { data, error } = await supabase.rpc("quick_replies_mas_usados", {
    p_hasta: hasta,
    p_dias: 30,
    p_limite: 5,
  });
  if (error) throw error;
  return ((data ?? []) as { quick_reply_id: string; usos: number | string }[]).map((row) => ({
    quickReplyId: row.quick_reply_id,
    usos: Number(row.usos),
  }));
}

interface RawAgentTurn {
  id: string;
  conversation_id: string;
  intent: AgentTurn["intent"];
  action: AgentTurn["action"];
  summary: string | null;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  // T4b, plan "La escalada se hace una vez y la búsqueda responde"
  // (21/9/2026): `not null default 0` en la base (migración 20260921020000),
  // así que a diferencia de sus vecinas nunca llega null desde PostgREST.
  reasoning_tokens: number;
  // T4, plan "Nada se pierde en un corte ni en un deploy" (21-22/9/2026,
  // migración 20260921040000): tres columnas nuevas de telemetría por turno.
  // `cached_input_tokens` ya existía desde 20260822090000 -- lo que sí es
  // nuevo es que el panel por fin la lee (antes solo se escribía). Las tres
  // nullable sin backfill: lo viejo no se puede reconstruir.
  cached_input_tokens: number | null;
  steps: number | null;
  tools_used: string | null;
  playbook_id: string | null;
  customer_message: string | null;
  created_at: string;
  conversation: {
    contact: { display_name: string | null; profile_name: string | null; phone_number: string } | null;
  } | null;
}

// El nombre del contacto viaja con el turno: el feed lo mostraba buscando la
// conversación en la lista completa del CRM, que era justo la lista que había
// que dejar de cargar. Son 30 filas con tres campos, no un join caro.
//
// T4, plan "Nada se pierde en un corte ni en un deploy" (21-22/9/2026):
// `cached_input_tokens`/`steps`/`tools_used` se suman al SELECT -- el feed en
// vivo pinta "Caché: N" junto a "Razonamiento: N" y "N pasos · herramientas"
// cuando existen (ver agent-control-view.tsx).
const AGENT_TURN_COLUMNS = `id, conversation_id, intent, action, summary, model, input_tokens,
  output_tokens, total_tokens, reasoning_tokens, cached_input_tokens, steps, tools_used,
  playbook_id, customer_message, created_at,
  conversation:conversations(contact:contacts(display_name, profile_name, phone_number))`;

function mapAgentTurn(row: RawAgentTurn): AgentTurn {
  const contact = row.conversation?.contact ?? null;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    contactName: contact ? contact.display_name ?? contact.profile_name ?? contact.phone_number : null,
    intent: row.intent,
    action: row.action,
    summary: row.summary,
    model: row.model,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    totalTokens: row.total_tokens,
    reasoningTokens: row.reasoning_tokens,
    cachedInputTokens: row.cached_input_tokens,
    steps: row.steps,
    toolsUsed: row.tools_used,
    playbookId: row.playbook_id,
    customerMessage: row.customer_message,
    createdAt: row.created_at,
  };
}

/** Últimos turnos del agente de IA en todo el CRM, para el feed en vivo del panel de control. */
export async function fetchAgentTurns(supabase: SupabaseClient, limit = 30): Promise<AgentTurn[]> {
  const { data, error } = await supabase
    .from("agent_turns")
    .select(AGENT_TURN_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data as unknown as RawAgentTurn[]).map(mapAgentTurn);
}

interface RawPlaybook {
  id: string;
  name: string;
  trigger_description: string;
  response_text: string;
  attachment_url: string | null;
  attachment_type: Playbook["attachmentType"];
  after_send: Playbook["afterSend"];
  is_active: boolean;
  // T1, plan "El catálogo configurado sale siempre" (21/9/2026, migración
  // 20260921010000): cuarta condición de "el repuesto manda" (H1) -- el
  // supervisor la marca desde el panel, escenario por escenario.
  cede_al_inventario: boolean;
  // T5, plan "Seba encuentra, no insiste..." (28/9/2026, migración
  // 20260928030000, D7): el escenario puede salir mientras el cliente espera
  // a un asesor con la escalada abierta.
  disponible_en_espera: boolean;
  ai_playbook_tags: { tag: RawTag | null }[] | null;
}

const PLAYBOOK_COLUMNS =
  "id, name, trigger_description, response_text, attachment_url, attachment_type, after_send, is_active, cede_al_inventario, disponible_en_espera, ai_playbook_tags(tag:tags(id, label, color))";

function mapPlaybook(row: RawPlaybook): Playbook {
  return {
    id: row.id,
    name: row.name,
    triggerDescription: row.trigger_description,
    responseText: row.response_text,
    attachmentUrl: row.attachment_url,
    attachmentType: row.attachment_type,
    afterSend: row.after_send,
    isActive: row.is_active,
    cedeAlInventario: row.cede_al_inventario,
    disponibleEnEspera: row.disponible_en_espera,
    // `tag` en null es la carrera entre esta consulta y alguien borrando la
    // etiqueta: la cascada se lleva la fila, así que no hay nada que mostrar.
    tags: (row.ai_playbook_tags ?? [])
      .map((link) => link.tag)
      .filter((tag): tag is RawTag => tag !== null)
      .map(mapTag),
  };
}

/** Todos los escenarios, activos e inactivos: el panel administra ambos. */
export async function fetchPlaybooks(supabase: SupabaseClient): Promise<Playbook[]> {
  const { data, error } = await supabase.from("ai_playbooks").select(PLAYBOOK_COLUMNS).order("name");
  if (error) throw error;
  // El doble paso por `unknown` es el mismo de las otras lecturas con
  // relación anidada de este archivo: PostgREST devuelve `tag` como objeto,
  // pero el tipo generado infiere un arreglo para un embebido a través de
  // una tabla puente. Ver `contact_tags(tag:tags(...))` en RawConversation.
  return (data as unknown as RawPlaybook[]).map(mapPlaybook);
}

interface RawAgentTool {
  key: string;
  name: string;
  description: string;
  is_enabled: boolean;
}

/** Los interruptores por herramienta del agente. Las filas las siembran las migraciones, no el panel. */
export async function fetchAgentTools(supabase: SupabaseClient): Promise<AgentTool[]> {
  const { data, error } = await supabase
    .from("agent_tools")
    .select("key, name, description, is_enabled")
    .order("name");

  if (error) throw error;
  return (data as RawAgentTool[]).map((row) => ({
    key: row.key,
    name: row.name,
    description: row.description,
    isEnabled: row.is_enabled,
  }));
}

interface RawKnowledgeCategory {
  id: string;
  name: string;
  description: string | null;
}

export async function fetchKnowledgeCategories(supabase: SupabaseClient): Promise<KnowledgeCategory[]> {
  const { data, error } = await supabase
    .from("knowledge_categories")
    .select("id, name, description")
    .order("name");

  if (error) throw error;
  return (data as RawKnowledgeCategory[]).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
  }));
}

interface RawKnowledgeEntry {
  id: string;
  category_id: string;
  title: string;
  content: string;
  source_filename: string | null;
  is_active: boolean;
  updated_at: string;
  category: { name: string } | null;
}

/** Todas las entradas, activas e inactivas: el panel administra ambas. La IA filtra por su cuenta (ver knowledge.ts). */
export async function fetchKnowledgeEntries(supabase: SupabaseClient): Promise<KnowledgeEntry[]> {
  const { data, error } = await supabase
    .from("knowledge_entries")
    .select("id, category_id, title, content, source_filename, is_active, updated_at, category:knowledge_categories(name)")
    .order("updated_at", { ascending: false });

  if (error) throw error;
  return (data as unknown as RawKnowledgeEntry[]).map((row) => ({
    id: row.id,
    categoryId: row.category_id,
    categoryName: row.category?.name ?? "Sin categoría",
    title: row.title,
    content: row.content,
    sourceFilename: row.source_filename,
    isActive: row.is_active,
    updatedAt: row.updated_at,
  }));
}

interface RawAiLesson {
  id: string;
  scope: string;
  kind: string;
  content: string;
  synonym_from: string | null;
  synonym_to: string | null;
  message_id: string | null;
  message_excerpt: string | null;
  conversation_id: string | null;
  contact_id: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  author: { display_name: string } | null;
}

/**
 * "Lecciones de Seba" (T5, plan "Seba atiende el mostrador", 18/9/2026,
 * requisito 7 del cliente). Todas, activas e inactivas: el panel de Control
 * IA administra ambas (mismo criterio que `fetchPlaybooks`/
 * `fetchKnowledgeEntries`). El turno de la IA NO usa esta función — lee
 * directo con `fetchTurnLessons` (`lib/ai/lessons.ts`), que solo trae
 * `content` de las activas y nunca el nombre del autor.
 */
export async function fetchLessons(supabase: SupabaseClient): Promise<AiLesson[]> {
  const { data, error } = await supabase
    .from("ai_lessons")
    .select(
      "id, scope, kind, content, synonym_from, synonym_to, message_id, message_excerpt, conversation_id, contact_id, is_active, created_by, created_at, updated_at, author:agents(display_name)"
    )
    .order("created_at", { ascending: false });

  if (error) throw error;
  // Mismo doble paso por `unknown` que `fetchPlaybooks`/`fetchKnowledgeEntries`
  // de acá arriba: PostgREST devuelve el embebido `author` como objeto, pero
  // el tipo generado a mano infiere un arreglo para la relación por FK.
  return (data as unknown as RawAiLesson[]).map((row) => ({
    id: row.id,
    scope: row.scope as AiLesson["scope"],
    kind: row.kind as AiLesson["kind"],
    content: row.content,
    synonymFrom: row.synonym_from,
    synonymTo: row.synonym_to,
    messageId: row.message_id,
    messageExcerpt: row.message_excerpt,
    conversationId: row.conversation_id,
    contactId: row.contact_id,
    isActive: row.is_active,
    createdBy: row.created_by,
    authorName: row.author?.display_name ?? "—",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/**
 * Turnos que no coincidieron con ningún escenario: son los escenarios que
 * faltan por crear, dichos con las palabras reales de los clientes.
 */
export async function fetchUnmatchedTurns(supabase: SupabaseClient, limit = 20): Promise<AgentTurn[]> {
  const { data, error } = await supabase
    .from("agent_turns")
    .select(AGENT_TURN_COLUMNS)
    .is("playbook_id", null)
    .not("customer_message", "is", null)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data as unknown as RawAgentTurn[]).map(mapAgentTurn);
}

interface RawModelPricing {
  model: string;
  input_price_per_million: number;
  output_price_per_million: number;
  updated_at: string;
  updated_by: string | null;
}

function mapModelPricing(row: RawModelPricing): ModelPricing {
  return {
    model: row.model,
    inputPricePerMillion: row.input_price_per_million,
    outputPricePerMillion: row.output_price_per_million,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

/** Tarifa por millón de tokens de cada modelo visto, para calcular costo en $USD. */
export async function fetchModelPricing(supabase: SupabaseClient): Promise<ModelPricing[]> {
  const { data, error } = await supabase
    .from("model_pricing")
    .select("model, input_price_per_million, output_price_per_million, updated_at, updated_by")
    .order("model");

  if (error) throw error;
  return (data as RawModelPricing[]).map(mapModelPricing);
}

interface RawAgentTokenUsageRow {
  day: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  // T4, plan "Nada se pierde en un corte ni en un deploy" (21-22/9/2026,
  // migración 20260921040000): `agent_token_usage` se recreó con estas dos
  // columnas más -- ver el comentario de `fetchTokenUsageSummary` de más
  // abajo para qué hace el panel con ellas.
  cached_input_tokens: number;
  reasoning_tokens: number;
}

/**
 * Consumo de tokens de los últimos `days` días: total, costo en $USD según
 * model_pricing, serie diaria (últimos 14 días, zero-filled) y desglose por
 * modelo. Se agrega en Postgres vía la función `agent_token_usage` (una fila
 * por día×modelo) para no depender del límite de filas de PostgREST.
 *
 * `totalCachedInputTokens`/`totalReasoningTokens` (T4, mismo plan): sumas
 * simples sobre las filas del RPC, sin desglose por día ni por modelo --
 * "Consumo de tokens" (agent-control-view.tsx) las pinta como dos totales
 * más, junto a `totalTokens`/`totalUsd`, para poder confirmar en dato si T6
 * (el prefijo estático de escenarios movido al final del prompt) de verdad
 * hizo cachear más.
 */
export async function fetchTokenUsageSummary(supabase: SupabaseClient, days = 30): Promise<TokenUsageSummary> {
  const [{ data: usageData, error: usageError }, pricing] = await Promise.all([
    supabase.rpc("agent_token_usage", { days }),
    fetchModelPricing(supabase),
  ]);

  if (usageError) throw usageError;

  const priceByModel = new Map(pricing.map((p) => [p.model, p]));
  const rows = usageData as RawAgentTokenUsageRow[];

  const byDayMap = new Map<string, number>();
  const byModelMap = new Map<string, { inputTokens: number; outputTokens: number; totalTokens: number }>();
  let totalCachedInputTokens = 0;
  let totalReasoningTokens = 0;

  for (const row of rows) {
    byDayMap.set(row.day, (byDayMap.get(row.day) ?? 0) + row.total_tokens);

    const current = byModelMap.get(row.model) ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    current.inputTokens += row.input_tokens;
    current.outputTokens += row.output_tokens;
    current.totalTokens += row.total_tokens;
    byModelMap.set(row.model, current);

    totalCachedInputTokens += row.cached_input_tokens ?? 0;
    totalReasoningTokens += row.reasoning_tokens ?? 0;
  }

  const byDay: TokenUsageDay[] = [];
  for (let i = 13; i >= 0; i -= 1) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    const key = date.toISOString().slice(0, 10);
    byDay.push({ date: key, tokens: byDayMap.get(key) ?? 0 });
  }

  function usdCost(model: string, inputTokens: number, outputTokens: number): number | null {
    const price = priceByModel.get(model);
    if (!price) return null;
    return (inputTokens / 1_000_000) * price.inputPricePerMillion + (outputTokens / 1_000_000) * price.outputPricePerMillion;
  }

  const byModel: ModelUsageSummary[] = Array.from(byModelMap.entries())
    .map(([model, usage]) => ({
      model,
      totalTokens: usage.totalTokens,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      usdCost: usdCost(model, usage.inputTokens, usage.outputTokens),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  const totalTokens = byModel.reduce((sum, m) => sum + m.totalTokens, 0);
  const totalUsd = byModel.reduce((sum, m) => sum + (m.usdCost ?? 0), 0);
  const hasUnpricedModels = byModel.some((m) => m.usdCost === null);

  return { totalTokens, totalUsd, hasUnpricedModels, byDay, byModel, totalCachedInputTokens, totalReasoningTokens };
}

interface RawTurnCallsByPhase {
  phase: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens: number;
  reasoning_tokens: number;
  max_output_tokens_max: number | null;
  tool_choice_none_calls: number;
}

/**
 * Agregado por fase de `agent_turn_calls` (T4, plan "Nada se pierde en un
 * corte ni en un deploy", 21-22/9/2026). Se llama envuelta en
 * `readListIfTableExists` (`@/app/agent-control/degradable-reads`) desde
 * donde de verdad se consume -- la RPC puede faltar en una base que todavía
 * no corrió la migración 20260921040000 (`PGRST202`, función no encontrada
 * en el caché de esquema de PostgREST). Nunca se lee `agent_turn_calls`
 * directo: la tabla nace con RLS SIN ninguna política (ver esa migración) y
 * esta RPC es `security definer`, la única forma de leerla.
 */
export async function fetchTurnCallsByPhase(supabase: SupabaseClient, days = 30): Promise<TurnCallsByPhase[]> {
  const { data, error } = await supabase.rpc("agent_turn_calls_by_phase", { days });
  if (error) throw error;

  return (data as RawTurnCallsByPhase[]).map((row) => ({
    phase: row.phase,
    calls: row.calls,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cachedInputTokens: row.cached_input_tokens,
    reasoningTokens: row.reasoning_tokens,
    maxOutputTokensMax: row.max_output_tokens_max,
    toolChoiceNoneCalls: row.tool_choice_none_calls,
  }));
}

// ---------------------------------------------------------------------------
// Pestaña «Búsquedas» de Control IA (T9, plan "Seba no cotiza lo que no es",
// 30/9/2026). Ver el contrato en `types.ts` (`CatalogSearchQuery`): lo que una
// fila v1 (sin `v`) no trae llega como `null`, jamás como un valor inventado.
// Todo se lee de forma DEFENSIVA — `catalog_queries` es jsonb escrito por el
// turno, sin ninguna restricción de forma en la base: un campo con otro tipo o
// una fila rara no puede tumbar la lista entera.
// ---------------------------------------------------------------------------

const CATALOG_RESULTS: readonly CatalogSearchResult[] = [
  "con_existencia",
  "agotados",
  "generico",
  "sin_resultados",
  "sin_terminos",
  "error",
];

const CATALOG_NOTICE_TYPES: readonly CatalogNoticeType[] = [
  "universales",
  "moto_sin_calce",
  "relajado",
  "relajado_agotado",
  "variante_agotada",
  "varias_opciones",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Un arreglo de textos, o `null` si el campo no está o no es un arreglo (fila v1). */
function stringListOrNull(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === "string");
}

/** `[[a, b], [c]]` -> `[a, c]`: la primera alternativa de cada grupo. */
function firstOfEachGroup(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const group of value) {
    const first = Array.isArray(group) ? group[0] : group;
    if (typeof first === "string" && first.trim() !== "") out.push(first);
  }
  return out;
}

function corrections(value: unknown): CatalogCorrection[] | null {
  if (!Array.isArray(value)) return null;
  const out: CatalogCorrection[] = [];
  for (const item of value) {
    if (isRecord(item) && typeof item.original === "string" && typeof item.corregido === "string") {
      out.push({ original: item.original, corregido: item.corregido });
    }
  }
  return out;
}

function noticeDetail(raw: Record<string, unknown>): string | null {
  const terminos = stringListOrNull(raw.terminos);
  if (terminos && terminos.length > 0) return terminos.join(", ");
  return asStringOrNull(raw.variante) ?? asStringOrNull(raw.moto) ?? asStringOrNull(raw.marca);
}

function catalogNotices(value: unknown): CatalogSearchNotice[] | null {
  if (!Array.isArray(value)) return null;
  const out: CatalogSearchNotice[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const tipo = CATALOG_NOTICE_TYPES.find((t) => t === item.tipo);
    if (!tipo) continue;
    out.push({ tipo, productoPedido: asStringOrNull(item.productoPedido), detalle: noticeDetail(item) });
  }
  return out;
}

function quotedProducts(value: unknown): CatalogSearchQuery["cotizados"] {
  if (!Array.isArray(value)) return null;
  const out: NonNullable<CatalogSearchQuery["cotizados"]> = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.productId !== "string") continue;
    out.push({
      productId: item.productId,
      nombre: asStringOrNull(item.nombre) ?? "—",
      stock: asCount(item.stock),
      precioUsd: asCount(item.precioUsd),
    });
  }
  return out;
}

function searchCounts(value: unknown): CatalogSearchQuery["conteos"] {
  if (!isRecord(value)) return null;
  return {
    calzan: asCount(value.calzan),
    conStock: asCount(value.conStock),
    nombranMoto: asCount(value.nombranMoto),
    universales: asCount(value.universales),
  };
}

/** Una búsqueda (un elemento de `catalog_queries`), de cualquier versión. `null` si ni es un objeto. */
export function mapCatalogSearchQuery(raw: unknown): CatalogSearchQuery | null {
  if (!isRecord(raw)) return null;
  const resultado = CATALOG_RESULTS.find((r) => r === raw.resultado) ?? null;
  const version = raw.v === 2 ? 2 : 1;

  return {
    version,
    query: asStringOrNull(raw.query) ?? "",
    productos: stringListOrNull(raw.productos),
    terminos: firstOfEachGroup(raw.grupos),
    moto: firstOfEachGroup(raw.moto),
    // Solo v2: sin `v` NO se leen aunque alguien los hubiera escrito, para que la pantalla no mezcle versiones.
    variantes: version === 2 ? (Array.isArray(raw.variantes) ? firstOfEachGroup(raw.variantes) : null) : null,
    relajados: version === 2 ? stringListOrNull(raw.relajados) : null,
    avisos: version === 2 ? catalogNotices(raw.avisos) : null,
    corregido: corrections(raw.corregido) ?? [],
    correccionDescartada: version === 2 ? corrections(raw.correccionDescartada) ?? [] : null,
    decision: version === 2 ? asStringOrNull(raw.decision) : null,
    cotizados: version === 2 ? quotedProducts(raw.cotizados) : null,
    conteos: version === 2 ? searchCounts(raw.conteos) : null,
    motoIgnorada: version === 2 && typeof raw.motoIgnorada === "boolean" ? raw.motoIgnorada : null,
    calzaEntero: version === 2 && typeof raw.calzaEntero === "boolean" ? raw.calzaEntero : null,
    resultado,
  };
}

interface RawCatalogSearchTurn {
  id: string;
  conversation_id: string;
  action: string;
  summary: string | null;
  customer_message: string | null;
  created_at: string;
  catalog_queries: unknown;
  conversation: {
    contact: { display_name: string | null; profile_name: string | null; phone_number: string } | null;
  } | null;
}

/** El motivo de una escalada, tal como lo deja `agent.ts` en el resumen del turno ("… Motivo: confirmar_inventario."). */
function escalationReasonOf(action: string, summary: string | null): string | null {
  if (action !== "escalated" || !summary) return null;
  const match = /Motivo:\s*([^.\n]+?)\.?(?:\s|$)/.exec(summary);
  return match ? match[1].trim() : null;
}

/**
 * Los turnos que tocaron el catálogo desde `desde` (más nuevos primero), con
 * todas sus búsquedas. La pestaña filtra y busca EN MEMORIA sobre esta lista:
 * un turno con rastro pesa ~2 KB y el tope (200) mantiene la lectura en un
 * puñado de filas. Los conteos y los términos de 30 días NO salen de acá sino
 * de las RPC de más abajo — a ese volumen se agregan en SQL.
 */
export async function fetchCatalogSearches(
  supabase: SupabaseClient,
  options: { desde: string; limit?: number }
): Promise<CatalogSearchTurn[]> {
  const { data, error } = await supabase
    .from("agent_turns")
    .select(
      "id, conversation_id, action, summary, customer_message, created_at, catalog_queries, conversation:conversations(contact:contacts(display_name, profile_name, phone_number))"
    )
    .not("catalog_queries", "is", null)
    .gte("created_at", options.desde)
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 200);

  if (error) throw error;

  const turns: CatalogSearchTurn[] = [];
  for (const row of data as unknown as RawCatalogSearchTurn[]) {
    if (!Array.isArray(row.catalog_queries)) continue;
    const consultas = row.catalog_queries
      .map(mapCatalogSearchQuery)
      .filter((query): query is CatalogSearchQuery => query !== null);
    if (consultas.length === 0) continue;

    const contact = row.conversation?.contact ?? null;
    turns.push({
      id: row.id,
      conversationId: row.conversation_id,
      contactName: contact ? contact.display_name ?? contact.profile_name ?? contact.phone_number : null,
      createdAt: row.created_at,
      customerMessage: row.customer_message,
      action: row.action as AgentTurnAction,
      escalationReason: escalationReasonOf(row.action, row.summary),
      consultas,
    });
  }
  return turns;
}

function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/**
 * Bloque A de la pestaña (RPC `resumen_busquedas`, migración 20260930060000).
 * `null` cuando la RPC responde `null` (quien llama no es agente). Una clave
 * que la RPC no mande cuenta como 0. Los errores se relanzan: quien la usa
 * (`catalog-searches-panel.tsx`) los muestra como «No se pudo cargar», no como
 * un resumen en cero.
 */
export async function fetchSearchSummary(supabase: SupabaseClient, desde: string): Promise<SearchSummary | null> {
  const { data, error } = await supabase.rpc("resumen_busquedas", { p_desde: desde });
  if (error) throw error;
  if (!isRecord(data)) return null;

  const resultados = recordOf(data.resultados);
  const avisos = recordOf(data.avisos);

  return {
    turnos: asCount(data.turnos),
    busquedas: asCount(data.busquedas),
    v1: asCount(data.v1),
    resultados: Object.fromEntries(CATALOG_RESULTS.map((key) => [key, asCount(resultados[key])])) as SearchSummary["resultados"],
    avisos: Object.fromEntries(CATALOG_NOTICE_TYPES.map((key) => [key, asCount(avisos[key])])) as SearchSummary["avisos"],
    correcciones: asCount(data.correcciones),
    descartadas: asCount(data.descartadas),
    relajos: asCount(data.relajos),
    relajosCotizaron: asCount(data.relajos_cotizaron),
    cotizaciones: asCount(data.cotizaciones),
    productosDistintos: asCount(data.productos_distintos),
  };
}

/** Bloques C y D (RPC `terminos_de_busquedas`): los términos que no calzaron y las correcciones. */
export async function fetchSearchTerms(supabase: SupabaseClient, desde: string): Promise<SearchTerms | null> {
  const { data, error } = await supabase.rpc("terminos_de_busquedas", { p_desde: desde });
  if (error) throw error;
  if (!isRecord(data)) return null;

  const sinCalce: SearchMissingTerm[] = [];
  for (const row of Array.isArray(data.sin_calce) ? data.sin_calce : []) {
    if (!isRecord(row) || typeof row.termino !== "string") continue;
    sinCalce.push({
      termino: row.termino,
      sinResultados: asCount(row.sin_resultados),
      relajado: asCount(row.relajado),
      ultima: asStringOrNull(row.ultima),
    });
  }

  const correcciones: SearchCorrectionRow[] = [];
  for (const row of Array.isArray(data.correcciones) ? data.correcciones : []) {
    if (!isRecord(row) || typeof row.original !== "string" || typeof row.corregido !== "string") continue;
    correcciones.push({
      original: row.original,
      corregido: row.corregido,
      veces: asCount(row.veces),
      conExistencia: asCount(row.con_existencia),
      agotados: asCount(row.agotados),
      sinResultados: asCount(row.sin_resultados),
      otros: asCount(row.otros),
      ultima: asStringOrNull(row.ultima),
    });
  }

  return { sinCalce, correcciones };
}

interface RawAgentSuggestion {
  id: string;
  agent_id: string;
  content: string;
  status: AgentSuggestion["status"];
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  agent: RawAgent | null;
}

function mapAgentSuggestion(row: RawAgentSuggestion): AgentSuggestion {
  return {
    id: row.id,
    agentId: row.agent_id,
    agentName: row.agent?.display_name ?? null,
    content: row.content,
    status: row.status,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
  };
}

/** Sugerencias de mejora del bot dejadas por asesores para el supervisor, más recientes primero. */
export async function fetchAgentSuggestions(supabase: SupabaseClient, limit = 50): Promise<AgentSuggestion[]> {
  const { data, error } = await supabase
    .from("agent_suggestions")
    .select(
      `id, agent_id, content, status, created_at, reviewed_at, reviewed_by,
       agent:agents!agent_suggestions_agent_id_fkey(id, display_name, full_name, avatar_url, role, is_active)`
    )
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data as unknown as RawAgentSuggestion[]).map(mapAgentSuggestion);
}

// ---------------------------------------------------------------------------
// El atraso que la IA puede atender al encenderse
//
// Encender el interruptor global NO tocaba nada de lo que ya estaba
// esperando: enqueueAgentTurns solo se llama desde el webhook, o sea cuando
// entra un mensaje nuevo. La IA arrancaba a contestarle a quien escribiera de
// ahí en adelante y el atraso se quedaba intacto.
//
// El corte lo resuelve Postgres con la columna generada `awaiting_reply` y el
// índice parcial `conversations_free_unanswered_idx`, cuyo predicado son
// exactamente las tres primeras condiciones de acá.
// ---------------------------------------------------------------------------

/**
 * Trabajo libre sin contestar que la IA tiene permitido tomar: nadie
 * respondió de verdad, nadie lo tomó, no está cerrado y la IA está encendida
 * en ese chat. Falta el corte de la ventana, que lo pone cada llamador
 * porque los dos lados —dentro y fuera— se cuentan por separado.
 *
 * `new_since_ai_resume` (Tarea 2, "La IA no vuelve a pedir lo que ya
 * pidió" — revisión, 16/9/2026, migración 20260916010000) se suma acá junto
 * a `awaiting_reply` a propósito. Caso real del 13-15/9: un cliente pide un
 * asesor, la IA escala y se despide ("te paso con un asesor") — esa
 * despedida es `is_auto_reply` y no apaga `awaiting_reply`, porque el
 * cliente sigue esperando a una PERSONA — y `escalateConversation` apaga
 * `ai_enabled`. Sin este filtro, el diálogo de "encender la IA" volvía a
 * ofrecer esa misma conversación con el mismo mensaje viejo apenas alguien
 * la reactivaba, y encenderla mandaba la misma promesa dos veces.
 *
 * Cubre también el caso 5 hallado en la revisión adversarial del plan del
 * 15/9: si el cliente escribe "¿ya me atienden?" mientras espera al asesor,
 * el webhook lo encola igual y el turno sale por `pausada` sin contestarlo —
 * ese mensaje queda pendiente y es ANTERIOR a la devolución. Un reloj que
 * solo mirara "¿salió algo después del último mensaje?" (el diseño
 * descartado del 15/9, `awaiting_any_reply`) lo habría dado por nuevo apenas
 * alguien encendiera la IA. `new_since_ai_resume` compara en cambio contra
 * el sello `ai_resume_cutoff_at`, que solo se mueve con una devolución
 * (nunca con una salida), así que ni la despedida de la escalada ni el
 * "¿ya me atienden?" sin contestar pasan por "nuevo". Consecuencia buscada:
 * este diálogo ofrece MENOS conversaciones que antes, porque deja de contar
 * las que quedaron pendientes de ANTES de la última devolución.
 *
 * `.or("last_message_direction.eq.inbound,last_message_status.eq.failed")`
 * (hallazgo 2 del plan "Seba atiende el mostrador", 18/9/2026): mismo
 * predicado y misma historia que `reconciler.ts` — con D2 (la escalada ya no
 * apaga `ai_enabled`, requisito 6 del cliente), una escalada sin asesor de
 * noche (P1) deja `awaiting_reply = true` con la IA encendida y sin nadie
 * asignado, y el sello de devolución sin moverse (no hubo ninguna). Sin este
 * filtro, este diálogo volvía a ofrecer un chat cuya despedida YA salió
 * bien, y encenderlo de nuevo mandaba la misma promesa una vez más.
 * `last_message_direction`/`last_message_status` son columnas que
 * `handle_new_message()` mantiene desde 20260822060000.
 */
function unansweredFreeWork(
  supabase: SupabaseClient,
  select: string,
  options?: { count: "exact"; head: true }
) {
  return supabase
    .from("conversations")
    .select(select, options)
    .eq("awaiting_reply", true)
    .eq("new_since_ai_resume", true)
    .is("assigned_agent_id", null)
    .neq("status", "closed")
    .eq("ai_enabled", true)
    .or("last_message_direction.eq.inbound,last_message_status.eq.failed");
}

/**
 * Las conversaciones a las que la IA le va a escribir si se enciende ahora.
 *
 * El corte de las 24 h va en el WHERE y no en una comprobación posterior a
 * propósito: fuera de la ventana Meta rechaza el texto libre, y lo que no
 * entra por esta consulta no puede recibir nada. Que sea una condición del
 * `WHERE` significa que no hay una rama del código donde alguien pueda
 * saltársela.
 *
 * El orden es el más reciente primero: quien escribió hace un rato tiene
 * muchas más chances de seguir del otro lado del teléfono que quien escribió
 * hace veintitrés horas. Se ordena por `last_message_at` y no por
 * `last_customer_message_at` porque en una conversación sin contestar son el
 * mismo instante, y así el índice parcial también sirve para ordenar.
 */
export async function fetchBacklogConversationIds(
  supabase: SupabaseClient,
  now: number = Date.now()
): Promise<string[]> {
  const { data, error } = await unansweredFreeWork(supabase, "id, last_customer_message_at")
    .gt("last_customer_message_at", freeformWindowCutoff(now))
    .order("last_message_at", { ascending: false, nullsFirst: false });

  if (error) throw error;
  const filas = (data ?? []) as unknown as { id: string; last_customer_message_at: string | null }[];

  // Las tres condiciones de arriba no distinguen un chat sin atender de uno
  // que una persona está atendiendo: los asesores contestan sin asignarse la
  // conversación, y "el último mensaje es del cliente" describe igual de bien
  // a alguien que respondió "Ok" a su asesor. El 26 de agosto de 2026 eso
  // metió 22 chats atendidos en una tanda de 139. Ver human-handled.ts.
  //
  // La guarda de verdad está en el turno, que es por donde pasan todos los
  // caminos. Esto es lo que evita llenar la cola de trabajo que el turno va a
  // descartar uno por uno — y, sobre todo, lo que hace que el número del
  // diálogo de encendido diga la verdad: al dueño se le dijo 139 cuando 22 de
  // esas eran de sus asesores.
  //
  // Desde T7 (8/9/2026) "ya tocada por un asesor" deja de ser vitalicia: un
  // chat con una nota de semanas atrás y un cliente que volvió a escribir hoy
  // ya no queda descartado para siempre — `conversationsWrittenByHumans`
  // ahora recibe también `last_customer_message_at` de cada fila y aplica la
  // ventana de gracia de `humanClaimsChat` (human-handled.ts).
  const deHumanos = await conversationsWrittenByHumans(
    supabase,
    filas.map((fila) => ({ id: fila.id, lastCustomerMessageAt: fila.last_customer_message_at })),
    { now }
  );
  return filas.filter((fila) => !deHumanos.has(fila.id)).map((fila) => fila.id);
}

export interface BacklogCounts {
  /** Se les puede escribir ahora mismo. Es el número que el diálogo de encendido tiene que decir. */
  inWindow: number;
  /**
   * Están esperando igual, pero fuera de la ventana de 24 h. No se les
   * escribe. Se cuenta y se muestra porque es la prueba de que la guarda
   * está viva: el día que esto diga cero habiendo conversaciones viejas sin
   * contestar, algo se rompió.
   */
  outOfWindow: number;
}

/** Los dos números del diálogo, contados en la base y no estimados sobre lo que el navegador tenga cargado. */
export async function fetchBacklogCounts(
  supabase: SupabaseClient,
  now: number = Date.now()
): Promise<BacklogCounts> {
  const cutoff = freeformWindowCutoff(now);

  // Se piden los ids y no un count(*) porque el número que importa —el que
  // lee el dueño antes de pulsar— tiene que descontar los chats que ya tocó
  // una persona, y eso no se puede expresar en un `head: true`. Son un puñado
  // de filas: el índice parcial deja adentro solo el trabajo libre pendiente.
  const [dentro, fuera] = await Promise.all([
    unansweredFreeWork(supabase, "id, last_customer_message_at").gt("last_customer_message_at", cutoff),
    unansweredFreeWork(supabase, "id", { count: "exact", head: true }).lte("last_customer_message_at", cutoff),
  ]);

  if (dentro.error) throw dentro.error;
  if (fuera.error) throw fuera.error;

  const filasDentro = (dentro.data ?? []) as unknown as { id: string; last_customer_message_at: string | null }[];
  // Mismo criterio que fetchBacklogConversationIds (T7, 8/9/2026): la ventana
  // de gracia de humanClaimsChat, no "alguna vez escribió un asesor".
  const deHumanos = await conversationsWrittenByHumans(
    supabase,
    filasDentro.map((fila) => ({ id: fila.id, lastCustomerMessageAt: fila.last_customer_message_at })),
    { now }
  );

  return {
    inWindow: filasDentro.filter((fila) => !deHumanos.has(fila.id)).length,
    outOfWindow: fuera.count ?? 0,
  };
}

export async function fetchAgentSettings(supabase: SupabaseClient): Promise<AgentSettings> {
  const [{ data, error }, { data: spentToday }] = await Promise.all([
    supabase
      .from("agent_settings")
      .select("ai_globally_enabled, daily_spend_cap_usd, business_hours, demora_activa, demora_activa_desde")
      .eq("id", true)
      .single(),
    supabase.rpc("agent_spend_today"),
  ]);

  if (error) throw error;
  return {
    aiGloballyEnabled: data.ai_globally_enabled,
    dailySpendCapUsd: data.daily_spend_cap_usd === null ? null : Number(data.daily_spend_cap_usd),
    spentTodayUsd: Number(spentToday ?? 0),
    businessHours: parseBusinessHours(data.business_hours),
    demoraActiva: data.demora_activa === true,
    demoraActivaDesde: data.demora_activa_desde ?? null,
  };
}

/**
 * Solo el horario de atención, sin el gasto del día.
 *
 * `fetchAgentSettings` trae `agent_spend_today` (un RPC) porque el panel de
 * gasto lo necesita; el tablero de "atascados" y el resto del frontend que
 * solo quieren saber si la tienda está abierta no tienen por qué pagar esa
 * segunda consulta. Nunca lanza —una fila rota o un rol sin permiso caen al
 * horario por defecto— porque una lectura de horario no puede tumbar una
 * página que solo lo usa para colorear una tarjeta (Frente B3, 5/9/2026).
 */
export async function fetchBusinessHours(supabase: SupabaseClient): Promise<BusinessHours> {
  const { data, error } = await supabase.from("agent_settings").select("business_hours").eq("id", true).maybeSingle();

  if (error) {
    console.error("No se pudo leer el horario de atención, se usa el horario por defecto:", error);
    return DEFAULT_BUSINESS_HOURS;
  }

  return parseBusinessHours(data?.business_hours);
}

/**
 * Quién está usando el CRM.
 *
 * Sale de la sesión que ya viaja en la cookie y no de `auth.getUser()`, que
 * es una llamada a GoTrue de ~841 ms de media (medido: 300 ms–3,5 s, 53–82 %
 * de un núcleo) en cada carga de página.
 *
 * CORREGIDO el 2/12/2026 (T0, plan "Acceso por equipo autorizado"): este
 * comentario decía "no es más débil" y usaba `session.user.id`. Era falso: el
 * objeto `user` es JSON de la cookie, que el usuario puede editar, y
 * `agents_select_all` le deja leer cualquier fila de `agents` — con su token
 * legítimo y el id de un admin editado, esta función devolvía al admin y las
 * rutas con service role lo obedecían. Ahora el id sale del `sub` del
 * `access_token` (`subDelToken`): va firmado, y la consulta de abajo viaja con
 * ese mismo token a PostgREST, que verifica la firma; un token alterado no
 * devuelve ninguna fila. Aquí no se verifica la firma (costaría la llamada a
 * GoTrue que se quitó). Sin sesión o con un token ilegible: `null`, sin
 * consultar. El agente que se devuelve sale de la base, no del token.
 *
 * `seguridad` (2/12/2026, D13): devuelve `null` también para la cuenta de los
 * dueños. Esta función es la puerta de casi toda ruta que luego usa service
 * role; con `null`, ninguna ruta actual o futura la acepta como asesor y su
 * panel usa solo sus RPC y `/api/acceso`. Se descarta en memoria (es una sola
 * fila por `id`): no hay lista que filtrar en la consulta.
 */
export async function fetchCurrentAgent(supabase: SupabaseClient): Promise<Agent | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return null;

  const sub = subDelToken(session.access_token);
  if (!sub) return null;

  const { data, error } = await supabase
    .from("agents")
    .select("id, display_name, full_name, avatar_url, role, is_active")
    .eq("id", sub)
    .maybeSingle();

  if (error) throw error;
  const agente = mapAgent(data as RawAgent | null);
  if (agente?.role === "seguridad") return null;
  return agente;
}

/**
 * La última tasa del BCV que haya guardada, por fecha de vigencia.
 *
 * A diferencia de `getBcvRate`, esto no sale a leer bcv.org.ve: solo consulta
 * la tabla, así que se puede llamar desde el navegador. Lo usa el cierre de
 * venta, que necesita la tasa para pasar a dólares un repuesto con precio en
 * bolívares. Devuelve 0 si todavía no hay ninguna tasa cargada.
 */
export async function fetchLatestBcvRate(supabase: SupabaseClient): Promise<number> {
  const { data, error } = await supabase
    .from("exchange_rates")
    .select("usd_to_ves")
    .order("rate_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return 0;
  return Number((data as { usd_to_ves: number }).usd_to_ves) || 0;
}

// ---------------------------------------------------------------------------
// Enlaces de catálogo (T2, plan "Nada sin leer, un solo catálogo y la
// factura Saint", 18/9/2026, D3). Fuente única de las URLs de Google Drive
// que hoy están pegadas a mano en escenarios y mensajes rápidos — ver
// `catalog-links.ts` para el porqué y `public.catalog_links` (migración
// 20260918010000) para las columnas.
// ---------------------------------------------------------------------------

interface RawCatalogLink {
  id: string;
  key: string;
  label: string;
  url: string;
  sort_order: number;
  is_active: boolean;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

function mapCatalogLink(row: RawCatalogLink): CatalogLink {
  return {
    id: row.id,
    key: row.key,
    label: row.label,
    url: row.url,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const CATALOG_LINK_COLUMNS = "id, key, label, url, sort_order, is_active, updated_by, created_at, updated_at";

/**
 * Todos los catálogos, activos e inactivos: lo que administra el panel de
 * Control IA (sección "Enlaces de catálogo", T4a). Lanza ante un error —a
 * diferencia de `fetchActiveCatalogLinks`, un supervisor mirando el panel sí
 * necesita enterarse si la lectura falló, no ver una lista vacía como si no
 * hubiera nada cargado.
 */
export async function fetchCatalogLinks(supabase: SupabaseClient): Promise<CatalogLink[]> {
  const { data, error } = await supabase.from("catalog_links").select(CATALOG_LINK_COLUMNS).order("sort_order");

  if (error) throw error;
  return (data as RawCatalogLink[]).map(mapCatalogLink);
}

/**
 * Solo los catálogos ACTIVOS, en orden — lo que consumen `resolveCatalogMarkers`
 * en el turno de la IA (con el cliente admin, junto a `business_hours` en el
 * mismo `Promise.all`, T3) y el shell de la bandeja para los mensajes
 * rápidos de los asesores (T4b). NUNCA lanza: un enlace de catálogo es un
 * dato de conveniencia, no algo que deba tumbar un turno o dejar sin abrir
 * la bandeja — ante un error cae a `[]` (ningún marcador resuelve, D6 se
 * encarga del resto) y deja el aviso en consola, mismo criterio que
 * `fetchBusinessHours` de acá arriba.
 *
 * T7 (19/9/2026): la promesa "nunca lanza" solo cubría el `error` que
 * devuelve Supabase, no una EXCEPCIÓN de verdad (p. ej. `fetch failed` de
 * red, antes de que la librería llegue a resolver `{data, error}`) — esa se
 * colaba entera y sí podía tumbar a quien llamara sin `try/catch` propio.
 * El `try/catch` de acá cubre las dos vías con el mismo resultado.
 */
export async function fetchActiveCatalogLinks(supabase: SupabaseClient): Promise<CatalogLink[]> {
  try {
    const { data, error } = await supabase
      .from("catalog_links")
      .select(CATALOG_LINK_COLUMNS)
      .eq("is_active", true)
      .order("sort_order");

    if (error) {
      console.error("No se pudieron leer los enlaces de catálogo, se sigue sin ninguno:", error);
      return [];
    }

    return (data as RawCatalogLink[]).map(mapCatalogLink);
  } catch (error) {
    console.error("No se pudieron leer los enlaces de catálogo, se sigue sin ninguno:", error);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Seba v2: formas de pago, bienvenida, modo, Cashea y áreas (Entrega 2 de Seba
// v2, "Los datos del negocio", 16/11/2026). Tipos y validación en
// `payment-methods.ts` y `seba-v2-config.ts`; columnas en las migraciones
// 20261116020000 (`payment_methods`) y 20261116030000 (`agent_settings` y
// `agents.areas`).
// ---------------------------------------------------------------------------

interface RawPaymentMethod {
  key: string;
  label: string;
  currency: PaymentMethodCurrency;
  instructions: string;
  seba_entrega: boolean;
  is_active: boolean;
  sort_order: number;
  updated_at: string;
}

/**
 * Todas las formas de pago de contado, activas e inactivas (el panel necesita
 * ver las apagadas para volver a encenderlas), por `sort_order` y luego por
 * nombre. Lanza ante un error: un supervisor mirando el panel tiene que
 * enterarse de que la lectura falló, no ver una lista vacía como si no
 * hubiera ninguna cargada.
 */
export async function fetchPaymentMethods(supabase: SupabaseClient): Promise<PaymentMethodConfig[]> {
  const { data, error } = await supabase
    .from("payment_methods")
    .select("key, label, currency, instructions, seba_entrega, is_active, sort_order, updated_at")
    .order("sort_order")
    .order("label");

  if (error) throw error;
  return (data as RawPaymentMethod[]).map((row) => ({
    key: row.key,
    label: row.label,
    currency: row.currency,
    instructions: row.instructions,
    sebaEntrega: row.seba_entrega,
    isActive: row.is_active,
    sortOrder: row.sort_order,
    updatedAt: row.updated_at,
  }));
}

/** Postgres `undefined_column`: la base todavía no tiene la migración 20261116030000. */
const UNDEFINED_COLUMN = "42703";

/**
 * La configuración de Seba v2 (modo, límites de la sombra, bienvenida, Cashea).
 *
 * Devuelve `null` SOLO cuando la base todavía no tiene las columnas (42703:
 * falta aplicar la migración 20261116030000); cualquier otro error se lanza.
 * Por eso estas columnas NO se sumaron al `select` de `fetchAgentSettings`:
 * Control IA tiene que seguir abriendo —el interruptor global de la IA vive
 * ahí— aunque el código llegue antes que la migración. Y `null` no es
 * "vacío": el panel lo pinta como "no disponible", nunca como un texto o un
 * modo en blanco que parezca configurado.
 */
export async function fetchSebaV2Config(supabase: SupabaseClient): Promise<SebaV2Config | null> {
  const { data, error } = await supabase
    .from("agent_settings")
    .select(
      "seba_v2_modo, shadow_daily_cap_usd, shadow_sample_pct, welcome_text, welcome_followups, cashea_datos_text, cashea_minimo_usd, cashea_seis_cuotas_desde_usd"
    )
    .eq("id", true)
    .single();

  if (error) {
    if ((error as { code?: string }).code === UNDEFINED_COLUMN) {
      console.error(
        "No se pudo leer la configuración de Seba v2: falta aplicar la migración 20261116030000 en la base.",
        error
      );
      return null;
    }
    throw error;
  }

  return {
    modo: parseSebaV2Mode(data.seba_v2_modo),
    // `numeric` llega como string o como number según el cliente: se normaliza.
    shadowDailyCapUsd: Number(data.shadow_daily_cap_usd),
    shadowSamplePct: Number(data.shadow_sample_pct),
    welcomeText: data.welcome_text,
    welcomeFollowups: Array.isArray(data.welcome_followups) ? (data.welcome_followups as string[]) : [],
    casheaDatosText: data.cashea_datos_text,
    casheaMinimoUsd: Number(data.cashea_minimo_usd),
    casheaSeisCuotasDesdeUsd: Number(data.cashea_seis_cuotas_desde_usd),
  };
}

/**
 * Áreas de cada asesor, por id. `null` SOLO cuando falta la columna (42703,
 * migración 20261116030000); otro error se lanza. Va aparte de `fetchAllAgents`
 * y de los demás `select` de `agents` por el mismo motivo que
 * `fetchSebaV2Config`: sumar `areas` a esos `select` tumbaría la bandeja entera
 * si el código llega antes que la migración.
 */
export async function fetchAgentAreas(supabase: SupabaseClient): Promise<Record<string, Area[]> | null> {
  const { data, error } = await supabase.from("agents").select("id, areas");

  if (error) {
    if ((error as { code?: string }).code === UNDEFINED_COLUMN) {
      console.error(
        "No se pudieron leer las áreas de los asesores: falta aplicar la migración 20261116030000 en la base.",
        error
      );
      return null;
    }
    throw error;
  }

  const areasPorAsesor: Record<string, Area[]> = {};
  for (const row of data as { id: string; areas: unknown }[]) {
    areasPorAsesor[row.id] = parseAreas(row.areas);
  }
  return areasPorAsesor;
}
