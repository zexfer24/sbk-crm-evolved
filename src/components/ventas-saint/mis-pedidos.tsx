import { PanelBloque } from "@/components/paneles/panel-marco";
import type { Bloque } from "@/lib/paneles-data";
import { AlertasMarcador } from "@/components/ventas-saint/online";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { AlertaPedidos, PaginaPedidos } from "@/lib/ventas-saint/tipos";

export interface MisPedidosProps {
  periodo: PeriodoResuelto;
  pedidos: Bloque<PaginaPedidos>;
  alertas: Bloque<AlertaPedidos[]>;
}

/**
 * Lo ÚNICO que ve un asesor en «Ventas SAINT»: sus pedidos y sus alertas, sin pestañas ni
 * totales del negocio. Qué pedidos son «suyos» lo decide la base (`facturado_alcance()`),
 * no esta pantalla. V-T5 deja el contrato y un marcador; V-T7 pinta la lista con filtros.
 */
export function MisPedidos({ pedidos, alertas }: MisPedidosProps) {
  return (
    <section className="vs-pestana" aria-labelledby="vs-mis-pedidos">
      <h2 id="vs-mis-pedidos" className="vs-subtitulo">
        Mis pedidos
      </h2>
      <PanelBloque bloque={pedidos} nombre="Mis pedidos">
        {(d) => (
          <p className="vs-marcador">
            {d.filas.length} {d.filas.length === 1 ? "pedido" : "pedidos"}
          </p>
        )}
      </PanelBloque>
      <PanelBloque bloque={alertas} nombre="Mis alertas">
        {(a) => <AlertasMarcador alertas={a} />}
      </PanelBloque>
    </section>
  );
}
