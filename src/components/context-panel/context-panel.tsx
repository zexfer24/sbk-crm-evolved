"use client";

import { useMemo, useState } from "react";
import { Camera, Check, Handshake, IdCard, MapPin, Pencil, Phone, Radio, Settings2, Trash2, X } from "lucide-react";
import { Button, TextArea, toast } from "@heroui/react";
import type { Agent, Conversation, ConversationCartItem, Message, Note, Product, Tag } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import { addNote, deleteNote, removeTagFromContact, updateNote } from "@/lib/mutations";
import { isComposerWindowOpen } from "@/lib/whatsapp-window";
import { fotoPrincipal, puedeEditarFotos } from "@/lib/product-photos";
import { formatFullDateTime } from "@/lib/format";
import { CloseSaleModal } from "@/components/context-panel/close-sale-modal";
import { ManageTagsModal } from "@/components/context-panel/manage-tags-modal";
import { InventoryLookup } from "@/components/context-panel/inventory-lookup";
import { ConversationCartBlock } from "@/components/context-panel/conversation-cart-block";
import { useCartActions } from "@/components/context-panel/use-cart-actions";
import type { BcvRateSummary } from "@/components/inbox/bcv-rate-chip";
import { useBorradoresSaint } from "@/components/saint/use-borradores-saint";
import { varianteCerrarVenta } from "@/lib/panel-venta";

interface ContextPanelProps {
  conversation: Conversation;
  messages: Message[];
  notes: Note[];
  allTags: Tag[];
  currentAgent: Agent;
  /**
   * Tasa del BCV del día, para la búsqueda de inventario del panel (T6, plan
   * "El mostrador busca sin salir del chat", 27/9/2026, D5). `null` si no se
   * pudo obtener ninguna: `InventoryLookup` lo entiende y muestra solo la
   * moneda real del producto, sin inventar un dólar.
   */
  bcvRate: BcvRateSummary | null;
  /**
   * Carrito persistente de la conversación abierta (T8, plan "Seba encuentra,
   * no insiste, y el mostrador no deja a nadie esperando", 28/9/2026): lo
   * lee y mantiene vivo `crm-shell.tsx` (canal Realtime `cart-<id>`) y acá se
   * pinta como «Lo que lleva el cliente» y se le pasa al modal de cierre.
   */
  cart: ConversationCartItem[];
  /** Pide a `crm-shell.tsx` releer el carrito (tras una escritura propia). */
  onCartChanged: () => void;
  /**
   * Avisa a `crm-shell.tsx` que ESTE agente acaba de aplicar o quitar una
   * etiqueta del contacto abierto -- hallazgo 1 (`code-review high` sobre
   * d38a7e1..HEAD, 27/9/2026). El × de "Etiquetas" (`handleRemoveTag`, acá
   * mismo) y todo lo que haga `ManageTagsModal` ("En este chat") lo disparan:
   * el canal `contact-tags-<id>` no entrega DELETE filtrados por
   * `contact_id` (Realtime no manda el registro completo salvo `REPLICA
   * IDENTITY FULL`), así que las acciones propias no pueden depender de ese
   * canal para reflejarse. Opcional para no obligar a los tests que no lo
   * ejercitan.
   */
  onContactTagsChanged?: () => void;
  /**
   * «Enviar al chat» del carrito (T4, plan "Ronda del cliente", 30/9/2026):
   * entrega el resumen a `crm-shell.tsx`, que lo baja al composer (hermano de
   * este panel) para dejarlo en el cuadro de mensaje sin enviarlo.
   */
  onSendToComposer?: (text: string) => void;
  onAdjuntarFotoInventario?: (foto: { url: string; nombre: string }) => void;
}

export function ContextPanel({
  conversation,
  messages,
  notes,
  allTags,
  currentAgent,
  bcvRate,
  cart,
  onCartChanged,
  onContactTagsChanged,
  onSendToComposer,
  onAdjuntarFotoInventario,
}: ContextPanelProps) {
  const [noteDraft, setNoteDraft] = useState("");
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [isCloseSaleOpen, setIsCloseSaleOpen] = useState(false);
  const [isManageTagsOpen, setIsManageTagsOpen] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);

  const cartActions = useCartActions({
    conversationId: conversation.id,
    bcvRate: bcvRate?.rate ?? 0,
    onCartChanged,
  });

  // 28/10/2026 (plan "Facturar en SAINT sale del fondo del panel", T3): el
  // último envío a SAINT se sigue desde acá, UNA sola vez (una suscripción
  // Realtime): lo necesitan el bloque del carrito, que lo pinta, y «Cerrar
  // venta», que cede el énfasis a «Facturar en SAINT» hasta que SAINT crea la
  // factura.
  const { porOrigen: envios, ahora, recargar: recargarEnvios } = useBorradoresSaint("carrito", [conversation.id]);
  const ultimoEnvio = envios.get(conversation.id) ?? null;

  // El buscador usa la misma ventana que el cuadro de mensaje para ofrecer
  // únicamente fotos que se puedan enviar en la conversación abierta.
  const ventanaAbierta = useMemo(
    () => isComposerWindowOpen(conversation.lastCustomerMessageAt, messages),
    [conversation.lastCustomerMessageAt, messages]
  );

  function adjuntarFotoDelRepuesto(product: Product) {
    const foto = fotoPrincipal(product);
    if (foto && ventanaAbierta) {
      onAdjuntarFotoInventario?.({ url: foto.url, nombre: product.name });
    }
  }

  const contact = conversation.contact;
  const esInstagram = conversation.canal === "instagram";
  const isDealWon = conversation.dealStatus === "won";
  const cedula = contact.cedulaType && contact.cedulaNumber ? `${contact.cedulaType}-${contact.cedulaNumber}` : null;
  const location = [contact.city, contact.state].filter(Boolean).join(", ");

  async function handleRemoveTag(tagId: string) {
    try {
      const supabase = createClient();
      await removeTagFromContact(supabase, contact.id, tagId);
      onContactTagsChanged?.();
    } catch {
      toast.danger("No se pudo quitar la etiqueta.");
    }
  }

  async function handleSaveNote() {
    const content = noteDraft.trim();
    if (!content) return;
    setIsSavingNote(true);
    try {
      const supabase = createClient();
      await addNote(supabase, contact.id, currentAgent, content);
      setNoteDraft("");
    } catch {
      toast.danger("No se pudo guardar la nota.");
    } finally {
      setIsSavingNote(false);
    }
  }

  function startEditNote(note: Note) {
    setEditingNoteId(note.id);
    setEditingNoteDraft(note.content);
  }

  async function handleSaveEditNote() {
    const content = editingNoteDraft.trim();
    if (!content || !editingNoteId) return;
    setIsSavingEdit(true);
    try {
      const supabase = createClient();
      await updateNote(supabase, editingNoteId, content);
      setEditingNoteId(null);
    } catch {
      toast.danger("No se pudo editar la nota.");
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleDeleteNote(noteId: string) {
    setDeletingNoteId(noteId);
    try {
      const supabase = createClient();
      await deleteNote(supabase, noteId);
    } catch {
      toast.danger("No se pudo borrar la nota.");
    } finally {
      setDeletingNoteId(null);
    }
  }

  return (
    <>
      <div className="crm-context-head">
        <Button
          variant={varianteCerrarVenta({
            ventaCerrada: isDealWon,
            hayRenglones: cart.length > 0,
            estadoEnvio: ultimoEnvio?.estado ?? null,
          })}
          fullWidth
          isDisabled={isDealWon || !contact.phoneNumber}
          onPress={() => setIsCloseSaleOpen(true)}
        >
          <Handshake size={16} />
          {isDealWon ? "Venta cerrada" : "Cerrar venta"}
        </Button>
        {esInstagram && !contact.phoneNumber && !isDealWon && (
          <p className="crm-context-fact">El cierre de venta requiere un teléfono.</p>
        )}
      </div>

      <CloseSaleModal
        isOpen={isCloseSaleOpen}
        onOpenChange={setIsCloseSaleOpen}
        conversationId={conversation.id}
        contact={contact}
        agent={currentAgent}
        messages={messages}
        cart={cart}
        onCartChanged={onCartChanged}
      />

      <ManageTagsModal
        isOpen={isManageTagsOpen}
        onOpenChange={setIsManageTagsOpen}
        tags={allTags}
        contactId={contact.id}
        contactTags={contact.tags}
        onContactTagsChanged={onContactTagsChanged}
      />

      <div className="crm-context-body">
        <section className="crm-context-section">
          <p className="crm-context-name">
            {contact.displayName ?? contact.profileName ??
              (contact.instagramUsername ? `@${contact.instagramUsername}` : "Contacto")}
          </p>
          {esInstagram && contact.instagramUsername && (
            <p className="crm-context-fact">
              <Camera size={13} aria-hidden="true" />
              <span className="lm-num">@{contact.instagramUsername}</span>
            </p>
          )}
          <p className="crm-context-fact">
            <Phone size={13} />
            <span className="lm-num">{contact.phoneNumber || "Sin teléfono"}</span>
          </p>
          <p className="crm-context-fact">
            <Radio size={13} />
            <span>{conversation.channel.label}</span>
          </p>
          {/* 26/10/2026: la fila existe siempre; tras cerrar una venta el
              contacto se relee con la cédula por realtime y cambia sola. */}
          <p className="crm-context-fact">
            <IdCard size={13} />
            {cedula ? (
              <span className="lm-num">{cedula}</span>
            ) : (
              <span style={{ color: "var(--lm-muted)" }}>Sin cédula</span>
            )}
          </p>
          {(location || contact.address) && (
            <p className="crm-context-fact">
              <MapPin size={13} />
              <span>{[contact.address, location].filter(Boolean).join(" — ")}</span>
            </p>
          )}
        </section>

        <section className="crm-context-section">
          <div className="flex items-center justify-between">
            <p className="lm-eyebrow">Etiquetas</p>
            <button
              type="button"
              className="crm-manage-tags-btn"
              onClick={() => setIsManageTagsOpen(true)}
              aria-label="Gestionar etiquetas"
            >
              <Settings2 size={13} />
              Gestionar
            </button>
          </div>
          <div className="crm-tags">
            {contact.tags.map((tag) => (
              <span className="crm-tag" key={tag.id} data-color={tag.color}>
                {tag.label}
                <button
                  className="crm-tag-x"
                  type="button"
                  aria-label={`Quitar etiqueta ${tag.label}`}
                  onClick={() => handleRemoveTag(tag.id)}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            {contact.tags.length === 0 && (
              <span style={{ color: "var(--lm-muted)", fontSize: 12 }}>Sin etiquetas todavía</span>
            )}
          </div>
        </section>

        <InventoryLookup
          bcvRate={bcvRate}
          onAdd={(product, priceKind) => void cartActions.addProduct(product, priceKind)}
          addDisabled={cartActions.busy}
          // 21/10/2026: la caja no ve el chat, pero por si el panel llegara a
          // montarse con ella, el peso no se ofrece (la base decide igual).
          puedeEditarPeso={currentAgent.role !== "caja"}
          // 26/10/2026: el buscador ocupaba media columna aunque no se usara;
          // ahora se pliega y recuerda por visor si quedó abierto.
          desplegable
          onAdjuntarFoto={!esInstagram && onAdjuntarFotoInventario ? adjuntarFotoDelRepuesto : undefined}
          // 6/11/2026: gestionar las fotos desde el buscador; la RLS de
          // product_photos solo deja a supervisor y admin, el botón se alinea.
          puedeEditarFotos={puedeEditarFotos(currentAgent.role)}
          adjuntarFotoDeshabilitado={ventanaAbierta ? undefined : "La ventana de 24 h está cerrada"}
        />

        <ConversationCartBlock
          cart={cart}
          bcvRate={bcvRate?.rate ?? 0}
          actions={cartActions}
          onSendToComposer={onSendToComposer}
          agentId={currentAgent.id}
          conversationId={conversation.id}
          contactId={contact.id}
          contactDisplayName={contact.displayName ?? contact.profileName}
          contactPhone={contact.phoneNumber}
          contactCedulaType={contact.cedulaType}
          contactCedulaNumber={contact.cedulaNumber}
          onCartChanged={onCartChanged}
          ultimoEnvio={ultimoEnvio}
          ahora={ahora}
          onEnviosRecargar={recargarEnvios}
          isDealWon={isDealWon}
        />

        <section className="crm-context-section">
          <p className="lm-eyebrow">Notas internas</p>
          <TextArea
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="Anota algo sobre este contacto…"
            rows={3}
            fullWidth
            className="crm-textarea"
          />
          <Button
            size="sm"
            variant="secondary"
            isDisabled={!noteDraft.trim() || isSavingNote}
            onPress={handleSaveNote}
            className="self-end"
          >
            Guardar nota
          </Button>

          <div className="flex flex-col gap-2">
            {notes.map((note) => {
              const isEditing = editingNoteId === note.id;
              const canManage = note.agent?.id === currentAgent.id || currentAgent.role !== "agent";
              return (
                <div className="crm-note" key={note.id}>
                  <div className="crm-note-head">
                    <p className="crm-note-author">{note.agent?.displayName ?? "Agente"}</p>
                    {canManage && !isEditing && (
                      <div className="crm-note-actions">
                        <button
                          type="button"
                          className="crm-note-action-btn"
                          onClick={() => startEditNote(note)}
                          aria-label="Editar nota"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="crm-note-action-btn"
                          onClick={() => handleDeleteNote(note.id)}
                          disabled={deletingNoteId === note.id}
                          aria-label="Borrar nota"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="flex flex-col gap-1.5">
                      <TextArea
                        value={editingNoteDraft}
                        onChange={(e) => setEditingNoteDraft(e.target.value)}
                        rows={3}
                        fullWidth
                        className="crm-textarea"
                      />
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onPress={() => setEditingNoteId(null)}>
                          Cancelar
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          isDisabled={!editingNoteDraft.trim() || isSavingEdit}
                          onPress={handleSaveEditNote}
                        >
                          <Check size={13} />
                          Guardar
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="crm-note-body">{note.content}</p>
                  )}

                  <p className="crm-note-meta">{formatFullDateTime(note.createdAt)}</p>
                </div>
              );
            })}
            {notes.length === 0 && (
              <p className="crm-note-empty">Sin notas todavía.</p>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
