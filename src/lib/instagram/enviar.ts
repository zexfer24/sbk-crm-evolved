import "server-only";
import { NextResponse } from "next/server";
import { credencialesInstagram, enviarTextoInstagram, ErrorEnvioInstagram, esIdInstagram } from "@/lib/instagram/meta";
import { errorText, log } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { esFalloTransitorioDeBase } from "@/lib/supabase/errores-base";
import { isWithin24hWindow } from "@/lib/whatsapp-window";

interface RespuestaInstagram {
  conversacionId: string;
  agenteId: string;
  cuentaId: string | null;
  usuarioId: string | null;
  estadoCanal: string | null;
  ultimoMensajeCliente: string | null;
  cerrada: boolean;
  tipo: string;
  contenido: unknown;
  cita: string | null;
}

function falloEnvio(error: string, status: number, reintentable: boolean) {
  return NextResponse.json({ error, reintentable }, { status });
}

export async function responderInstagram(respuesta: RespuestaInstagram) {
  const texto = typeof respuesta.contenido === "string" ? respuesta.contenido.trim() : "";
  if (respuesta.tipo !== "text" || !texto || respuesta.cita) {
    return falloEnvio("Por ahora, Instagram admite respuestas de texto sin cita desde el CRM.", 422, false);
  }

  const credenciales = credencialesInstagram();
  if (!credenciales || respuesta.cuentaId !== credenciales.cuentaId || respuesta.estadoCanal !== "connected") {
    return falloEnvio("Instagram está desconectado o falta configurar su cuenta en el servidor.", 503, true);
  }
  if (!esIdInstagram(respuesta.usuarioId)) {
    return falloEnvio("La conversación no tiene un destinatario válido de Instagram.", 422, false);
  }
  if (respuesta.cerrada) {
    return falloEnvio("Reabre la conversación de Instagram antes de enviar una respuesta.", 422, false);
  }
  const inicio = new Date();
  if (!isWithin24hWindow(respuesta.ultimoMensajeCliente, inicio)) {
    return falloEnvio("La ventana de Instagram venció. Espera a que el cliente vuelva a escribir.", 422, false);
  }

  // Crear el cliente antes del POST evita enviar si falta la configuración
  // para registrar la confirmación por la misma vía que el eco de Meta.
  const base = createAdminClient();
  let idInstagram: string;
  try {
    idInstagram = await enviarTextoInstagram(credenciales, respuesta.usuarioId, texto);
  } catch (error) {
    const fallo = error instanceof ErrorEnvioInstagram ? error : null;
    log.warn("instagram.envio_no_confirmado", {
      conversationId: respuesta.conversacionId,
      detail: errorText(error),
      metaStatus: fallo?.estado,
      metaCode: fallo?.codigo,
    });
    if (fallo?.rechazoConfirmado) {
      const cupo = fallo.estado === 429 || [4, 17, 32, 613].includes(fallo.codigo ?? 0);
      if (cupo) return falloEnvio("Instagram limitó temporalmente los envíos. Intenta más tarde.", 429, true);
      return falloEnvio("Instagram rechazó el mensaje. Revisa la cuenta y la conversación en Instagram.", 422, false);
    }
    return falloEnvio("Instagram no confirmó el envío. Verifica el hilo antes de volver a escribir.", 502, false);
  }

  try {
    const parametros = {
      p_instagram_account_id: credenciales.cuentaId,
      p_instagram_scoped_id: respuesta.usuarioId,
      p_instagram_message_id: idInstagram,
      p_created_at: inicio.toISOString(),
      p_content: texto,
      p_message_type: "text",
      p_payload: null,
      p_es_salida: true,
      p_agente_id: respuesta.agenteId,
      p_conversation_id: respuesta.conversacionId,
    };
    let resultado = await base.rpc("instagram_registrar_mensaje", parametros);
    // Repetir esta persistencia es seguro. El POST a Instagram se hizo una
    // sola vez y el RPC reconcilia con el eco incluso si este llegó primero.
    if (esFalloTransitorioDeBase(resultado.error)) {
      resultado = await base.rpc("instagram_registrar_mensaje", parametros);
    }
    if (resultado.error) throw resultado.error;
    if (!resultado.data) throw new Error("La conversación no pudo reconciliar el envío de Instagram.");
    return NextResponse.json({ ok: true, id: resultado.data });
  } catch (error) {
    log.error("instagram.envio_confirmado_no_guardado", {
      conversationId: respuesta.conversacionId,
      detail: errorText(error),
    });
    return falloEnvio("Instagram aceptó el envío, pero el CRM aún no pudo registrarlo. Verifica el hilo.", 502, false);
  }
}
