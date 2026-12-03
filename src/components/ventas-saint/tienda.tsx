import { PanelBloque } from "@/components/paneles/panel-marco";
import type { Bloque } from "@/lib/paneles-data";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoTienda, FacturadoTotales, ProductoVendido } from "@/lib/ventas-saint/tipos";

export interface TiendaVentasProps {
  periodo: PeriodoResuelto;
  totales: Bloque<FacturadoTotales>;
  anterior: Bloque<FacturadoTotales> | null;
  tienda: Bloque<FacturadoTienda>;
  /** Los más vendidos DE LA TIENDA (la página los pide con `modulo = "tienda"`). */
  productos: Bloque<ProductoVendido[]>;
}

/**
 * Pestaña «Tienda» (lo facturado en el mostrador: `directa` y `caja`). V-T5 deja el
 * contrato y un marcador; V-T6 pinta cajas, cajeros y la venta por hora.
 */
export function TiendaVentas({ totales, tienda, productos }: TiendaVentasProps) {
  return (
    <section className="vs-pestana" aria-label="Tienda">
      <PanelBloque bloque={totales} nombre="Totales de ventas">
        {(t) => (
          <p className="vs-marcador">
            Venta sin IVA de la tienda: <b>{formatoBs(t.modulos.tienda.base)}</b>
          </p>
        )}
      </PanelBloque>
      <PanelBloque bloque={tienda} nombre="Ventas de la tienda">
        {(d) => (
          <p className="vs-marcador">
            {d.porCaja.length} {d.porCaja.length === 1 ? "caja" : "cajas"}
          </p>
        )}
      </PanelBloque>
      <PanelBloque bloque={productos} nombre="Productos más vendidos">
        {(p) => <p className="vs-marcador">{p.length} productos</p>}
      </PanelBloque>
    </section>
  );
}
