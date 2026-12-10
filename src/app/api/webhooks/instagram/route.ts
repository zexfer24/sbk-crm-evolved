import { NextResponse, after } from "next/server";
import { consultarPerfilInstagram, credencialesInstagram, esIdInstagram } from "@/lib/instagram/meta";
import { firmaInstagramValida, mensajesDeInstagram } from "@/lib/instagram/webhook";
import { errorText, log } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = process.env.INSTAGRAM_VERIFY_TOKEN;
  const reto = params.get("hub.challenge");
  if (token && reto && params.get("hub.mode") === "subscribe" && params.get("hub.verify_token") === token) {
    return new NextResponse(reto, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  return NextResponse.json({ error: "Verificación de Instagram fallida." }, { status: 403 });
}

async function completarPerfiles(
  base: ReturnType<typeof createAdminClient>,
  cuentaId: string,
  usuarios: Set<string>,
) {
  const credenciales = credencialesInstagram();
  if (!credenciales || credenciales.cuentaId !== cuentaId) return;

  try {
    const { data: canal, error } = await base
      .from("instagram_channels")
      .select("id")
      .eq("instagram_account_id", cuentaId)
      .eq("status", "connected")
      .maybeSingle();
    if (error) throw error;
    if (!canal) return;

    const { data: contactos, error: errorContactos } = await base
      .from("contacts")
      .select("id, instagram_scoped_id")
      .eq("instagram_channel_id", canal.id)
      .is("instagram_username", null)
      .in("instagram_scoped_id", [...usuarios]);
    if (errorContactos) throw error;
    for (const contacto of contactos ?? []) {
      if (!contacto.instagram_scoped_id) continue;
      const perfil = await consultarPerfilInstagram(credenciales, contacto.instagram_scoped_id);
      if (!perfil) continue;
      const { data: contactoActualizado, error: errorActualizacion } = await base
        .from("contacts")
        .update({ profile_name: perfil.nombre, instagram_username: perfil.usuario })
        .eq("id", contacto.id)
        .is("instagram_username", null)
        .select("id")
        .maybeSingle();
      if (errorActualizacion) throw errorActualizacion;
      if (!contactoActualizado) continue;

      // La bandeja observa conversaciones. Despertarla aquí permite mostrar
      // el usuario recién resuelto sin publicar la tabla de contactos.
      const { error: errorAviso } = await base.from("conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("instagram_channel_id", canal.id)
        .eq("contact_id", contactoActualizado.id);
      if (errorAviso) throw errorAviso;
    }
  } catch (error) {
    // Un perfil es enriquecimiento. El mensaje y su traspaso ya están guardados.
    log.warn("instagram.perfil_no_completado", { detail: errorText(error) });
  }
}

export async function POST(request: Request) {
  const secreto = process.env.INSTAGRAM_APP_SECRET;
  const cuentaId = process.env.INSTAGRAM_ACCOUNT_ID?.trim();
  if (!secreto || !esIdInstagram(cuentaId)) {
    return NextResponse.json({ error: "Webhook de Instagram sin configurar." }, { status: 503 });
  }

  const crudo = Buffer.from(await request.arrayBuffer());
  if (!firmaInstagramValida(crudo, request.headers.get("x-hub-signature-256"), secreto)) {
    return NextResponse.json({ error: "Firma de Instagram inválida." }, { status: 403 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(crudo.toString("utf8"));
  } catch {
    return NextResponse.json({ error: "Notificación de Instagram inválida." }, { status: 400 });
  }

  const mensajes = mensajesDeInstagram(payload, cuentaId);
  if (!mensajes.length) return NextResponse.json({ ok: true });

  const base = createAdminClient();
  const perfilesPendientes = new Set<string>();
  let persistenciaFallida = false;
  for (const mensaje of mensajes) {
    try {
      const { data: id, error } = await base.rpc("instagram_registrar_mensaje", {
        p_instagram_account_id: mensaje.cuentaId,
        p_instagram_scoped_id: mensaje.usuarioId,
        p_instagram_message_id: mensaje.id,
        p_created_at: mensaje.fecha,
        p_content: mensaje.contenido,
        p_message_type: mensaje.tipo,
        p_payload: mensaje.datos,
        p_es_salida: mensaje.esSalida,
      });
      if (error) throw error;
      if (id && !mensaje.esSalida) perfilesPendientes.add(mensaje.usuarioId);
    } catch (error) {
      persistenciaFallida = true;
      log.error("instagram.webhook_mensaje_no_guardado", { detail: errorText(error) });
    }
  }
  if (perfilesPendientes.size) after(() => completarPerfiles(base, cuentaId, perfilesPendientes));

  // El identificador de Meta hace idempotente el lote si hay una reentrega.
  if (persistenciaFallida) {
    return NextResponse.json({ ok: false, retry: true }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
