"use client";

import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { PaginaPedidos } from "@/lib/ventas-saint/tipos";

export interface ListaPedidosProps {
  periodo: PeriodoResuelto;
  /** La primera página, sin filtros, leída en el servidor. */
  pagina: PaginaPedidos;
  esGerencia: boolean;
}

/** Pedidos del CRM enviados a SAINT. CONTRATO: V-T7 pinta filtros, paginación y detalle. */
export function ListaPedidos({ pagina }: ListaPedidosProps) {
  return (
    <p className="vs-marcador">
      {pagina.filas.length} {pagina.filas.length === 1 ? "pedido" : "pedidos"}
    </p>
  );
}
