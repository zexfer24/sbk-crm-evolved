"use client";

import type { AlertaPedidos } from "@/lib/ventas-saint/tipos";

/** Las cuatro alertas de pedidos. CONTRATO: V-T7 las pinta. */
export function AlertasPedidos({ alertas }: { alertas: AlertaPedidos[]; esGerencia: boolean }) {
  const total = alertas.reduce((suma, a) => suma + a.cuenta, 0);
  return (
    <p className="vs-marcador">
      {total} {total === 1 ? "alerta" : "alertas"}
    </p>
  );
}
