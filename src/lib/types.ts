import type { BusinessHours } from "@/lib/business-hours";
import type { ImageFields, StoredReadingStatus } from "@/lib/media-reading-fields";
import type { Area } from "@/lib/seba-v2-config";

/**
 * `caja` (13/10/2026): cuentas que solo VEN el Inventario. No son asesores: no
 * reciben escaladas, no salen en listas de asignación ni en el roster.
 *
 * `seguridad` (2/12/2026, plan "El CRM solo abre en las computadoras del
 * negocio", D2/D13): la cuenta de los dueños que aprueba equipos desde
 * `/seguridad`. No es un asesor ni existe para el resto del CRM:
 * `fetchCurrentAgent` la devuelve como `null` y ninguna lista ni reparto la
 * incluye. Nunca se otorga desde la app: solo el script del VPS.
 */
export type AgentRole = "agent" | "supervisor" | "admin" | "caja" | "seguridad";

/**
 * Lo mínimo para nombrar a un asesor en una fila de lista. Las filas de la
 * bandeja viajan por decenas en cada respuesta: cargar acá el perfil completo
 * multiplicaba el payload sin que ninguna lista lo mostrara.
 */
export interface AgentRef {
  id: string;
  displayName: string;
}

export interface Agent extends AgentRef {
  fullName: string | null;
  avatarUrl: string | null;
  role: AgentRole;
  isActive: boolean;
}

export type ChannelStatus = "connected" | "disconnected" | "pending";
export type CanalBuzon = "todos" | "whatsapp" | "instagram";

export interface InstagramChannel {
  id: string;
  label: string;
  status: ChannelStatus;
}

export interface WhatsappChannel {
  id: string;
  label: string;
  phoneNumber: string;
  phoneNumberId: string | null;
  status: ChannelStatus;
}

/**
 * Salud del canal (T3.4, 5/9/2026): lo que llega por
 * `phone_number_quality_update`/`account_update`, aparte de los datos de
 * conexión de arriba. Todo null hasta el primer webhook de esos dos tipos —
 * la tarjeta "Salud del número" de Control de IA lo pinta como "sin datos"
 * en vez de fingir una calidad que Meta nunca reportó.
 */
export interface WhatsappChannelHealth {
  id: string;
  label: string;
  qualityRating: string | null;
  messagingLimit: string | null;
  accountRestrictions: Record<string, unknown> | null;
  healthUpdatedAt: string | null;
}

export type TagColor = "default" | "accent" | "success" | "warning" | "danger";

export interface Tag {
  id: string;
  label: string;
  color: TagColor;
}

export type CedulaType = "V" | "E";

/**
 * Lo mínimo para poner un nombre en una tarjeta. El tablero y el roster
 * pintan iniciales y nombre, nada más: cargarles el avatar y las etiquetas
 * de cada contacto multiplicaba una respuesta que ya trae cientos de filas.
 */
export interface ContactName {
  id: string;
  phoneNumber: string;
  instagramUsername?: string;
  displayName: string | null;
  profileName: string | null;
}

/**
 * El contacto tal como lo pinta una fila de la bandeja: quién es y sus
 * etiquetas. La cédula y la dirección son de la ficha, no de la fila — se
 * cargan con el detalle al abrir la conversación.
 */
export interface ContactSummary extends ContactName {
  avatarUrl: string | null;
  tags: Tag[];
}

export interface Contact extends ContactSummary {
  cedulaType: CedulaType | null;
  cedulaNumber: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
}

export type ConversationStatus = "open" | "pending" | "closed";
export type DealStatus = "none" | "in_progress" | "won" | "lost" | "returned";

/** Con qué pagó el cliente. Se elige al cerrar la venta y después no se toca. */
export type PaymentMethod = "pago_movil" | "transferencia" | "zelle" | "cashea";

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  pago_movil: "Pago Móvil",
  transferencia: "Transferencia Bancaria",
  zelle: "Zelle",
  cashea: "Cashea",
};

/** El orden en que se ofrecen en el selector del cierre. */
export const PAYMENT_METHODS: PaymentMethod[] = ["pago_movil", "transferencia", "zelle", "cashea"];

/** Etapas del recorrido, en el orden en que las atraviesa un cliente. */
export type JourneyStageId =
  | "first_contact"
  | "inquiry"
  | "classifying"
  | "tool_running"
  | "assigned";

/**
 * La fila que miran el tablero y Control de IA: en qué punto del recorrido
 * está la conversación, de quién es y hace cuánto que no se mueve.
 *
 * Es la forma más liviana, y a propósito: esas dos vistas piden TODO el
 * trabajo abierto de una vez —cientos de filas— para contar por etapa y por
 * asesor. Lo que no cuentan ni pintan no viaja: ni la vista previa del
 * último mensaje, ni el estado de entrega, ni el avatar, ni las etiquetas
 * del contacto (los reclamos llegan por `TicketTagsByContact`, que son unas
 * pocas filas en vez de una relación anidada por cada conversación).
 */
export interface BoardConversation {
  id: string;
  /** Las conversaciones anteriores a Instagram pertenecen a WhatsApp. */
  canal?: Exclude<CanalBuzon, "todos">;
  contact: ContactName;
  status: ConversationStatus;
  unreadCount: number;
  /**
   * El asesor apartó el chat a propósito para volver después, aunque no le
   * quede ningún mensaje por leer. Va aparte de `unreadCount` justamente
   * para no inventar un mensaje que no existe: el contador sigue diciendo
   * la verdad y la bandeja combina las dos cosas.
   */
  manuallyUnread: boolean;
  assignedAgent: AgentRef | null;
  aiEnabled: boolean;
  dealStatus: DealStatus;
  /** Viaja en la fila porque el refresco en vivo compara con él para saber si la venta cambió. */
  dealVerified: boolean;
  lastCustomerMessageAt: string | null;
  lastMessageAt: string | null;
  /**
   * Cuándo salió la última RESPUESTA REAL hacia el cliente: un asesor o la
   * IA, sin contar una nota interna, un evento de sistema, la bienvenida
   * automática ni un envío que Meta rechazó (`whatsapp_status='failed'`).
   * Null si nadie respondió todavía (o si la única respuesta que hubo se
   * invalidó).
   *
   * Es lo único que `awaitingReply()` compara contra `lastCustomerMessageAt`
   * desde la migración 20260905010000 (T0.1, "La bandeja que no pierde").
   * Antes de esa fecha `awaitingReply()` comparaba contra `lastMessageAt`,
   * que avanza con CUALQUIER mensaje visible — por eso una nota, un evento
   * de sistema, la bienvenida o un envío rechazado por Meta apagaban
   * "esperando respuesta" sin que el cliente hubiera recibido nada.
   */
  lastReplyAt: string | null;
  /** Quién dio la última respuesta real (ver `lastReplyAt`). Null si nadie ha respondido todavía. */
  lastReplySender: "agent" | "ai" | null;
  /**
   * Alguna vez salió de acá una respuesta que el cliente pueda leer, de un
   * asesor o de la IA. No cuentan los eventos de sistema ni las notas
   * internas.
   *
   * Es lo que separa "nadie contestó nunca" de "el último mensaje es del
   * cliente", que es lo único que sabe `awaitingReply()`. Pero es vitalicio:
   * una vez en `true` no vuelve a `false`, así que no sirve como corte de
   * "sin atender" — un chat contestado hace meses lo sigue teniendo en
   * `true` aunque hoy esté esperando de nuevo. Ese fue el plan de la entrega
   * 2 (partir la píldora "Sin contestar" por este campo); probarlo así vació
   * la píldora en producción el 28/8/2026, y la decisión de ese día lo
   * reemplazó por un corte de tiempo, no de historial: la ventana de 24 h de
   * Meta (`isStalePending`, src/lib/dashboard.ts). Ese corte de tiempo nunca
   * volvió a vivir en la bandeja —ni siquiera con el regreso de la píldora
   * "Pendientes" el 30/8/2026, que la partición de `buildInboxSections`
   * (src/lib/inbox-sections.ts) resuelve por LECTURA, no por ventana—; sigue
   * siendo terreno exclusivo del Dashboard y el `AgentHomePanel`. El campo
   * se conserva porque `neverRepliedOnly` (src/lib/data.ts) lo sigue usando
   * como herramienta disponible.
   */
  hasReply: boolean;
  createdAt: string;
  /** Etapa reportada por el agente de IA. Null = se deduce del resto del estado. */
  journeyStage: JourneyStageId | null;
  /** Intención detectada por la IA: compra, devolución, reclamo… */
  intent: string | null;
  /** Herramienta que la IA está ejecutando ahora mismo. */
  activeTool: string | null;
  /** Última vez que se envió el mensaje de bienvenida. */
  welcomeSentAt: string | null;
}

/**
 * La fila de la bandeja: lo del tablero más lo que hace falta para pintar
 * una línea de chat —la vista previa, el doble check, el avatar y las
 * etiquetas—. La bandeja carga de a 30, así que puede permitírselo.
 *
 * La ficha completa del buzón y del contacto y el detalle de la venta
 * viven en `Conversation` y se piden al abrir cada chat.
 */
export interface ConversationSummary extends BoardConversation {
  contact: ContactSummary;
  lastMessagePreview: string | null;
  /** De quién es el último mensaje. El doble check solo aplica a los salientes. */
  lastMessageDirection: MessageDirection | null;
  /** Estado de entrega del último mensaje saliente: null en los entrantes. */
  lastMessageStatus: WhatsappMessageStatus | null;
  /**
   * El área a la que Seba v2 derivó el caso (16/11/2026, píldora «Área»).
   * OPCIONAL a propósito: hay decenas de fixtures de conversación en los
   * tests y `undefined` se trata igual que `null` — sin área. Nadie la escribe
   * todavía (lo hará la entrega 3 de Seba v2).
   */
  escalationArea?: Area | null;
}

/**
 * Qué etiquetas de reclamo tiene cada contacto, por id de contacto.
 *
 * Un reclamo es un contacto etiquetado (ver `lib/dashboard.ts`), y las
 * etiquetas de reclamo son un puñado. Traerlas aparte cuesta dos consultas
 * chicas y planas; traerlas embebidas costaba una relación anidada
 * (`contact_tags(tag:tags(...))`) que PostgREST resuelve con un lateral por
 * fila, en cada una de las cientos de filas del tablero.
 */
export type TicketTagsByContact = ReadonlyMap<string, Tag[]>;

/** La conversación completa, la que abre el chat. Se pide de a una por id. */
export interface Conversation extends ConversationSummary {
  contact: Contact;
  channel: WhatsappChannel | InstagramChannel;
  assignedAgent: Agent | null;
  dealClosedAt: string | null;
  dealPaymentProofUrl: string | null;
  /** Monto real de la venta, tomado de las cotizaciones que el agente seleccionó al cerrar. Null si aún no se cerró con ítems. */
  dealAmount: number | null;
  dealCurrency: string | null;
  dealVerifiedAt: string | null;
  dealVerifiedBy: Agent | null;
  /** Con qué pagó el cliente. Null en las ventas cerradas antes de que existiera el campo. */
  dealPaymentMethod: PaymentMethod | null;
  /**
   * Quién cerró la venta. No es el agente asignado: el hilo puede reasignarse
   * después, o puede cerrarlo el supervisor sobre una conversación ajena.
   */
  dealClosedBy: Agent | null;
  /**
   * De qué anuncio "Click to WhatsApp" vino esta conversación (T3.2,
   * 5/9/2026). Null si no vino de un anuncio. Solo vive en `Conversation`
   * (el detalle, para el banner de la cabecera del chat) y no en
   * `BoardConversation`/`ConversationSummary`: la bandeja no lo pinta, y es
   * jsonb que no vale la pena arrastrar en cada fila de la lista.
   */
  referral: ConversationReferral | null;
}

/**
 * Una venta cerrada, para la sección Ventas. Antes esa sección cargaba el
 * histórico completo de conversaciones para quedarse con las ganadas: esto es
 * la consulta al revés — solo las vendidas, con la ficha del contacto que el
 * detalle de la venta sí muestra y sin nada de bandeja.
 */
export interface Sale {
  id: string;
  contact: Contact;
  dealStatus: DealStatus;
  dealClosedAt: string | null;
  dealPaymentProofUrl: string | null;
  dealAmount: number | null;
  dealCurrency: string | null;
  dealVerified: boolean;
  dealVerifiedAt: string | null;
  dealVerifiedBy: AgentRef | null;
  dealPaymentMethod: PaymentMethod | null;
  dealClosedBy: AgentRef | null;
  /**
   * Número de la factura emitida en Saint, el sistema administrativo del
   * negocio (D9, plan "Nada sin leer, un solo catálogo y la factura Saint",
   * 18/9/2026). `null` en las ventas cerradas antes de esa fecha, que no lo
   * tienen; el modal de Cerrar venta lo exige desde entonces. No confundir
   * con `invoices.number` (el correlativo INTERNO `SBK-000123`): son dos
   * números distintos para dos sistemas distintos.
   */
  saintInvoiceNumber: string | null;
  createdAt: string;
}

/** Un tramo del gráfico de 24 h: qué pasó en esa hora del día. */
export interface HourlyActivity {
  hour: number;
  inbound: number;
  ai: number;
  agent: number;
}

export type MessageDirection = "inbound" | "outbound";
export type MessageSenderType = "customer" | "agent" | "ai" | "system";
export type MessageType =
  | "text"
  | "image"
  | "audio"
  | "video"
  | "document"
  | "sticker"
  | "template"
  | "system_event"
  | "interactive"
  | "order"
  | "unsupported";
export type WhatsappMessageStatus = "sent" | "delivered" | "read" | "played" | "failed";

/**
 * Un ítem de un pedido armado desde el catálogo de WhatsApp
 * (`messages.payload.productItems`, T3.2, 5/9/2026). Meta no manda el
 * nombre del producto, solo el `productRetailerId` (el SKU dado de alta en
 * el catálogo).
 */
export interface OrderPayloadItem {
  productRetailerId: string;
  quantity: number;
  itemPrice: number;
  currency: string;
}

/**
 * `messages.payload`, tipado con el mínimo que la burbuja necesita pintar
 * (T3.2, 5/9/2026): jsonb sin esquema fijo en la base porque cambia según el
 * tipo de mensaje, pero cada tipo que la UI sabe representar tiene su forma
 * acá. El resto (`referredProduct` de un anuncio) viaja en la fila pero no
 * tiene lector propio todavía.
 */
export interface MessagePayload {
  /** Solo cuando `messageType === 'interactive'` y vino de un botón/lista. */
  type?: "button_reply" | "list_reply" | "button" | string;
  /** El id de Meta del botón/ítem de lista respondido. */
  id?: string;
  /** El payload configurado en la plantilla, cuando la respuesta fue a un botón de plantilla. */
  template?: string;
  /** Solo cuando `messageType === 'order'`. */
  catalogId?: string;
  productItems?: OrderPayloadItem[];
  /**
   * Solo cuando `messageType === 'system_event'` (webhook `handleSystemMessage`,
   * 6/9/2026): qué evento de sistema de Meta generó esta fila —
   * `"user_changed_number"` es el único con lector propio hoy (el botón de la
   * burbuja, 8/9/2026).
   */
  systemType?: string;
  /**
   * Solo cuando `messageType === 'system_event'` y `systemType ===
   * 'user_changed_number'` (webhook `handleSystemMessage`, 6/9/2026): el
   * número que tenía el contacto antes del cambio.
   */
  previousPhone?: string;
  /**
   * Solo cuando `messageType === 'system_event'` y `systemType ===
   * 'user_changed_number'` (webhook `handleSystemMessage`, 6/9/2026): el
   * número nuevo. Cuando ya tenía conversación propia en el CRM (D2) el
   * contacto de ESTE hilo no se movió a él, y la burbuja ofrece saltar a esa
   * otra conversación (botón del 8/9/2026).
   */
  newPhone?: string;
}

/**
 * De qué anuncio "Click to WhatsApp" vino la conversación
 * (`conversations.referral`, T3.2, 5/9/2026). `receivedAt` es lo que compara
 * el banner de la cabecera del chat contra la ventana de 72 h — no es un
 * campo que mande Meta, se guarda al recibir el mensaje que trae `referral`.
 */
export interface ConversationReferral {
  headline: string | null;
  sourceUrl: string | null;
  receivedAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  direction: MessageDirection;
  senderType: MessageSenderType;
  senderAgent: Agent | null;
  messageType: MessageType;
  content: string | null;
  templateName: string | null;
  mediaUrl: string | null;
  isInternalNote: boolean;
  whatsappStatus: WhatsappMessageStatus | null;
  /**
   * Por qué Meta no pudo entregarlo, en palabras. Null salvo cuando
   * `whatsappStatus` es 'failed' — y aun ahí puede faltar, si el fallo llegó
   * sin motivo.
   *
   * Es lo que convierte el triángulo rojo en algo accionable: "el número no
   * existe" se arregla pidiéndole el número al cliente, "pasaron 24 h" se
   * arregla esperando a que vuelva a escribir. Sin esto los dos se ven igual y
   * el asesor reintenta, que no arregla ninguno de los dos.
   */
  whatsappError: string | null;
  /**
   * El código numérico de Meta detrás de `whatsappError` (T3.3, 5/9/2026).
   * `whatsappError` ya es la frase para el asesor; esto es lo que necesita la
   * burbuja para decidir si el motivo tiene, además, un botón que hacer algo
   * (hoy solo 131047 → abrir el selector de plantillas) — ver
   * `failureAction` en `whatsapp/failure-reason.ts`.
   */
  whatsappErrorCode: number | null;
  /**
   * Emoji con el que el cliente reaccionó a este mensaje. Null si no
   * reaccionó o si quitó la reacción.
   */
  reactionEmoji: string | null;
  replyToMessageId: string | null;
  /**
   * Datos crudos del tipo de mensaje sin columna propia (T3.2, 5/9/2026): el
   * botón/ítem respondido, el pedido del catálogo, el producto referido de un
   * anuncio, o el tipo real de Meta cuando `messageType === 'unsupported'`.
   */
  payload: MessagePayload | null;
  /**
   * Lectura automática del adjunto del cliente (plan "Seba lee fotos y
   * audios", 16/11/2026): la transcripción de un audio o la descripción de
   * una imagen, con su estado. Opcional a propósito: la lista de mensajes
   * llega de varios lados y hay muchos objetos `Message` armados a mano.
   */
  reading?: MessageReading | null;
  createdAt: string;
}

/** Una fila de `message_readings` ya mapeada para la interfaz. */
export interface MessageReading {
  kind: "audio" | "image";
  status: StoredReadingStatus;
  /** Transcripción (audio) o descripción (imagen). */
  text: string | null;
  /** Solo imagen: lo que el modelo leyó, ya validado. */
  fields: ImageFields | null;
  createdAt: string;
}

export interface Note {
  id: string;
  contactId: string;
  agent: Agent | null;
  content: string;
  createdAt: string;
}

export type TemplateCategory = "utility" | "marketing" | "authentication";
// 'paused'/'disabled' se suman en T3.4 (5/9/2026, migración 20260905060000):
// Meta pausa una plantilla por quejas repetidas antes de deshabilitarla del
// todo, y el webhook `message_template_status_update` los guarda tal cual.
export type TemplateStatus = "approved" | "pending" | "rejected" | "paused" | "disabled";

export interface WhatsappTemplate {
  id: string;
  name: string;
  language: string;
  category: TemplateCategory;
  bodyPreview: string;
  status: TemplateStatus;
}

export interface QuickReply {
  id: string;
  label: string;
  content: string;
  /**
   * Dueño del mensaje (T5b, "La ronda del cliente", 30/9/2026): `null` =
   * compartido, lo ven y editan todos los asesores; con un id = personal, solo
   * ese asesor (la RLS de la migración 20261001010000 ya filtra los ajenos).
   */
  ownerId: string | null;
  /**
   * Fotos de la respuesta (14/10/2026, "Respuestas rápidas con fotos"): hasta 10
   * rutas `quick-replies/…` dentro del bucket `whatsapp-media`, en el orden en
   * que salen. `[]` = solo texto. Al usarla en el chat entran como adjuntos
   * pendientes que el asesor puede quitar antes de enviar.
   */
  mediaPaths: string[];
}

/**
 * `link` anexa la URL al texto (sirve para cualquier URL: catálogo web,
 * Drive, una carpeta compartida). Los otros tres hacen que Meta descargue
 * el archivo, así que exigen una URL directa al archivo y pública.
 */
export type PlaybookAttachmentType = "link" | "image" | "document" | "video";

/** `wait`: queda a la espera del cliente. `escalate`: pasa a un asesor. */
export type PlaybookAfterSend = "wait" | "escalate";

/** Respuesta predeterminada que la IA envía verbatim al reconocer el escenario. */
export interface Playbook {
  id: string;
  name: string;
  triggerDescription: string;
  responseText: string;
  attachmentUrl: string | null;
  attachmentType: PlaybookAttachmentType | null;
  afterSend: PlaybookAfterSend;
  isActive: boolean;
  /**
   * Cuarta condición de "el repuesto manda" (H1, 18/9/2026) para que un
   * escenario calzado se CEDA al inventario real en vez de mandar su texto
   * predeterminado (T1, plan "El catálogo configurado sale siempre",
   * 21/9/2026, migración `20260921010000`). Nace en `false`: producción
   * medía "CATALOGO CASCOS"/"Catálogo general" como el 30 % de las
   * respuestas predeterminadas en 15 días, y cederlas todas a un inventario
   * que estaba apagado (`buscar_repuesto`, desde el 25/8/2026) las habría
   * dejado sin su PDF. El supervisor la marca a mano desde el panel.
   */
  cedeAlInventario: boolean;
  /**
   * Permiso para que este escenario salga MIENTRAS el cliente espera a un
   * asesor con la escalada abierta (T5, plan "Seba encuentra, no insiste, y
   * el mostrador no deja a nadie esperando", 28/9/2026, D7, migración
   * `20260928030000`). Nace en `false`: sin la marca el escenario no sale en
   * la espera y el turno deja una nota interna para el asesor. Aun marcado no
   * sale si es despedida, si escala al mandarse o si ya salió hace poco. El
   * backfill marcó solo Ubicación, Envio gratis Cashea y Postventa Cashea.
   */
  disponibleEnEspera: boolean;
  /**
   * Etiquetas que se aplican cuando este escenario responde, escale o no.
   *
   * Se llevan enteras y no como ids sueltos porque los dos lectores las
   * necesitan escritas: el panel pinta la píldora con su color, y la
   * bitácora del turno anota por nombre qué quedó etiquetado (un id en el
   * registro no le dice nada a quien lo lee).
   */
  tags: Tag[];
}

/** Herramienta del agente de IA con su interruptor del panel. Las filas las siembran las migraciones. */
export interface AgentTool {
  /** Contrato con el código (src/lib/ai/agent-tools.ts): no se renombra. */
  key: string;
  name: string;
  description: string;
  isEnabled: boolean;
}

/** Sección de la biblioteca de conocimiento. Las crea el equipo según cómo divida su información. */
export interface KnowledgeCategory {
  id: string;
  name: string;
  description: string | null;
}

/** Un tema que la IA puede consultar. El contenido es información con la que redacta, no un texto que envía verbatim. */
export interface KnowledgeEntry {
  id: string;
  categoryId: string;
  categoryName: string;
  title: string;
  content: string;
  /** Nombre del archivo (.md/.txt) del que se importó el contenido, si vino de uno. */
  sourceFilename: string | null;
  isActive: boolean;
  updatedAt: string;
}

/** `global`: se aplica a cualquier chat (default de la UI, decisión P2 del plan). `conversacion`: solo a la que la originó. */
export type LessonScope = "global" | "conversacion";

/**
 * `nota`: texto libre que el modelo lee como instrucción o corrección.
 * `sinonimo`: un par `synonymFrom`/`synonymTo` que `catalog-search.ts` usa
 * para expandir la búsqueda del catálogo — nunca se le muestra al modelo
 * como prosa (ver `ai_lessons.kind` en la migración 20260917020000).
 * `no_corregir` (A2 T9, D5, migración 20260930050000): una palabra que el
 * corrector de tipeos no debe tocar; vive en `synonymFrom`, `synonymTo` es
 * `null` y el alcance es siempre `global`.
 */
export type LessonKind = "nota" | "sinonimo" | "no_corregir";

/**
 * "Lecciones de Seba" (requisito 7 del cliente, plan "Seba atiende el
 * mostrador", 18/9/2026): una corrección o nota corta que un asesor le
 * escribe a la IA desde el chat — clic derecho sobre un mensaje, "Enseñar a
 * Seba…" — sin tocar código. Ver `public.ai_lessons`
 * (supabase/migrations/20260917020000_ai_lessons.sql) para las columnas y
 * los CHECK exactos; este tipo es su espejo en la app.
 */
export interface AiLesson {
  id: string;
  scope: LessonScope;
  kind: LessonKind;
  content: string;
  /** Con kind="sinonimo": el término que usa el cliente (jerga). */
  synonymFrom: string | null;
  /** Con kind="sinonimo": el término real del catálogo al que expande la búsqueda. */
  synonymTo: string | null;
  /** El mensaje del chat sobre el que se escribió la lección, si vino de ahí. */
  messageId: string | null;
  /** Copia del texto citado en el momento de crear la lección (snapshot, igual que invoices.customer/items). */
  messageExcerpt: string | null;
  conversationId: string | null;
  contactId: string | null;
  isActive: boolean;
  createdBy: string | null;
  /** Nombre del asesor que la escribió, ya resuelto para la lista del panel. "—" si el autor se borró. */
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Un enlace de catálogo (T2, plan "Nada sin leer, un solo catálogo y la
 * factura Saint", 18/9/2026, D3). Fuente única de las URLs de Google Drive
 * que hoy están pegadas a mano en tres escenarios y cuatro mensajes rápidos
 * — el catálogo de cascos tuvo cuatro IDs distintos en 25 días y el
 * 18/9/2026 circulaban dos versiones a la vez. Se consume por MARCADOR
 * (`{{catalogo:<key>}}`/`{{catalogos}}`, `catalog-links.ts`), nunca copiando
 * `url`. Ver `public.catalog_links` (migración 20260918010000) para los
 * CHECK exactos; este tipo es su espejo en la app.
 */
export interface CatalogLink {
  id: string;
  key: string;
  label: string;
  url: string;
  sortOrder: number;
  /** `false` lo saca de `{{catalogos}}` y deja SIN RESOLVER cualquier `{{catalogo:<key>}}` que lo referencie (D6). */
  isActive: boolean;
  /** El supervisor/admin que hizo el último cambio. `null` si se borró el agente (`on delete set null`). */
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Cortes de la bandeja. Primera reforma (28/8/2026, mañana): de cinco
 * píldoras que distinguían leído/asignado se pasó a tres iguales para todos
 * los roles — `pending`, `mine`, `all` — porque el corte por asignación no
 * servía de guarda (ver el historial en el comentario del case `pending` que
 * tenía inbox-filters.ts) y la separación nuevo/viejo se movió a las
 * secciones por ventana de 24h.
 *
 * Segunda reforma (28/8/2026, misma tarde, pedido directo del operador):
 * `pending` se retira de la bandeja. Su corte —trabajo que lleva más de 24h
 * sin respuesta— no desaparece, sigue vivo en `dashboard.ts`
 * (`awaitingReply`/`isStalePending`) y en el AgentHomePanel; deja de ser una
 * píldora de la lista de chats. En su lugar vuelve el corte por lectura como
 * `unread` — decisión consciente, no un regreso automático a lo viejo: esta
 * vez es GLOBAL de equipo (`unreadCount > 0 || manuallyUnread`, ver
 * `isUnread` en inbox-filters.ts), no por usuario, y una conversación
 * CERRADA con mensajes sin leer sí aparece ahí — cerrar el chat no es
 * leerlo. `filtersForRole` sigue existiendo como punto de entrada por si
 * mañana un rol necesita un corte propio.
 *
 * Tercera reforma (30/8/2026, pedido directo del operador, medida contra
 * producción, no contra intuición): `pending` vuelve, y no es un regreso a
 * ciegas a lo de antes de la segunda reforma. El dato que lo trajo: contra
 * la base real, "No leídas" resultó ser un subconjunto ESTRICTO de
 * "Pendientes" (`awaiting_reply and status <> 'closed'`) — 282 filas contra
 * 51, cero filas de "No leídas" por fuera de "Pendientes". Los 231 chats
 * leídos-y-sin-responder no tenían ninguna píldora que los alcanzara: solo
 * vivían en "Todos", enterrados por el orden por recencia. `pending` entra
 * como cuarta píldora y pasa a ser la que abre la bandeja; `unread` sigue
 * exactamente como la dejó la segunda reforma.
 *
 * Ese mismo día entró una quinta: "Sin dueño" (`unassigned`), la píldora
 * de la reforma "ningún lead invisible" (Etapa 1, ver CLAUDE.md) — los
 * chats que el SISTEMA soltó (la IA apagada, la ventana vencida, tres
 * intentos fallidos), leídos contra la bitácora de traspasos.
 *
 * Sexta el 5/9/2026 (T1.5 del plan "La bandeja que no pierde"): "Escaladas"
 * (`escalated`). No mira la bitácora como "Sin dueño": mira el estado VIVO
 * de la conversación ya escalada a un humano (`journeyStage`/`aiEnabled`) y
 * separa la que sigue sin que un asesor le haya escrito de verdad al
 * cliente —incluida la que la IA "cerró" con un mensaje de cortesía antes
 * de apagarse, que sí cuenta como respuesta real a efectos de
 * `awaiting_reply` pero no vino de un humano— de la que ya recibió una
 * respuesta suya y dejó de esperar. Ver `matchesFilter` (inbox-filters.ts)
 * para la fórmula exacta y el porqué de `lastReplySender`.
 *
 * Séptima el 16/11/2026 (decisión del operador, rework de Seba v2): "Área"
 * (`area`) — las conversaciones que la IA derivó a un área del negocio
 * (`conversations.escalation_area`: pagos, ventas, envíos, reclamos), con una
 * fila de chips para elegir cuál. Pedido para que cada área vea sus casos.
 */
export type InboxFilter =
  | "pending"
  | "unread"
  | "mine"
  | "all"
  | "unassigned"
  | "escalated"
  | "area";

export type InboxSort = "recent" | "oldest";

/**
 * Corte por día de la bandeja (T1 del plan "Seis frentes del buzón",
 * 8/9/2026): `"today"` (default) muestra solo lo que habló HOY en
 * `America/Caracas` —cliente, asesor o IA, cualquiera de los tres mueve
 * `last_message_at`—; `"all"` es el interruptor "Ver todo" que vuelve a la
 * bandeja sin corte. Vive junto a `InboxFilter`/`InboxSort` porque es el
 * mismo tipo de decisión: qué ventana de la base entra a la lista, antes de
 * que la búsqueda o cualquier píldora se apliquen encima. La búsqueda
 * siempre ignora este corte (ver `applyInboxFilters`, inbox-filters.ts).
 */
export type InboxDayScope = "today" | "all";

/** Qué categoría detectó la IA en el mensaje del cliente. */
export type AgentIntent = "consulta_disponibilidad" | "devolucion" | "queja" | "otro";

export type AgentTurnAction = "answered" | "escalated" | "error";

/** Una fila de la bitácora de turnos del agente — alimenta el feed en vivo del panel de control. */
export interface AgentTurn {
  id: string;
  conversationId: string;
  /** Con quién fue el turno. Null en los turnos de prueba, sin conversación real. */
  contactName: string | null;
  intent: AgentIntent | null;
  action: AgentTurnAction;
  summary: string | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  /**
   * Parte de `outputTokens` gastada en razonamiento interno del modelo, sin
   * texto visible para el cliente (T4b, plan "La escalada se hace una vez y
   * la búsqueda responde", 21/9/2026 — motivado por dos turnos reales del
   * 21/9 con ~65.800 tokens de salida contra un mensaje de ~40). A
   * diferencia de `inputTokens`/`outputTokens`/`totalTokens` (`null` en
   * turnos de antes de que existiera la medición), esta columna nace `not
   * null default 0` en la base: `0` es un valor medido ("no razonó", o el
   * proveedor no lo separó), nunca "no se sabe" — por eso acá no es nullable.
   */
  reasoningTokens: number;
  /**
   * Parte de `inputTokens` servida desde el caché de prompts del proveedor,
   * SUMADA entre todas las llamadas del turno (T4, plan "Nada se pierde en
   * un corte ni en un deploy", 21-22/9/2026). `null` en los turnos de antes
   * de que la columna existiera (20260822090000) -- mismo criterio que
   * `inputTokens`/`outputTokens`/`totalTokens`, a diferencia de
   * `reasoningTokens` que nace `not null default 0`.
   */
  cachedInputTokens: number | null;
  /** Pasos que gastó el tool loop en este turno, contra el techo de 5. `null` en turnos de antes de esta columna (sin backfill). */
  steps: number | null;
  /** Nombres de las herramientas que el tool loop invocó, separados por coma (`""` si corrió y no usó ninguna). `null` en turnos de antes de esta columna. */
  toolsUsed: string | null;
  /** Escenario que resolvió el turno. Null = no coincidió ninguno y respondió el flujo genérico. */
  playbookId: string | null;
  /** Último mensaje del cliente del turno. Es lo que alimenta la lista de escenarios faltantes. */
  customerMessage: string | null;
  createdAt: string;
}

/**
 * Rendimiento de una persona del equipo, en «Control de agentes».
 *
 * Cada número viene por partida doble: el del día en curso —para ver quién
 * está cargado ahora— y el del período, para la foto sostenida.
 */
export interface AgentMetrics {
  agentId: string;
  /** Mensajes escritos a clientes. Las notas internas no cuentan: nadie las lee del otro lado. */
  messagesToday: number;
  messagesPeriod: number;
  /** Conversaciones distintas en las que escribió, más allá de las que tenga asignadas ahora. */
  conversationsToday: number;
  conversationsPeriod: number;
  salesToday: number;
  salesPeriod: number;
  /** Suma en USD de las ventas cerradas. Sale de las cotizaciones reales del chat. */
  salesAmountToday: number;
  salesAmountPeriod: number;
  /** Comprobantes verificados. Solo supervisión puede hacerlo. */
  verifiedToday: number;
  verifiedPeriod: number;
  /**
   * Mediana de segundos entre que le asignan una conversación y manda su
   * primer mensaje. Null si todavía no hay ninguna medida — el dato se
   * empezó a registrar el 22/08/2026 y no se puede reconstruir hacia atrás.
   */
  firstReplyMedianSeconds: number | null;
}

/** Interruptor global de la IA en todo el CRM. */
export interface AgentSettings {
  aiGloballyEnabled: boolean;
  /** Gasto máximo por día en USD. Null = sin tope. Al alcanzarlo la IA para hasta el día siguiente. */
  dailySpendCapUsd: number | null;
  /** Gasto de la IA en el día en curso, hora de Caracas. */
  spentTodayUsd: number;
  /**
   * Horario de atención de la tienda (Frente B, "El reloj dice la verdad",
   * 5/9/2026). Sale de `agent_settings.business_hours` ya validado por
   * `parseBusinessHours`: una fila rota en la base cae al horario por
   * defecto en vez de tumbar la lectura.
   *
   * Opcional y no `BusinessHours` a secas para no romper los fixtures de
   * `AgentSettings` que ya existían en otros frentes (panel de agente,
   * bandeja) antes de este campo: quien lo consuma cae a
   * `DEFAULT_BUSINESS_HOURS` si no viene. `fetchAgentSettings` SIEMPRE lo
   * llena.
   */
  businessHours?: BusinessHours;
  /**
   * Interruptor "Reasignar si el asesor tarda" (T10b-5, 29/9/2026, migración
   * 20260929020000). Nace apagado. Opcional por la misma razón que
   * `businessHours`: los fixtures de otros frentes no lo traen; quien lo lea
   * trata `undefined` como apagado. `fetchAgentSettings` SIEMPRE lo llena.
   */
  demoraActiva?: boolean;
  /**
   * Cuándo se encendió por última vez: el corte del backlog (nada anterior
   * dispara). Se conserva al apagar; al volver a encender se renueva.
   */
  demoraActivaDesde?: string | null;
}

/** Tarifa en USD por millón de tokens para un modelo — usada para calcular el costo del consumo de la IA. */
export interface ModelPricing {
  model: string;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
  updatedAt: string;
  updatedBy: string | null;
}

/** Tokens consumidos en un día — un punto del gráfico de consumo. */
export interface TokenUsageDay {
  date: string;
  tokens: number;
}

/** Consumo acumulado de un modelo, con su costo en USD si hay tarifa cargada. */
export interface ModelUsageSummary {
  model: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  usdCost: number | null;
}

/**
 * Un repuesto que la IA le cotizó al cliente en el chat (herramienta de
 * catálogo), con el precio exacto en el momento de la cotización. Es lo que
 * el agente elige al cerrar una venta -- el monto de la venta sale de acá,
 * nunca se escribe a mano.
 */
export interface ConversationQuote {
  id: string;
  productId: string | null;
  productName: string;
  priceUsd: number;
  priceBs: number;
  bcvRate: number;
  quotedAt: string;
}

/** Resumen de consumo de tokens para el panel de Control de IA. */
export interface TokenUsageSummary {
  totalTokens: number;
  totalUsd: number;
  hasUnpricedModels: boolean;
  byDay: TokenUsageDay[];
  byModel: ModelUsageSummary[];
  /**
   * Suma de `cached_input_tokens` de `agent_token_usage` (T4, plan "Nada se
   * pierde en un corte ni en un deploy", 21-22/9/2026, migración
   * 20260921040000): cuánto de la entrada se sirvió desde el caché de
   * prompts del proveedor, mucho más barato que la entrada normal. Sirve
   * para confirmar en dato si T6 (el prefijo estático de escenarios movido
   * al final) de verdad hizo cachear más.
   */
  totalCachedInputTokens: number;
  /** Suma de `reasoning_tokens` de `agent_token_usage`: razonamiento interno del proveedor, nunca visible para el cliente. */
  totalReasoningTokens: number;
}

/**
 * Una fila del agregado por fase de `agent_turn_calls` (T4, plan "Nada se
 * pierde en un corte ni en un deploy", 21-22/9/2026, RPC
 * `agent_turn_calls_by_phase`). Pintada en Control IA como la tabla chica
 * "Por fase", bajo el consumo de tokens -- responde en dato la promesa 7.4
 * del informe del VPS del 21/9/2026 ("maxOutputTokens/toolChoice sin prueba
 * directa").
 */
export interface TurnCallsByPhase {
  phase: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  /** El mayor `max_output_tokens` visto en esta fase durante la ventana. `null` sin ninguna llamada con techo explícito. */
  maxOutputTokensMax: number | null;
  /** Cuántas llamadas de esta fase salieron con `tool_choice = 'none'` -- el freno tras escalar (T2, "La escalada se hace una vez...", 21/9/2026). */
  toolChoiceNoneCalls: number;
}

// ---------------------------------------------------------------------------
// Pestaña «Búsquedas» de Control IA (T9, plan "Seba no cotiza lo que no es",
// 30/9/2026). Espejo, del lado del navegador, de lo que cada turno guarda en
// `agent_turns.catalog_queries` (`ConsultaCatalogo`, `lib/ai/tools.ts`, que es
// código de servidor y no se importa desde acá). ES UN CONTRATO: cambiarle la
// forma a `ConsultaCatalogo` exige subir su `v` y que `mapCatalogSearchQuery`
// (`data.ts`) siga leyendo las versiones anteriores. Todo lo que una fila v1
// (sin `v`, anterior a A2) no trae llega como `null` y la pantalla lo pinta
// «—», nunca como un cero o un vacío que parezca verdad.
// ---------------------------------------------------------------------------

/** Cómo terminó una búsqueda (`ResultadoConsulta` de tools.ts). */
export type CatalogSearchResult =
  | "con_existencia"
  | "agotados"
  | "generico"
  | "sin_resultados"
  | "sin_terminos"
  | "error";

/** Los tipos de aviso que la búsqueda le dice al cliente (`AvisoCatalogo` de tools.ts). */
export type CatalogNoticeType =
  | "universales"
  | "moto_sin_calce"
  | "relajado"
  | "relajado_agotado"
  | "variante_agotada"
  | "varias_opciones";

export interface CatalogSearchNotice {
  tipo: CatalogNoticeType;
  productoPedido: string | null;
  /** Lo que el aviso nombra (los términos relajados, la variante agotada, la moto o la marca), ya como texto; `null` si no trae nada. */
  detalle: string | null;
}

export interface CatalogCorrection {
  original: string;
  corregido: string;
}

/** Una búsqueda (una llamada a `buscar_productos`) dentro de un turno. */
export interface CatalogSearchQuery {
  /** 1 = fila anterior a A2 (sin `v`); 2 = con avisos, relajos y cotizados. */
  version: 1 | 2;
  /** El texto que de verdad se buscó. */
  query: string;
  /** La lista completa que mandó el modelo, o `null` si fue una consulta simple. */
  productos: string[] | null;
  /** Los términos OBLIGATORIOS (la primera alternativa de cada grupo). */
  terminos: string[];
  /** Moto con nombre. */
  moto: string[];
  /** Solo v2. */
  variantes: string[] | null;
  /** Solo v2. */
  relajados: string[] | null;
  /** Solo v2. */
  avisos: CatalogSearchNotice[] | null;
  /** Correcciones aplicadas. `[]` si no hubo. */
  corregido: CatalogCorrection[];
  /** Solo v2. */
  correccionDescartada: CatalogCorrection[] | null;
  /** Solo v2. */
  decision: string | null;
  /** Solo v2. */
  cotizados: { productId: string; nombre: string; stock: number; precioUsd: number }[] | null;
  /** Solo v2; también `null` si la búsqueda no trajo filas. */
  conteos: { calzan: number; conStock: number; nombranMoto: number; universales: number } | null;
  /** Solo v2. */
  motoIgnorada: boolean | null;
  /** Solo v2. */
  calzaEntero: boolean | null;
  resultado: CatalogSearchResult | null;
}

/** Un turno que tocó el catálogo, con todas sus búsquedas. */
export interface CatalogSearchTurn {
  id: string;
  conversationId: string;
  contactName: string | null;
  createdAt: string;
  customerMessage: string | null;
  action: AgentTurnAction;
  /** El motivo de la escalada del turno, si escaló. */
  escalationReason: string | null;
  consultas: CatalogSearchQuery[];
}

/** Bloque A: los conteos del período (RPC `resumen_busquedas`). */
export interface SearchSummary {
  turnos: number;
  busquedas: number;
  /** Cuántas búsquedas del período son v1 (no registran avisos, relajos ni cotizados). */
  v1: number;
  resultados: Record<CatalogSearchResult, number>;
  avisos: Record<CatalogNoticeType, number>;
  correcciones: number;
  descartadas: number;
  relajos: number;
  /** Relajos que terminaron en un producto CON existencia. */
  relajosCotizaron: number;
  cotizaciones: number;
  productosDistintos: number;
}

/** Bloque C: un término que no calzó (RPC `terminos_de_busquedas`). */
export interface SearchMissingTerm {
  termino: string;
  /** Veces que estuvo entre los obligatorios de una búsqueda sin resultados. */
  sinResultados: number;
  /** Veces que D3 lo relajó. */
  relajado: number;
  ultima: string | null;
}

/** Bloque D: una corrección propuesta y en qué terminaron sus búsquedas. */
export interface SearchCorrectionRow {
  original: string;
  corregido: string;
  veces: number;
  conExistencia: number;
  agotados: number;
  sinResultados: number;
  otros: number;
  ultima: string | null;
}

export interface SearchTerms {
  sinCalce: SearchMissingTerm[];
  correcciones: SearchCorrectionRow[];
}

/** Sugerencia de un asesor humano al supervisor sobre cómo mejorar el bot. */
export type AgentSuggestionStatus = "pending" | "reviewed";

export interface AgentSuggestion {
  id: string;
  agentId: string;
  agentName: string | null;
  content: string;
  status: AgentSuggestionStatus;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
}

// ---------------------------------------------------------------------------
// Clientes
//
// La sección Clientes no agrega tablas: reordena lo que ya existe (contacts,
// conversations, orders, order_items, notes) alrededor de la persona en vez
// de alrededor del hilo de chat.
// ---------------------------------------------------------------------------

/** Un renglón de una compra, tal como quedó registrado al cerrar la venta. */
export interface CustomerPurchaseItem {
  description: string;
  quantity: number;
  unitPrice: number;
}

/** Una compra cerrada, ya cruzada con la conversación donde se cerró. */
export interface CustomerPurchase {
  orderId: string;
  conversationId: string;
  purchasedAt: string;
  totalAmount: number;
  currency: string;
  verified: boolean;
  items: CustomerPurchaseItem[];
}

/**
 * Lo mínimo de una conversación que necesita el resumen del cliente. Se
 * declara aparte de `Conversation` a propósito: el resumen se calcula sobre
 * cientos de filas y no necesita etiquetas, canal, agente ni mensajes.
 */
export interface CustomerConversationRow {
  id: string;
  dealStatus: DealStatus;
  dealClosedAt: string | null;
  lastMessageAt: string | null;
  orderTotal: number | null;
  orderCurrency: string | null;
  orderPurchasedAt: string | null;
}

/** Lo comercial de un cliente, calculado a partir de sus conversaciones. */
export interface CustomerActivity {
  /** Suma de las compras cerradas en USD. Las devueltas y las eliminadas no cuentan. */
  totalSpentUsd: number;
  purchaseCount: number;
  lastPurchaseAt: string | null;
  lastMessageAt: string | null;
  conversationCount: number;
  /** Conversación más reciente: a dónde lleva el botón "Abrir chat". */
  latestConversationId: string | null;
  /**
   * Hubo compras en una moneda distinta de USD, así que `totalSpentUsd` no
   * es el total real. La UI lo advierte en vez de sumar peras con manzanas.
   */
  hasNonUsdPurchases: boolean;
}

/** Una fila de la lista de Clientes. */
export interface CustomerSummary {
  contact: Contact;
  activity: CustomerActivity;
}

/** La ficha completa de un cliente. */
export interface CustomerDetail {
  contact: Contact;
  activity: CustomerActivity;
  purchases: CustomerPurchase[];
  conversations: CustomerConversationRow[];
  notes: Note[];
}

// ---------------------------------------------------------------------------
// Inventario
//
// `products` es el inventario que la herramienta de catálogo de la IA lee en
// cada turno: lo que se edite acá es lo que la IA cotiza en el próximo
// mensaje, sin recargas ni sincronizaciones intermedias.
// ---------------------------------------------------------------------------

export type ProductCurrency = "USD" | "VES";

export interface ProductCompatibility {
  id: string;
  motoBrand: string;
  motoModel: string;
}

/**
 * Una foto de un repuesto (30/10/2026, plan «Cada repuesto con su foto»). Vive
 * en la tabla `product_photos` y en el bucket público `product-photos`; `url`
 * es la URL pública (no vence) que arma `productPhotoUrl`.
 */
export interface ProductPhoto {
  id: string;
  storagePath: string;
  url: string;
  isPrimary: boolean;
  position: number;
}

export interface Product {
  id: string;
  name: string;
  brand: string | null;
  price: number;
  currency: ProductCurrency;
  stockQuantity: number;
  description: string | null;
  isActive: boolean;
  updatedAt: string;
  compatibility: ProductCompatibility[];
  /** Kilogramos con 3 decimales; null = todavía sin cargar. Cashea lo exige para el envío gratis (T4, 8/9/2026). */
  weightKg: number | null;
  /**
   * Tarifa de envío MRW en USD para este producto (12/10/2026, plan "Precio
   * promoción y precio estándar (envío MRW)"). La calcula la base con un campo
   * calculado de PostgREST (`tarifa_envio_usd`) a partir de `weightKg`; el
   * cliente NO duplica la tabla de tarifas, solo la suma al precio. Null si el
   * peso es null/≤ 0/≥ 80 kg o no hay un rango que lo cubra.
   */
  shippingFeeUsd: number | null;
  /**
   * Precio divisa en USD: el `PrecioI3` de SAINT (`SAPROD`, = Precio3 / tasa, lo
   * calcula SAINT; corregido el 31/10/2026: no es `Precio1`, que en SAINT vale 0),
   * que la base expone como campo calculado de PostgREST `precio_divisa_usd`
   * (migración 20261030010000, corregida a `precioi3` en 20261031020000).
   * Informativo desde el 30/10/2026 (plan "Precio divisa desde SAINT"). Desde el
   * 6/11/2026 el carrito puede MOSTRARLO y COPIARLO con el interruptor
   * «BCV | Divisa» (`carrito-divisa.ts`), pero sigue sin cobrarse ni guardarse:
   * presupuesto, cierre de venta, factura y Seba usan BCV. `null` = SAINT no trae precio; un
   * 0 o un negativo tampoco es un precio (ver `precioDivisaDisplay`).
   */
  precioDivisaUsd: number | null;
  /**
   * Fotos del repuesto, la principal primero y luego por `position`
   * (`ordenarFotos`). Vacío = sin foto (30/10/2026, plan «Cada repuesto con su foto»).
   */
  fotos: ProductPhoto[];
  /**
   * Código de Saint, extraído por `saint.sync_products()` del `Código ERP: …`
   * que traía `description` (T1, plan "El inventario llega de Saint y no se
   * toca a mano", 25/9/2026, migración 20260925010000). Null en un producto
   * que nunca se enlazó con Saint (los cinco del seed local, por ejemplo).
   */
  saintCode: string | null;
  /**
   * Cuándo apareció este producto por primera vez en Saint. Null en la carga
   * inicial (nadie "llegó" el 24/8/2026, ya estaban) y en lo que nunca se
   * enlazó. Es lo que mide `isNewFromSaint` para el badge "Nuevo desde
   * Saint": 7 días, lo que tarda el asesor en cargarle el peso.
   */
  saintAddedAt: string | null;
  /**
   * Cuándo Saint dejó de traer este producto (desapareció de la fuente, o lo
   * marcó `activo ≠ 1`). Null mientras sigue en Saint. No se usa para nada
   * todavía en el CRM — queda disponible para cuando haga falta explicar por
   * qué un producto está inactivo.
   */
  saintRemovedAt: string | null;
}

/**
 * Tamaño del catálogo clon de motos (familias de motor, modelos comerciales,
 * reglas de compatibilidad y jerga). No se edita desde el CRM: se importa del
 * ERP. La sección lo muestra para que se vea qué tan cargado está lo que la
 * IA usa para resolver compatibilidades.
 */
export interface MotoCatalogSummary {
  engineFamilies: number;
  commercialModels: number;
  modelEngineLinks: number;
  compatibilityRules: number;
  searchSynonyms: number;
}

/**
 * De dónde salió un renglón de la venta: de una cotización real que la IA le
 * dio al cliente en el chat, o agregado a mano por el asesor desde el
 * inventario. En los dos casos el precio viene del catálogo — nunca se
 * escribe a mano. 17/11/2026 (entrega 3 de Seba v2): `seba` es el renglón que
 * Seba v2 puso al preparar el pago (la base ya lo acepta desde
 * `20261117010000`); `addToCart` sigue escribiendo solo `quote`/`inventory`.
 */
export type SaleItemOrigin = "quote" | "inventory" | "seba";

/**
 * A qué precio se cobra un renglón del carrito (14/10/2026): `promocion` es el
 * precio del catálogo; `estandar` es ese precio MÁS el envío MRW por peso
 * (`Product.shippingFeeUsd`). Lo elige el asesor por renglón.
 */
export type CartPriceKind = "promocion" | "estandar";

/**
 * Un renglón del carrito PERSISTENTE de una conversación (T8, plan "Seba
 * encuentra, no insiste, y el mostrador no deja a nadie esperando",
 * 28/9/2026, tabla `conversation_cart_items`). Guarda solo el producto y la
 * cantidad: el precio NO viaja acá porque es el VIGENTE (D6) —
 * `products` + tasa BCV, calculado por `priceCartLines`
 * (`conversation-cart.ts`)—. `quotedPriceUsd` es lo único "viejo": el precio
 * que Seba cotizó (`conversation_quotes.price_usd`) cuando el renglón vino de
 * una cotización, solo para mostrar "cotizado $X · hoy $Y" — nunca se cobra.
 */
export interface ConversationCartItem {
  id: string;
  conversationId: string;
  productId: string;
  quantity: number;
  origin: SaleItemOrigin;
  quoteId: string | null;
  quotedPriceUsd: number | null;
  /** A qué precio se cobra: promoción (default) o estándar (promoción + envío MRW). */
  priceKind: CartPriceKind;
  addedBy: string | null;
  createdAt: string;
  updatedAt: string;
  product: Product;
}

/**
 * Un sticker guardado en la biblioteca (T3a, "Seis frentes del buzón",
 * 8/9/2026): los que un cliente mandó y un asesor decidió conservar (clic
 * derecho → "Guardar sticker" en el chat) y los que se crean desde cero.
 * `url` es la ruta propia del CRM (vía `mediaUrlFor`, igual que
 * `Message.mediaUrl`), nunca la ruta cruda del bucket.
 */
export interface Sticker {
  id: string;
  url: string;
  name: string | null;
  animated: boolean;
  createdBy: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Facturas (T5, plan "Seis frentes del buzón", 8/9/2026)
//
// Las bases de la factura de una venta cerrada. Sin PDF en servidor —se
// imprime desde el navegador— y sin todos los datos fiscales del negocio
// todavía (RIF, dirección fiscal, si aplica IVA): `INVOICE_ISSUER`
// (`src/lib/invoices.ts`) los deja en null a propósito y la hoja los pinta
// como "Por definir" en vez de inventarlos. Ver el encabezado de
// `supabase/migrations/20260909040000_invoices.sql` para la historia
// completa.
// ---------------------------------------------------------------------------

export type InvoiceStatus = "draft" | "issued" | "void";

/**
 * Snapshot del contacto al momento de facturar: los mismos campos que
 * `Contact`, copiados —no una referencia viva—. Si después editan el
 * contacto, la factura ya generada no cambia.
 */
export interface InvoiceCustomerSnapshot {
  displayName: string;
  phoneNumber: string;
  cedulaType: CedulaType | null;
  cedulaNumber: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
}

/** Un renglón de la factura: copiado de `order_items` al generarla, no una referencia viva. */
export interface InvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

/**
 * Una factura. `customer`/`items` son el snapshot que explica la migración:
 * no cambian si después editan el contacto o el producto que le dieron
 * origen.
 */
export interface Invoice {
  id: string;
  number: number;
  conversationId: string | null;
  orderId: string | null;
  contactId: string;
  customer: InvoiceCustomerSnapshot;
  items: InvoiceItem[];
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  currency: "USD" | "VES";
  /** Tasa BCV vigente al generar la factura. Null si no se pudo leer ese día. */
  bcvRate: number | null;
  status: InvoiceStatus;
  issuedAt: string | null;
  issuedBy: AgentRef | null;
  voidedAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}
