import { PanelBloque } from "@/components/paneles/panel-marco";
import type { Bloque } from "@/lib/paneles-data";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import { AlertasPedidos } from "@/components/ventas-saint/alertas";
import { ListaPedidos } from "@/components/ventas-saint/pedidos";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { AlertaPedidos, FacturadoOnline, FacturadoTotales, PaginaPedidos } from "@/lib/ventas-saint/tipos";

export interface OnlineVentasProps {
  periodo: PeriodoResuelto;
  totales: Bloque<FacturadoTotales>;
  anterior: Bloque<FacturadoTotales> | null;
  online: Bloque<FacturadoOnline>;
  pedidos: Bloque<PaginaPedidos>;
  alertas: Bloque<AlertaPedidos[]>;
}

/**
 * Pestaña «Online» (pedidos del CRM y lo facturado por asesores). V-T5 deja el contrato y
 * un marcador por bloque; V-T7 pinta los asesores, la lista de pedidos con filtros, el
 * detalle pedido/facturado y las cuatro alertas.
 */
export function OnlineVentas({ periodo, totales, online, pedidos, alertas }: OnlineVentasProps) {
  return (
    <section className="vs-pestana" aria-label="Online">
      <PanelBloque bloque={totales} nombre="Totales de ventas">
        {(t) => (
          <p className="vs-marcador">
            Venta sin IVA online: <b>{formatoBs(t.modulos.online.base)}</b>
          </p>
        )}
      </PanelBloque>
      <PanelBloque bloque={online} nombre="Ventas online">
        {(d) => <p className="vs-marcador">{d.porAsesor.length} asesores</p>}
      </PanelBloque>
      <PanelBloque bloque={pedidos} nombre="Pedidos">
        {(d) => <ListaPedidos periodo={periodo} pagina={d} esGerencia />}
      </PanelBloque>
      <PanelBloque bloque={alertas} nombre="Alertas de pedidos">
        {(a) => <AlertasPedidos alertas={a} esGerencia />}
      </PanelBloque>
    </section>
  );
}
