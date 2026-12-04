"use client";

import type { ReactNode } from "react";
import { AlertTriangle, Clock, ShoppingCart, Users } from "lucide-react";
import type { Vista } from "@/lib/paneles/canal";
import type { MontoCantidad, PanelConversaciones, PanelVentasActivas } from "@/lib/paneles/parse";
import { Anillo } from "@/components/paneles/panel-graficos";
import { formatoUsd } from "@/components/paneles/panel-marco";
import {
  cantidadPorVencer,
  desgloseActivas,
  filasDeDondeTarjeta,
  type FilaDeDonde,
  type OrigenTarjeta,
} from "@/components/paneles/dashboard/calculos";
import { Cifra, formatoPorcentaje } from "@/components/paneles/dashboard/cifra";

/**
 * Las dos tarjetas con detalle del Dashboard (plan "Paneles", C4, 13/11/2026):
 * ventas activas y conversión. Desde el 3/12/2026 (V-T15) «Enviado a SAINT» y
 * «Unidades» ya no existen: el dinero del Dashboard es lo FACTURADO. Cada una
 * es un `<section>` con nombre; el botón del encabezado
 * es el camino por teclado a su hoja de detalle, y un clic en cualquier parte
 * de la tarjeta la abre también (comodidad del ratón, no el único camino).
 */

function TarjetaKpi({
  nombre,
  eyebrow,
  icono,
  onAbrir,
  children,
}: {
  nombre: string;
  eyebrow: string;
  icono: ReactNode;
  /** Sin él la tarjeta no abre nada. */
  onAbrir?: () => void;
  children: ReactNode;
}) {
  return (
    // El clic de la tarjeta es solo comodidad del ratón: el teclado entra por el botón del encabezado.
    <section
      aria-label={nombre}
      className={onAbrir ? "pn-card pn-card--click pd-kpi" : "pn-card pd-kpi"}
      onClick={onAbrir}
    >
      <header className="pn-kpi__cab">
        {onAbrir ? (
          <button type="button" className="pd-abrir" aria-label={`${nombre}: abrir detalle`}>
            <span className="pn-eyebrow pd-eyebrow">{eyebrow}</span>
          </button>
        ) : (
          <span className="pn-eyebrow pd-eyebrow">{eyebrow}</span>
        )}
        <span className="pn-kpi__ico" aria-hidden="true">
          {icono}
        </span>
      </header>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Ventas activas
// ---------------------------------------------------------------------------

const TEXTO_POR_VENCER = "Llevan más de 24 h sin moverse: a las 48 h salen del conteo (no se borran).";

/** La clase de cada origen de la tarjeta en la barra apilada y en su muestra de color. */
const CLASES_ORIGEN: Record<OrigenTarjeta, { barra: string; muestra: string }> = {
  presupuesto_inventario: { barra: "pd-apilada__a", muestra: "pd-sw-presupuesto" },
  carrito_chat: { barra: "pd-apilada__b", muestra: "pd-sw-carrito" },
};

/** Una fila de los bloques del desglose: etiqueta, cantidad y monto («—» si no se pudo calcular). */
function FilaDesglose({ etiqueta, celda, muestra }: { etiqueta: string; celda: MontoCantidad; muestra?: string }) {
  return (
    <li className="pd-desglose__fila">
      <span className="pd-desglose__etiqueta">
        {muestra && <i className={`pn-leyenda__sw ${muestra}`} aria-hidden="true" />}
        {etiqueta}
      </span>
      <b className="lm-num">{celda.cantidad}</b>
      <span className="lm-num pd-desglose__monto">{formatoUsd(celda.monto)}</span>
    </li>
  );
}

/**
 * Barra apilada y bloque «De dónde» de la tarjeta (29/11/2026, pedido del
 * operador: la tarjeta se lee mejor con menos). Solo dos filas, «Carritos del
 * chat» y «Presupuestos de Inventario»; quién lo armó y la ventana de WhatsApp
 * viven en la hoja de detalle. Cada tramo pesa por monto si todas las filas con
 * algo traen monto (y suman más que cero); si no, por cantidad, como antes.
 */
function DeDondeTarjeta({ filas }: { filas: FilaDeDonde[] }) {
  const conAlgo = filas.filter((f) => f.celda.cantidad > 0);
  const montos = conAlgo.map((f) => f.celda.monto);
  const porMonto = montos.every((m) => m !== null) && montos.reduce<number>((t, m) => t + (m ?? 0), 0) > 0;
  const tramos = filas
    .map((f) => ({ fila: f, peso: porMonto ? (f.celda.monto ?? 0) : f.celda.cantidad }))
    .filter((t) => t.peso > 0);
  const totalPeso = tramos.reduce((t, p) => t + p.peso, 0);

  return (
    <>
      <div
        className="pd-apilada"
        role="img"
        aria-label={`Reparto por origen: ${filas.map((f) => `${f.etiqueta} (${f.celda.cantidad})`).join(", ")}`}
      >
        {tramos.map((t) => (
          <i key={t.fila.origen} className={CLASES_ORIGEN[t.fila.origen].barra} style={{ width: `${(t.peso * 100) / totalPeso}%` }} />
        ))}
      </div>

      <h3 className="pd-bloque__titulo">De dónde</h3>
      <ul className="pd-desglose">
        {filas.map((f) => (
          <FilaDesglose key={f.origen} etiqueta={f.etiqueta} celda={f.celda} muestra={CLASES_ORIGEN[f.origen].muestra} />
        ))}
      </ul>
    </>
  );
}

export function KpiVentasActivas({
  datos,
  vista,
  ahora,
  onAbrir,
}: {
  datos: PanelVentasActivas;
  vista: Vista;
  ahora: Date;
  onAbrir: () => void;
}) {
  const d = desgloseActivas(datos, vista);
  const filas = filasDeDondeTarjeta(d, vista);
  const porCerrar = d.porVentana?.por_cerrar.cantidad ?? 0;
  const porVencer = cantidadPorVencer(datos, vista, ahora);

  // Sin desglose (base vieja) la barra reparte presupuestos contra carritos, por monto o, si no se puede, por cantidad.
  const porMonto = d.presupuestos.monto !== null && d.carritos.monto !== null && d.presupuestos.monto + d.carritos.monto > 0;
  const pesoPresupuestos = porMonto ? (d.presupuestos.monto ?? 0) : d.presupuestos.cantidad;
  const pesoCarritos = porMonto ? (d.carritos.monto ?? 0) : d.carritos.cantidad;
  const totalPeso = pesoPresupuestos + pesoCarritos;

  return (
    <TarjetaKpi nombre="Ventas activas" eyebrow="Ventas activas" icono={<ShoppingCart size={16} />} onAbrir={onAbrir}>
      <Cifra valor={d.monto} formato={formatoUsd} className="pn-kpi__cifra" />
      <div className="pn-kpi__viz">
        {filas.length > 0 ? (
          <DeDondeTarjeta filas={filas} />
        ) : (
          <>
            <div
              className="pd-apilada"
              role="img"
              aria-label={`Reparto entre presupuestos (${d.presupuestos.cantidad}) y carritos (${d.carritos.cantidad})`}
            >
              {totalPeso > 0 && (
                <>
                  <i className="pd-apilada__a" style={{ width: `${(pesoPresupuestos * 100) / totalPeso}%` }} />
                  <i className="pd-apilada__b" style={{ width: `${(pesoCarritos * 100) / totalPeso}%` }} />
                </>
              )}
            </div>
            <ul className="pn-leyenda pd-leyenda">
              <li className="pn-leyenda__item">
                <span className="pn-leyenda__sw pd-sw-presupuesto" aria-hidden="true" />
                <span>Presupuestos</span>
                <b className="lm-num">{d.presupuestos.cantidad}</b>
              </li>
              <li className="pn-leyenda__item">
                <span className="pn-leyenda__sw pd-sw-carrito" aria-hidden="true" />
                <span>Carritos</span>
                <b className="lm-num">{d.carritos.cantidad}</b>
              </li>
            </ul>
          </>
        )}
      </div>
      {(porCerrar > 0 || porVencer > 0) && (
        <div className="pd-chips">
          {porCerrar > 0 && (
            <span className="pn-chip pn-chip--alerta">
              <AlertTriangle size={13} aria-hidden="true" />
              {porCerrar === 1 ? "1 cierra en menos de 4 h" : `${porCerrar} cierran en menos de 4 h`}
            </span>
          )}
          {porVencer > 0 && (
            <>
              <span className="pn-chip pn-chip--alerta" title={TEXTO_POR_VENCER} aria-describedby="pd-por-vencer">
                <Clock size={13} aria-hidden="true" />
                {porVencer} por vencer
              </span>
              <span id="pd-por-vencer" className="pn-sr">
                {TEXTO_POR_VENCER}
              </span>
            </>
          )}
        </div>
      )}
    </TarjetaKpi>
  );
}

// ---------------------------------------------------------------------------
// Tasa de conversión
// ---------------------------------------------------------------------------

export function KpiConversion({
  conversaciones,
  recortado,
  onAbrir,
}: {
  conversaciones: PanelConversaciones;
  recortado: boolean;
  onAbrir?: () => void;
}) {
  const { atendidas, compraron } = conversaciones.conversion.equipo;
  const tasa = atendidas > 0 ? Math.round((compraron / atendidas) * 1000) / 10 : null;

  return (
    <TarjetaKpi nombre="Tasa de conversión" eyebrow="Tasa de conversión" icono={<Users size={16} />} onAbrir={onAbrir}>
      <div className="pd-conv">
        <div className="pd-conv__txt">
          <Cifra valor={tasa} formato={formatoPorcentaje} className="pn-kpi__cifra" />
          <p className="pn-kpi__sub">
            {atendidas > 0 ? `${compraron} de ${atendidas} conversaciones con envío a SAINT` : "Sin conversaciones atendidas"}
          </p>
        </div>
        <Anillo
          porcentaje={tasa}
          color="var(--pn-online)"
          tam={84}
          ariaLabel={tasa === null ? "Conversión no disponible" : `Conversión del equipo: ${formatoPorcentaje(tasa)}`}
        />
      </div>
      <p className="pn-kpi__pie">
        Mide solo el chat: de las conversaciones que recibieron respuesta, cuántas tienen un envío a SAINT
        {recortado ? " (últimos 92 días)" : ""}.
      </p>
    </TarjetaKpi>
  );
}
