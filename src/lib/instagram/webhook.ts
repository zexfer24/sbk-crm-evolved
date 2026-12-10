import { createHmac, timingSafeEqual } from "node:crypto";
import type { Json } from "@/lib/supabase/database.types";
import { esIdInstagram } from "@/lib/instagram/meta";

interface MensajeInstagram {
  id: string;
  cuentaId: string;
  usuarioId: string;
  fecha: string;
  contenido: string | null;
  tipo: "text" | "unsupported";
  datos: Json;
  esSalida: boolean;
}

function objeto(valor: unknown): Record<string, unknown> | undefined {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor)
    ? valor as Record<string, unknown> : undefined;
}

export function firmaInstagramValida(
  cuerpo: Buffer,
  cabecera: string | null,
  secreto: string,
): boolean {
  if (!cabecera || !/^sha256=[a-f0-9]{64}$/i.test(cabecera)) return false;
  const firma = Buffer.from(cabecera.slice(7), "hex");
  const esperada = createHmac("sha256", secreto).update(cuerpo).digest();
  return timingSafeEqual(firma, esperada);
}

function etiquetaAdjunto(tipo: string): string {
  switch (tipo) {
    case "ig_post":
    case "share": return "Publicación compartida en Instagram";
    case "ig_reel":
    case "reel": return "Reel compartido en Instagram";
    case "story_mention": return "Mención en una historia de Instagram";
    case "image": return "Imagen de Instagram";
    case "audio": return "Audio de Instagram";
    case "video": return "Video de Instagram";
    default: return "Archivo adjunto de Instagram";
  }
}

function enlacePublicacion(adjunto: Record<string, unknown>): string | null {
  const valor = objeto(adjunto.payload)?.url;
  if (typeof valor !== "string") return null;
  try {
    const url = new URL(valor);
    if (url.origin !== "https://www.instagram.com" && url.origin !== "https://instagram.com") return null;
    if (!/^\/(p|reel|reels)\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) return null;
    return `https://www.instagram.com${url.pathname}`;
  } catch {
    return null;
  }
}

function contenidoEvento(mensaje: Record<string, unknown>) {
  const texto = typeof mensaje.text === "string" ? mensaje.text : null;
  const adjuntos = Array.isArray(mensaje.attachments) ? mensaje.attachments : [];
  const adjunto = adjuntos.map(objeto).find(entrada => typeof entrada?.type === "string");
  if (adjunto && typeof adjunto.type === "string") {
    const etiqueta = adjunto.type.slice(0, 40);
    const enlace = enlacePublicacion(adjunto);
    // Los CDN de Meta pueden entregar URLs privadas y efímeras. El piloto
    // representa el adjunto sin descargarlo ni exponer esos enlaces al CRM.
    return {
      contenido: [texto, etiquetaAdjunto(etiqueta), enlace].filter(Boolean).join("\n"),
      tipo: "text" as const,
      datos: { type: etiqueta },
    };
  }
  if (texto) return { contenido: texto, tipo: "text" as const, datos: null };
  if (mensaje.is_unsupported === true || adjuntos.length) {
    return { contenido: null, tipo: "unsupported" as const, datos: { type: "instagram_no_compatible" } };
  }
  return null;
}

function leerMensaje(evento: unknown, cuentaId: string): MensajeInstagram | null {
  const datos = objeto(evento);
  const mensaje = objeto(datos?.message);
  if (!mensaje || mensaje.is_deleted === true || mensaje.is_self_reply === true) return null;
  if (typeof mensaje.mid !== "string" || !mensaje.mid.trim()) return null;

  const emisor = objeto(datos?.sender)?.id;
  const receptor = objeto(datos?.recipient)?.id;
  const esSalida = emisor === cuentaId;
  const usuarioId = esSalida ? receptor : emisor;
  if (!esIdInstagram(usuarioId) || usuarioId === cuentaId || (!esSalida && receptor !== cuentaId)) return null;
  // No tratamos como entrante un eco cuyos participantes vienen mal informados.
  if (!esSalida && (mensaje.is_echo === true || mensaje.is_self === true)) return null;

  const marca = datos?.timestamp;
  if (typeof marca !== "number" || !Number.isSafeInteger(marca) || marca < 1 || marca > 8_640_000_000_000_000) {
    return null;
  }
  const contenido = contenidoEvento(mensaje);
  if (!contenido) return null;
  return {
    id: mensaje.mid,
    cuentaId,
    usuarioId,
    fecha: new Date(marca).toISOString(),
    esSalida,
    ...contenido,
  };
}

export function mensajesDeInstagram(payload: unknown, cuentaId: string): MensajeInstagram[] {
  const lote = objeto(payload);
  if (lote?.object !== "instagram" || !Array.isArray(lote.entry)) return [];

  const mensajes: MensajeInstagram[] = [];
  for (const entrada of lote.entry) {
    const cuenta = objeto(entrada);
    if (cuenta?.id !== cuentaId) continue;
    const cambios = Array.isArray(cuenta.changes) ? cuenta.changes : [];
    const eventos = Array.isArray(cuenta.messaging) ? cuenta.messaging : cambios.flatMap((cambio) => {
      const campo = objeto(cambio);
      return campo?.field === "messages" ? [campo.value] : [];
    });
    for (const evento of eventos) {
      const mensaje = leerMensaje(evento, cuentaId);
      if (mensaje) mensajes.push(mensaje);
    }
  }

  // Si un lote trae el eco y el primer DM juntos, la conversación debe
  // existir antes de registrar la respuesta que lo cierra.
  return mensajes.sort((a, b) => a.fecha.localeCompare(b.fecha) || Number(a.esSalida) - Number(b.esSalida));
}
