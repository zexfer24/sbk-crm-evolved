"use client";

import { useState } from "react";
import { PanelHoja } from "@/components/paneles/panel-hoja";
import type { AlertaPedidos, PedidoSaint, TipoAlerta } from "@/lib/ventas-saint/tipos";
import { MAX_FILAS_ALERTA, textoAlerta } from "./estado-pedido";
import { PedidoHoja } from "./pedido-hoja";
import { FilaPedido } from "./pedidos";
import "./pedidos.css";

/** El orden en que se leen las cuatro, de lo que más urge a lo que menos. */
const ORDEN: TipoAlerta[] = ["en_espera_24h", "descartado_sin_factura", "productos_distintos", "error_al_crear"];

/** Las que huelen a algo roto (no a algo lento) se marcan con el punto de «crítico». */
const CRITICAS = new Set<TipoAlerta>(["error_al_crear"]);

/**
 * Las cuatro alertas de pedidos (plan del 2/12/2026, V-T7), una línea por tipo. Una con más
 * de cero abre una hoja con sus pedidos —hasta 50; la base entrega como mucho esos— y desde
 * ahí el detalle de cada uno. Con todas en cero es una sola línea: «Sin alertas.». Qué
 * pedidos cuentan lo decide la base según quién mira; `esGerencia` solo decide si cada fila
 * dice quién lo envió.
 */
export function AlertasPedidos({ alertas, esGerencia }: { alertas: AlertaPedidos[]; esGerencia: boolean }) {
  const [abierta, setAbierta] = useState<TipoAlerta | null>(null);
  const [seleccionado, setSeleccionado] = useState<PedidoSaint | null>(null);

  const porTipo = new Map(alertas.map((a) => [a.tipo, a]));
  const cuentaDe = (tipo: TipoAlerta) => porTipo.get(tipo)?.cuenta ?? 0;

  if (ORDEN.every((tipo) => cuentaDe(tipo) === 0)) {
    return <p className="pe-sin-alertas">Sin alertas.</p>;
  }

  const actual = abierta ? (porTipo.get(abierta) ?? null) : null;
  const mostradas = actual ? actual.filas.slice(0, MAX_FILAS_ALERTA) : [];

  return (
    <>
      <ul className="pe-alertas" aria-label="Alertas de pedidos">
        {ORDEN.map((tipo) => {
          const cuenta = cuentaDe(tipo);
          const clase = `pe-alerta${CRITICAS.has(tipo) ? " pe-alerta--critica" : ""}`;
          return (
            <li key={tipo}>
              {cuenta > 0 ? (
                <button type="button" className={clase} onClick={() => setAbierta(tipo)}>
                  <span className="pe-alerta__punto" aria-hidden="true" />
                  {textoAlerta(tipo, cuenta)}
                </button>
              ) : (
                <span className={`${clase} pe-alerta--cero`}>{textoAlerta(tipo, cuenta)}</span>
              )}
            </li>
          );
        })}
      </ul>

      <PanelHoja
        abierta={actual !== null}
        titulo={actual ? textoAlerta(actual.tipo, actual.cuenta) : "Alerta"}
        onCerrar={() => setAbierta(null)}
      >
        {actual && (
          <div className="pe-hoja">
            <div className={`pe-tabla${esGerencia ? "" : " pe-tabla--sin-envio"}`}>
              <ul className="pe-lista">
                {mostradas.map((pedido) => (
                  <FilaPedido key={pedido.borradorId} pedido={pedido} esGerencia={esGerencia} onAbrir={setSeleccionado} />
                ))}
              </ul>
            </div>
            {actual.cuenta > mostradas.length && (
              <p className="pe-resumen">
                Se muestran {mostradas.length} de {actual.cuenta}
              </p>
            )}
          </div>
        )}
      </PanelHoja>

      <PedidoHoja pedido={seleccionado} esGerencia={esGerencia} onCerrar={() => setSeleccionado(null)} />
    </>
  );
}
