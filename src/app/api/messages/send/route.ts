import { NextResponse, after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchCurrentAgent } from "@/lib/data";
import { responderInstagram } from "@/lib/instagram/enviar";
import { log, errorText } from "@/lib/log";
import type { MessageType } from "@/lib/types";
import { signedUrlForSending } from "@/lib/media-link";
import { isDeliverablePhoneNumber } from "@/lib/whatsapp/phone";
import { checkStickerBeforeSend } from "@/lib/whatsapp/sticker-guard";
import {
  MetaApiError,
  metaErrorCode,
  sendWhatsappMedia,
  sendWhatsappTemplate,
  sendWhatsappText,
} from "@/lib/whatsapp/meta-client";
import { whatsappCredentialProblem, whatsappCredentials } from "@/lib/whatsapp/provider";
import { buildTemplateBodyComponents, substituteTemplateVariables } from "@/lib/whatsapp/template-variables";

interface SendMessageBody {
  conversationId: string;
  kind: "text" | "template" | "media";
  content?: string;
  isInternalNote?: boolean;
  templateName?: string;
  templateLanguage?: string;
  /**
   * Valores de las variables posicionales de la plantilla ({{1}}, {{2}}...),
   * en el mismo orden en que aparecen en `body_preview` (T3.3, 5/9/2026).
   * `content` sigue llegando con el cuerpo SIN sustituir — acá se sustituye
   * antes de guardarlo, y se arman los `components` para la Graph API.
   */
  variables?: string[];
  replyToMessageId?: string | null;
  mediaUrl?: string;
  mediaType?: MessageType;
}

/** Lo único que el envío necesita de la conversación: a quién y por qué canal. */
interface SendConversation {
  id: string;
  status: string;
  last_customer_message_at: string | null;
  instagram_channel_id: string | null;
  contact: { phone_number: string | null; instagram_scoped_id: string | null } | null;
  channel: { phone_number_id: string | null; status: string } | null;
  instagram: { instagram_account_id: string; status: string } | null;
}

/**
 * Un fallo de Meta que puede pasar solo: un 5xx suyo o la red que no llegó
 * (ETIMEDOUT contra Meta se ve seguido desde este servidor). Un 4xx es un
 * rechazo con motivo —plantilla inválida, ventana de 24 h vencida— y
 * reintentarlo daría lo mismo.
 */
function isTransientMetaFailure(err: unknown): boolean {
  return !(err instanceof MetaApiError) || err.status >= 500;
}

/** Un solo reintento: más intentos sobre un timeout arriesgan duplicar el mensaje al cliente. */
const RETRY_DELAY_MS = 2000;

async function sendWithRetry(send: () => Promise<{ whatsappMessageId: string }>) {
  try {
    return await send();
  } catch (err) {
    if (!isTransientMetaFailure(err)) throw err;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return await send();
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as SendMessageBody | null;
  if (!body || !["text", "template", "media"].includes(body.kind)) {
    return NextResponse.json({ error: "Solicitud inválida." }, { status: 400 });
  }
  const { conversationId, kind, content, isInternalNote, templateName, templateLanguage, mediaUrl } =
    body;
  const mediaType = body.mediaType as "image" | "video" | "audio" | "document" | "sticker" | undefined;
  const replyToMessageId = body.replyToMessageId ?? null;
  // Solo tienen sentido cuando `kind === "template"`; en el resto de los
  // envíos viajan vacías y no hacen nada.
  const templateVariables = kind === "template" ? (body.variables ?? []) : [];
  // El `content` que llega es el cuerpo CRUDO de la plantilla (con sus
  // `{{n}}` si los tiene): se sustituye una sola vez acá antes de guardarlo,
  // para que la burbuja del chat muestre el mensaje real que le llegó al
  // cliente y no el molde con los huecos a la vista.
  const templateContent =
    kind === "template" && content ? substituteTemplateVariables(content, templateVariables) : content;

  if (
    !conversationId ||
    (kind === "text" && !content) ||
    (kind === "media" && !mediaUrl) ||
    (kind === "template" && !templateName)
  ) {
    return NextResponse.json({ error: "Solicitud inválida." }, { status: 400 });
  }

  const supabase = await createClient();
  const agent = await fetchCurrentAgent(supabase);
  if (!agent) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }
  // Solo lo que hace falta para enviar: el asesor está esperando esta
  // respuesta con el mensaje ya escrito, no es momento de armar la ficha
  // completa con sus siete relaciones.
  const { data: conversationRow, error: conversationError } = await supabase
    .from("conversations")
    .select(`
      id, status, last_customer_message_at, instagram_channel_id,
      contact:contacts(phone_number, instagram_scoped_id),
      channel:whatsapp_channels(phone_number_id, status),
      instagram:instagram_channels(instagram_account_id, status)
    `)
    .eq("id", conversationId)
    .maybeSingle();
  const conversation = conversationRow as unknown as SendConversation | null;
  if (conversationError || !conversation) {
    return NextResponse.json({ error: "Conversación no encontrada." }, { status: 404 });
  }

  // La nota interna se registra en el CRM antes de elegir cómo enviar por el canal.
  if (isInternalNote) {
    const { data: note, error } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        direction: "outbound",
        sender_type: "agent",
        sender_agent_id: agent.id,
        message_type: "text",
        content: content ?? "",
        is_internal_note: true,
        reply_to_message_id: replyToMessageId,
      })
      .select("id")
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, id: note.id });
  }

  if (conversation.instagram_channel_id) {
    return responderInstagram({
      conversacionId: conversation.id,
      agenteId: agent.id,
      cuentaId: conversation.instagram?.instagram_account_id ?? null,
      usuarioId: conversation.contact?.instagram_scoped_id ?? null,
      estadoCanal: conversation.instagram?.status ?? null,
      ultimoMensajeCliente: conversation.last_customer_message_at,
      cerrada: conversation.status === "closed",
      tipo: kind,
      contenido: content,
      cita: replyToMessageId,
    });
  }

  if (!conversation.channel || !conversation.contact) {
    return NextResponse.json({ error: "No se encontró el canal de la conversación." }, { status: 404 });
  }
  const canalWhatsapp = conversation.channel;
  const telefono = conversation.contact.phone_number ?? "";
  const isRealChannel = canalWhatsapp.status === "connected" && canalWhatsapp.phone_number_id;

  // Falta de configuración: mejor un error inmediato que un mensaje que se
  // guarda y muere en silencio en segundo plano.
  // 8/10/2026: la credencial depende del proveedor (Meta o 360dialog).
  const credentials = whatsappCredentials();
  if (isRealChannel && !credentials) {
    return NextResponse.json(
      { error: `El canal está marcado como conectado pero falta ${whatsappCredentialProblem()} en el servidor.` },
      { status: 500 }
    );
  }

  // Un chat cuyo contacto no tiene un teléfono de verdad no tiene a dónde
  // enviar, y eso no lo arregla reintentar. Se corta ANTES de insertar la
  // fila: dejar el mensaje guardado y que falle en segundo plano es lo que
  // produce el triángulo rojo que el asesor reintenta cinco veces.
  //
  // Se le dice qué hacer, no sólo que no se puede. El único arreglo posible
  // está fuera del CRM: pedirle el número al cliente por otra vía.
  if (isRealChannel && !isDeliverablePhoneNumber(telefono)) {
    log.warn("send.contacto_sin_telefono", {
      conversationId,
      // Es la razón exacta por la que no se puede enviar y no es un teléfono
      // —de serlo, no estaríamos acá— así que va entera al registro.
      guardado: telefono,
    });
    return NextResponse.json(
      {
        error:
          `Este chat no tiene un número de WhatsApp válido (quedó guardado como "${telefono}"), ` +
          "así que no hay a dónde entregar el mensaje. Pídele el número al cliente por otra vía y corrígelo en su ficha.",
      },
      { status: 422 }
    );
  }

  // Un sticker que no entra en el límite de Meta (peso y animación medidos
  // de verdad, no la columna `animated` de la biblioteca — ver
  // sticker-guard.ts) se corta ACÁ, antes de insertar la fila, con el mismo
  // criterio que la guarda del teléfono: Meta igual acepta el POST con un
  // 200 y wamid, y el rechazo (131053) llega recién 3 s después por el
  // webhook de status — un `failed` silencioso que el asesor solo entiende
  // mirando la burbuja. Solo aplica en canal real: en demo no hay a quien
  // Meta rechazarle nada, y forzar la lectura del bucket en cada envío
  // simulado no evita ningún 131053 real.
  if (isRealChannel && kind === "media" && mediaType === "sticker") {
    const guard = await checkStickerBeforeSend(mediaUrl!);
    if (!guard.ok) {
      log.warn("send.sticker_fuera_de_limite", { conversationId, mediaUrl: mediaUrl! });
      return NextResponse.json({ error: guard.reason }, { status: 422 });
    }
  }

  // El mensaje se guarda ANTES de hablar con Meta y el asesor recibe su
  // respuesta ya: con la latencia hacia Meta desde este servidor (4 s de
  // media, 14 de pico, ETIMEDOUT incluidos), esperar la Graph API tenía al
  // equipo mirando un relojito por cada mensaje. El estado nace null —el
  // mismo "en camino" del check de WhatsApp— y el envío real corre después
  // de responder: al confirmar Meta pasa a 'sent' y el check aparece por
  // realtime; si Meta lo rechaza pasa a 'failed' y la burbuja lo cuenta.
  // Un sticker no lleva pie de foto: Meta rechaza el envío si el payload
  // trae `caption` (ver meta-client.ts), así que el CRM tampoco lo guarda —
  // aunque el composer mandara algo en `content` por error, se descarta acá.
  const messageContent =
    kind === "template" ? templateContent : mediaType === "sticker" ? null : content;

  const { data: inserted, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      direction: "outbound",
      sender_type: "agent",
      sender_agent_id: agent.id,
      message_type: kind === "template" ? "template" : kind === "media" ? mediaType : "text",
      content: messageContent ?? null,
      template_name: kind === "template" ? templateName : null,
      media_url: kind === "media" ? mediaUrl : null,
      whatsapp_message_id: null,
      whatsapp_status: null,
      reply_to_message_id: replyToMessageId,
    })
    .select("id")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  if (isRealChannel) {
    const messageId = inserted.id as string;
    const phoneNumberId = isRealChannel;
    const toPhoneNumber = telefono;

    after(async () => {
      try {
        // Si estamos citando un mensaje que sí llegó/salió por WhatsApp de
        // verdad, resolvemos su wamid para mandar la cita como reply nativo.
        let replyToWamid: string | null = null;
        if (replyToMessageId) {
          const { data: repliedMessage } = await supabase
            .from("messages")
            .select("whatsapp_message_id")
            .eq("id", replyToMessageId)
            .maybeSingle();
          replyToWamid = repliedMessage?.whatsapp_message_id ?? null;
        }

        let result;
        if (kind === "template") {
          result = await sendWithRetry(() =>
            sendWhatsappTemplate(
              phoneNumberId,
              credentials!,
              toPhoneNumber,
              templateName!,
              templateLanguage ?? "es",
              buildTemplateBodyComponents(templateVariables)
            )
          );
        } else if (kind === "media") {
          // El bucket es privado: Meta necesita un enlace firmado, no la ruta
          // del CRM, que le pediría una sesión que no tiene.
          const link = await signedUrlForSending(mediaUrl!, { messageId, conversationId });
          if (!link) throw new Error("No se pudo preparar el archivo para enviarlo por WhatsApp.");

          result = await sendWithRetry(() =>
            sendWhatsappMedia(
              phoneNumberId,
              credentials!,
              toPhoneNumber,
              mediaType as "image" | "video" | "audio" | "document" | "sticker",
              link,
              content,
              replyToWamid
            )
          );
        } else {
          result = await sendWithRetry(() =>
            sendWhatsappText(phoneNumberId, credentials!, toPhoneNumber, content!, replyToWamid)
          );
        }

        const { error: updateError } = await supabase
          .from("messages")
          .update({ whatsapp_message_id: result.whatsappMessageId, whatsapp_status: "sent" })
          .eq("id", messageId);
        if (updateError) {
          // El mensaje SÍ salió pero el CRM no pudo anotarlo: se queda sin
          // check y sin wamid, así que los avisos de entrega del webhook no
          // van a encontrarlo. Queda registrado para poder explicarlo.
          log.error("send.confirm_update_failed", { messageId, detail: updateError.message });
        }
      } catch (err) {
        // El motivo se guarda con el estado, no sólo en el registro: quien
        // tiene que decidir si reintentar es el asesor que está mirando la
        // burbuja, y hasta ahora lo único que veía era un triángulo rojo.
        await supabase
          .from("messages")
          .update({
            whatsapp_status: "failed",
            whatsapp_error_code: metaErrorCode(err),
            whatsapp_error_detail: errorText(err),
          })
          .eq("id", messageId);
        log.error("send.meta_failed", {
          messageId,
          conversationId,
          kind,
          detail: errorText(err),
          metaStatus: err instanceof MetaApiError ? err.status : null,
          metaCode: metaErrorCode(err),
        });
      }
    });
  }

  // Se devuelve el id de la fila insertada: la cola de envío del navegador lo
  // usa para saber cuándo el mensaje real ya llegó al hilo y retirar el suyo.
  return NextResponse.json({ ok: true, id: inserted.id });
}
