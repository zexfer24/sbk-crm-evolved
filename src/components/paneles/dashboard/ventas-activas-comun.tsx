"use client";

import Link from "next/link";
import type { EquipoActiva, MontoCantidad, PanelVentasActivas } from "@/lib/paneles/parse";
import { formatoUsd } from "@/components/paneles/panel-marco";
import { estadoVentanaEnVivo, textoVentana } from "@/components/paneles/dashboard/calculos";

/**
 * Lo que comparten la tarjeta «Ventas activas», su hoja y la tabla de
 * Analíticas (22/11/2026, plan "Ventas activas"): cómo se dice el equipo de una
 * venta, el chip de su ventana de WhatsApp y el enlace al chat.
 */

type ItemActiva = PanelVentasActivas["items"][number];

/** El equipo (rol de quien armó la venta) con palabras de negocio; «—» si el ítem no lo trae. */
export const ETIQUETA_EQUIPO_ITEM: Record<EquipoActiva, string> = {
  online: "Online",
  tienda: "Tienda (caja)",
  sin_dato: "Sin dato",
};

export function textoEquipoItem(item: ItemActiva): string {
  return item.equipo ? ETIQUETA_EQUIPO_ITEM[item.equipo] : "—";
}

/** `N · $X` de una celda de la matriz; un cero es «0» (no «0 · —»), y un monto sin calcular es «—». */
export function textoCelda(c: MontoCantidad): string {
  return c.cantidad === 0 ? "0" : `${c.cantidad} · ${formatoUsd(c.monto)}`;
}

/**
 * La ventana de WhatsApp de una venta: el chip dice cuánto le queda («quedan 3
 * h»), «Cerrada» (solo plantilla) o «Sin chat», y mientras todavía se le puede
 * escribir al cliente (abierta o por cerrar) trae el enlace al chat. Por cerrar
 * va en alerta: es lo que hay que atender primero.
 *
 * `regresiva` (29/11/2026, plan "Ventas activas: tarjeta resumida y cuenta
 * regresiva"): solo la hoja de detalle lo enciende. Las filas por cerrar pasan
 * a una cuenta H:MM:SS que baja cada segundo (`estadoVentanaEnVivo`) y, al
 * llegar a cero, el chip dice «Cerrada» sin alerta y el enlace desaparece: ya
 * no se le puede escribir al cliente. Sin `regresiva` (Analíticas, que no tiene
 * reloj propio) el render es el de siempre.
 */
export function VentanaDeItem({
  item,
  ahora,
  regresiva = false,
}: {
  item: ItemActiva;
  ahora: Date;
  regresiva?: boolean;
}) {
  if (regresiva) {
    const e = estadoVentanaEnVivo(item, ahora);
    // `lm-num`: cifras tabulares, para que el chip no baile al cambiar de dígito.
    const clase = `pn-chip ${e.alerta ? "pn-chip--alerta" : "pn-chip--neutro"}${e.regresiva ? " lm-num" : ""}`;
    return (
      <span className="pd-ventana">
        {e.regresiva ? (
          <span className={clase} role="timer" aria-label={e.etiquetaAccesible ?? undefined}>
            {e.texto}
          </span>
        ) : (
          <span className={clase}>{e.texto}</span>
        )}
        {e.escribible && (
          <Link className="pd-ventana__chat" href={`/inbox?conversation=${item.conversation_id}`}>
            Abrir chat
          </Link>
        )}
      </span>
    );
  }

  const puedeEscribirse = (item.ventana === "abierta" || item.ventana === "por_cerrar") && item.conversation_id !== null;
  return (
    <span className="pd-ventana">
      <span className={`pn-chip ${item.ventana === "por_cerrar" ? "pn-chip--alerta" : "pn-chip--neutro"}`}>
        {textoVentana(item, ahora)}
      </span>
      {puedeEscribirse && (
        <Link className="pd-ventana__chat" href={`/inbox?conversation=${item.conversation_id}`}>
          Abrir chat
        </Link>
      )}
    </span>
  );
}
