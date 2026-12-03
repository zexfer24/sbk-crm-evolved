import { PanelBloque } from "@/components/paneles/panel-marco";
import type { Bloque } from "@/lib/paneles-data";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoTotales, ProductoVendido } from "@/lib/ventas-saint/tipos";

export interface ResumenVentasProps {
  periodo: PeriodoResuelto;
  totales: Bloque<FacturadoTotales>;
  /** El período anterior (V7: con «hoy», cortado a la hora del último documento); `null` si no se pudo pedir. */
  anterior: Bloque<FacturadoTotales> | null;
  productos: Bloque<ProductoVendido[]>;
}

/**
 * Pestaña «Resumen» de «Ventas SAINT». V-T5 (2/12/2026) deja el esqueleto con su
 * CONTRATO de props y un marcador mínimo por bloque; V-T6 pinta las tarjetas, la serie y
 * los productos. Cada bloque va en su `PanelBloque`: uno caído no se lleva al otro.
 */
export function ResumenVentas({ totales, productos }: ResumenVentasProps) {
  return (
    <section className="vs-pestana" aria-label="Resumen">
      <PanelBloque bloque={totales} nombre="Totales de ventas">
        {(t) => (
          <p className="vs-marcador">
            Venta sin IVA: <b>{formatoBs(t.total.base)}</b> · {t.total.facturas} facturas
          </p>
        )}
      </PanelBloque>
      <PanelBloque bloque={productos} nombre="Productos más vendidos">
        {(p) => <p className="vs-marcador">{p.length} productos</p>}
      </PanelBloque>
    </section>
  );
}
