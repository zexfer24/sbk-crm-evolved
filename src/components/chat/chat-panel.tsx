"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Lock, Megaphone, Unlock, UserPlus, UserMinus } from "lucide-react";
import { toast } from "@heroui/react";
import type { Agent, CatalogLink, Conversation, Message, QuickReply, WhatsappTemplate } from "@/lib/types";
import type { OutboxItem } from "@/lib/outbox";
import { createClient } from "@/lib/supabase/client";
import { contactName, initials } from "@/lib/dashboard";
import {
  assignToMe,
  closeConversation,
  intervene,
  reopenConversation,
  setAiEnabled,
  unassign,
} from "@/lib/mutations";
import { groupMessagesForRender } from "@/lib/message-grouping";
import { AiStatusBanner } from "@/components/chat/ai-status-banner";
import { MessageBubble } from "@/components/chat/message-bubble";
import { MediaGroup } from "@/components/chat/media-group";
import { OutboxBubble } from "@/components/chat/outbox-bubble";
import { Composer } from "@/components/chat/composer";
import { SebaSuggestion } from "@/components/chat/seba-suggestion";
import { useSebaSuggestion } from "@/components/chat/use-seba-suggestion";
import { TeachSebaModal } from "@/components/chat/teach-seba-modal";

/**
 * Cuánto dura el banner de "llegó desde el anuncio" en la cabecera del chat
 * (T3.2, 5/9/2026): pasadas 72 h desde que se recibió el `referral`, el
 * origen ya no es información fresca para el asesor y el banner deja de
 * pintarse — la fila sigue guardada en `conversations.referral`, solo se deja
 * de mostrar.
 */
const REFERRAL_BANNER_WINDOW_MS = 72 * 60 * 60 * 1000;

function isReferralFresh(referral: Conversation["referral"], now: Date = new Date()): boolean {
  if (!referral) return false;
  return now.getTime() - new Date(referral.receivedAt).getTime() < REFERRAL_BANNER_WINDOW_MS;
}

interface ChatPanelProps {
  conversation: Conversation;
  messages: Message[];
  templates: WhatsappTemplate[];
  quickReplies: QuickReply[];
  /**
   * Los catálogos ACTIVOS (T4b, 18/9/2026): el composer los necesita para
   * resolver `{{catalogo:<key>}}`/`{{catalogos}}` al usar un mensaje rápido.
   * Opcional con default `[]`, mismo criterio que el resto de siembras
   * nuevas de este archivo.
   */
  catalogLinks?: CatalogLink[];
  currentAgent: Agent;
  /** Queda historial más viejo que el que se está mostrando. */
  hasOlderMessages?: boolean;
  loadingOlderMessages?: boolean;
  /** El hilo todavía viene en camino: se pinta un esqueleto en vez de un vacío. */
  loadingMessages?: boolean;
  /** El interruptor general del CRM y el tope de gasto, para que el cartel de la IA no mienta. */
  aiGloballyEnabled: boolean;
  spendCapReached: boolean;
  onLoadOlderMessages?: () => void;
  /** Vuelve a la lista. Solo se muestra cuando la bandeja no cabe al lado. */
  onBack: () => void;
  /**
   * Los mensajes de esta conversación que todavía son de la cola de envío:
   * en camino, o caídos y esperando el reintento. Viven en el shell para que
   * cambiar de chat no los pierda.
   */
  outboxItems?: OutboxItem[];
  /** Encola un texto para esta conversación. */
  onSendText: (content: string, replyToMessageId: string | null) => void;
  onRetryOutbox?: (localId: string) => void;
  onDiscardOutbox?: (localId: string) => void;
  /**
   * El botón "Abrir el chat de {newPhone}" del aviso de cambio de número
   * (D2, 6/9/2026; botón del 8/9/2026): sin este callback la burbuja de
   * `system_event` solo informa, nunca ofrece el atajo.
   */
  onOpenConversationByPhone?: (phone: string) => Promise<boolean>;
  /**
   * Texto que el carrito del panel derecho deja en el cuadro de mensaje
   * (T4, plan "Ronda del cliente", 30/9/2026): baja tal cual hasta
   * `Composer.insertTextSignal`. `crm-shell.tsx` ya lo filtra por la
   * conversación abierta.
   */
  insertTextSignal?: { text: string; seq: number } | null;
  adjuntarFotoInventarioSignal?: { url: string; nombre: string; seq: number } | null;
  /**
   * Medianoche de Caracas de hoy (`useInboxDay("today")` de `crm-shell.tsx`),
   * para la franja «Más usados» del modal de mensajes rápidos (T8, plan
   * "Presupuestos y mensajes rápidos", 21/10/2026). Baja tal cual hasta
   * `Composer`; no se recalcula en ningún otro sitio. Opcional.
   */
  masUsadosHasta?: string | null;
  /**
   * Deja un texto en el cuadro de mensaje SIN enviarlo (entrega 3 de Seba v2,
   * 17/11/2026): el botón «Editar» de la sugerencia de copiloto lo usa.
   * `crm-shell.tsx` lo cablea al mismo `composerInsert` que ya usa el carrito
   * del panel derecho (misma señal con `seq`, filtrada por conversación).
   * Opcional: sin él, «Editar» no tiene a dónde llevar el texto.
   */
  onInsertText?: (text: string) => void;
}

export function ChatPanel({
  conversation,
  messages,
  templates,
  quickReplies,
  catalogLinks = [],
  currentAgent,
  hasOlderMessages = false,
  loadingOlderMessages = false,
  loadingMessages = false,
  aiGloballyEnabled,
  spendCapReached,
  onLoadOlderMessages,
  onBack,
  outboxItems = [],
  onSendText,
  onRetryOutbox,
  onDiscardOutbox,
  onOpenConversationByPhone,
  insertTextSignal,
  adjuntarFotoInventarioSignal,
  masUsadosHasta,
  onInsertText,
}: ChatPanelProps) {
  const [isIntervening, setIsIntervening] = useState(false);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  /**
   * "Enseñar a Seba…" (T6, 18/9/2026): mismo criterio que `replyingTo`, un
   * único mensaje a la vez. `null` mantiene el modal desmontado — no hace
   * falta el viaje a Supabase hasta que el asesor lo abre de verdad.
   */
  const [teachingMessage, setTeachingMessage] = useState<Message | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  /**
   * Pedido de abrir el selector de plantillas desde una burbuja (T3.3,
   * 5/9/2026): un envío rechazado con el código 131047 (ventana de 24 h
   * vencida) ofrece un botón que abre el mismo selector del composer, sin
   * que el asesor tenga que ir a buscarlo con el ícono de la barra. Un
   * contador y no un booleano: el composer lo mira con `openTemplateModalSignal`
   * y solo lo mira para saber si CAMBIÓ, así que dos pedidos seguidos (dos
   * burbujas fallidas distintas) abren el modal las dos veces.
   */
  const [templateModalSignal, setTemplateModalSignal] = useState(0);
  function handleOpenTemplatePicker() {
    setTemplateModalSignal((n) => n + 1);
  }

  /** Mensaje al que se acaba de saltar desde una cita, para señalarlo. */
  const [jumpedToId, setJumpedToId] = useState<string | null>(null);

  /**
   * Lleva la conversación hasta el mensaje citado.
   *
   * Una cita dice de qué se hablaba, pero en un hilo largo saber "de qué" sin
   * poder volver "a dónde" sirve de poco: el asesor termina desplazando a
   * mano hasta encontrarlo.
   *
   * Al abrir un chat solo se cargan los últimos mensajes, así que el citado
   * puede haber quedado más atrás. En ese caso se dice, en vez de que el
   * clic no haga nada y parezca que está roto.
   */
  function jumpToMessage(messageId: string) {
    const target = listRef.current?.querySelector(`[data-message-id="${messageId}"]`);
    if (!target) {
      toast.danger("Ese mensaje quedó más atrás: cargá los mensajes anteriores para verlo.");
      return;
    }
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    setJumpedToId(messageId);
  }

  const messagesById = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const renderItems = useMemo(() => groupMessagesForRender(messages), [messages]);

  // Un enviado cuyo mensaje real ya está en el hilo no se pinta dos veces: el
  // real manda, y el shell lo retirará de la cola en su próximo repaso.
  const visibleOutbox = outboxItems.filter(
    (item) => !(item.sentMessageId && messagesById.has(item.sentMessageId))
  );

  // Limpia la cita pendiente al cambiar de conversación (ajuste de estado
  // durante el render, en vez de un efecto, siguiendo la guía de React).
  const [lastConversationId, setLastConversationId] = useState(conversation.id);
  if (conversation.id !== lastConversationId) {
    setLastConversationId(conversation.id);
    setReplyingTo(null);
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
    // También al encolar: la burbuja provisional es el acuse del Enter y
    // tiene que quedar a la vista en el acto.
  }, [messages.length, visibleOutbox.length, conversation.id]);

  async function handleIntervene() {
    setIsIntervening(true);
    try {
      const supabase = createClient();
      await intervene(supabase, conversation.id, currentAgent);
      toast.success("Interviniste la conversación");
    } catch {
      toast.danger("No se pudo intervenir la conversación.");
    } finally {
      setIsIntervening(false);
    }
  }

  async function handleToggleAi() {
    try {
      const supabase = createClient();
      await setAiEnabled(supabase, conversation.id, currentAgent, !conversation.aiEnabled);
    } catch {
      toast.danger("No se pudo cambiar el estado de la IA.");
    }
  }

  async function handleAssignmentToggle() {
    try {
      const supabase = createClient();
      if (conversation.assignedAgent) {
        await unassign(supabase, conversation.id, currentAgent, conversation.assignedAgent.displayName);
      } else {
        await assignToMe(supabase, conversation.id, currentAgent);
      }
    } catch {
      toast.danger("No se pudo actualizar la asignación.");
    }
  }

  /**
   * Cerrar/reabrir desde la cabecera del chat (T2.1, 5/9/2026): misma acción
   * que ofrece el menú contextual de la bandeja, disponible también con el
   * chat ya abierto. `closeConversation`/`reopenConversation` pasan por su
   * propia ruta con cliente admin — ver la cabecera de esos dos módulos en
   * `mutations.ts` — así que acá no hace falta el cliente de sesión.
   */
  async function handleCloseConversation() {
    try {
      await closeConversation(conversation.id);
    } catch {
      toast.danger("No se pudo cerrar la conversación.");
    }
  }

  async function handleReopenConversation() {
    try {
      await reopenConversation(conversation.id);
    } catch {
      toast.danger("No se pudo reabrir la conversación.");
    }
  }

  /**
   * Fecha del último mensaje REAL de un asesor en este chat (no notas internas,
   * no mensajes de la IA): la sugerencia de copiloto deja de valer si una
   * persona escribió después de ella (entrega 3 de Seba v2, 17/11/2026).
   */
  const lastAgentMessageAt = useMemo(() => {
    let latest: string | null = null;
    for (const message of messages) {
      if (message.senderType !== "agent" || message.direction !== "outbound" || message.isInternalNote) continue;
      if (latest === null || message.createdAt > latest) latest = message.createdAt;
    }
    return latest;
  }, [messages]);

  const esInstagram = conversation.canal === "instagram";
  const usuarioInstagram = conversation.contact.instagramUsername;
  const suggestion = useSebaSuggestion({
    conversationId: conversation.id,
    agent: currentAgent,
    lastAgentMessageAt,
    ...(esInstagram ? { habilitada: false } : {}),
  });

  const name = contactName(conversation);

  return (
    <>
      <header className="crm-chat-head">
        <div className="crm-chat-who">
          <button
            className="lm-icon-btn crm-back"
            type="button"
            onClick={onBack}
            aria-label="Volver a la bandeja"
          >
            <ArrowLeft size={18} />
          </button>
          <span className="lm-avatar" data-size="lg" aria-hidden="true">
            {initials(name)}
          </span>
          <div style={{ minWidth: 0 }}>
            <p className="crm-chat-name">{name}</p>
            <div className="crm-chat-meta">
              {esInstagram ? (usuarioInstagram && <span className="lm-num">@{usuarioInstagram}</span>)
                : <span className="lm-num">{conversation.contact.phoneNumber}</span>}
              {(!esInstagram || usuarioInstagram) && <span className="crm-chat-sep" aria-hidden="true">·</span>}
              <span>{conversation.channel.label}</span>
            </div>
          </div>
        </div>

        <div className="crm-chat-actions">
          <span className="lm-chip" style={assignedChipStyle(Boolean(conversation.assignedAgent))}>
            <span className="lm-chip-dot" />
            {conversation.assignedAgent?.displayName ?? "Sin asignar"}
          </span>
          <button className="crm-pill" type="button" onClick={handleAssignmentToggle}>
            {conversation.assignedAgent ? <UserMinus size={14} /> : <UserPlus size={14} />}
            {conversation.assignedAgent ? "Desasignar" : "Asignarme"}
          </button>
          <button
            className="crm-pill"
            type="button"
            onClick={conversation.status === "closed" ? handleReopenConversation : handleCloseConversation}
          >
            {conversation.status === "closed" ? <Unlock size={14} /> : <Lock size={14} />}
            {conversation.status === "closed" ? "Reabrir" : "Cerrar"}
          </button>
        </div>
      </header>

      {/* De qué anuncio "Click to WhatsApp" vino este cliente (T3.2, 5/9/2026),
          mientras el dato siga fresco: pasadas 72 h deja de pintarse aunque
          `conversations.referral` se conserve. */}
      {isReferralFresh(conversation.referral) && (
        <div className="crm-referral-banner" role="note">
          <Megaphone size={14} />
          <span>
            Llegó desde el anuncio
            {conversation.referral?.headline ? ` "${conversation.referral.headline}"` : ""}
          </span>
        </div>
      )}

      {loadingMessages && (
        // Un chat vacío y un chat que todavía no llegó se ven igual, y no son
        // lo mismo: sin esto, abrir una conversación parpadea en "no hay nada
        // acá" antes de mostrar la conversación. La cabecera ya está pintada
        // —sale de la lista— y esta barra bajo ella dice que el resto viene.
        <div className="crm-progress" role="status" aria-busy="true" aria-label="Cargando la conversación">
          <span className="crm-progress-runner" />
        </div>
      )}

      {!esInstagram && <AiStatusBanner
        aiEnabled={conversation.aiEnabled}
        aiGloballyEnabled={aiGloballyEnabled}
        spendCapReached={spendCapReached}
        // T4, "Seba atiende el mostrador" (18/9/2026, D2/D3): con la
        // escalada sin apagar la IA, un chat asignado puede seguir con
        // aiEnabled true — el banner necesita saberlo para no sonar a
        // "respuesta automática indefinida" cuando en realidad ya hay un
        // asesor y Seba solo tapa el hueco hasta que escriba.
        waitingForHuman={Boolean(conversation.assignedAgent)}
        isIntervening={isIntervening}
        onIntervene={handleIntervene}
        onToggleAi={handleToggleAi}
      />}

      <div className="crm-messages" ref={listRef}>
        {loadingMessages && <p className="crm-loading-note">Cargando mensajes…</p>}
        {hasOlderMessages && onLoadOlderMessages && (
          <div className="crm-older-row">
            <button
              type="button"
              className="crm-older-btn"
              onClick={onLoadOlderMessages}
              disabled={loadingOlderMessages}
            >
              {loadingOlderMessages ? "Cargando…" : "Ver mensajes anteriores"}
            </button>
          </div>
        )}
        {renderItems.map((item) => {
          if (item.kind === "date-separator") {
            return (
              <div className="crm-day-sep" key={`day-${item.key}`} role="separator">
                <span>{item.label}</span>
              </div>
            );
          }
          if (item.kind === "media-group") {
            return (
              <MediaGroup
                key={item.messages[0].id}
                messages={item.messages}
                onReply={esInstagram ? undefined : setReplyingTo}
                highlightedMessageId={jumpedToId}
              />
            );
          }
          return (
            <MessageBubble
              key={item.message.id}
              message={item.message}
              repliedMessage={
                item.message.replyToMessageId ? (messagesById.get(item.message.replyToMessageId) ?? null) : null
              }
              onReply={esInstagram ? undefined : setReplyingTo}
              onTeach={esInstagram ? undefined : setTeachingMessage}
              onJumpToQuoted={jumpToMessage}
              isHighlighted={item.message.id === jumpedToId}
              pendingDelivery={!esInstagram && conversation.channel.status === "connected"}
              onOpenTemplatePicker={esInstagram ? undefined : handleOpenTemplatePicker}
              agent={currentAgent}
              contactPhone={conversation.contact.phoneNumber}
              onOpenConversationByPhone={onOpenConversationByPhone}
            />
          );
        })}
        {visibleOutbox.map((item) => (
          <OutboxBubble
            key={item.localId}
            item={item}
            currentAgent={currentAgent}
            quotedMessage={item.replyToMessageId ? (messagesById.get(item.replyToMessageId) ?? null) : null}
            onRetry={(localId) => onRetryOutbox?.(localId)}
            onDiscard={(localId) => onDiscardOutbox?.(localId)}
          />
        ))}
        <div ref={bottomRef} />
      </div>

      {!esInstagram && suggestion.draft && (
        <SebaSuggestion
          draft={suggestion.draft}
          agent={currentAgent}
          editing={suggestion.editing}
          // Cada texto va por la misma cola de envío que el cuadro de mensaje:
          // burbuja provisional, reintento y orden de siempre.
          onSend={(texts) => texts.forEach((text) => onSendText(text, null))}
          onEdit={(text) => {
            suggestion.beginEdit();
            onInsertText?.(text);
          }}
          onResolved={suggestion.hide}
        />
      )}

      <Composer
        conversation={conversation}
        messages={messages}
        templates={templates}
        quickReplies={quickReplies}
        catalogLinks={catalogLinks}
        currentAgent={currentAgent}
        replyingTo={esInstagram ? null : replyingTo}
        onCancelReply={() => setReplyingTo(null)}
        onSendText={(content, replyToMessageId) => {
          onSendText(content, replyToMessageId);
          // Si el asesor había pulsado «Editar», lo que acaba de enviar es la
          // sugerencia editada: se marca como tal.
          suggestion.notifyAdvisorSent();
        }}
        openTemplateModalSignal={templateModalSignal}
        insertTextSignal={insertTextSignal}
        adjuntarFotoInventarioSignal={esInstagram ? null : adjuntarFotoInventarioSignal}
        masUsadosHasta={masUsadosHasta}
      />

      {teachingMessage && (
        <TeachSebaModal
          isOpen
          message={teachingMessage}
          agent={currentAgent}
          conversationId={conversation.id}
          contactId={conversation.contact.id}
          onOpenChange={(open) => {
            if (!open) setTeachingMessage(null);
          }}
        />
      )}
    </>
  );
}

/** Verde cuando hay dueño del caso, gris cuando todavía no lo tiene. */
function assignedChipStyle(assigned: boolean) {
  return assigned
    ? { background: "rgba(34, 160, 107, .12)", color: "var(--lm-good)" }
    : { background: "var(--lm-sunken)", color: "var(--lm-muted)" };
}
