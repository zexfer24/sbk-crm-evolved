import { PanelBloque } from "@/components/paneles/panel-marco";
import type { Bloque } from "@/lib/paneles-data";
import { aCsv, nombreArchivoCsv } from "@/lib/ventas-saint/csv";
import { AlertasPedidos } from "@/components/ventas-saint/alertas";
import { ListaPedidos } from "@/components/ventas-saint/pedidos";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { AlertaPedidos, FacturadoOnline, FacturadoTotales, PaginaPedidos } from "@/lib/ventas-saint/tipos";
import { BotonCsv } from "./boton-csv";
import { GraficoVentas } from "./grafico-ventas";
import { COLUMNAS_CSV_PERSONAS, filasCsv, RankingPersonas, type FilaCsvPersona } from "./ranking";
import { AvisoComparacionPorModulo, TarjetaPanel, TarjetaPedidosEnEspera, TarjetasVentas } from "./tarjetas";
import { comparaPorModulo, textoContra } from "./variacion";

export interface OnlineVentasProps {
  periodo: PeriodoResuelto;
  totales: Bloque<FacturadoTotales>;
  anterior: Bloque<FacturadoTotales> | null;
  online: Bloque<FacturadoOnline>;
  pedidos: Bloque<PaginaPedidos>;
  alertas: Bloque<AlertaPedidos[]>;
}

/** El CSV junta las dos listas de lo online con una columna `Tipo`: se leen juntas pero NUNCA se unen por nombre. */
function filasDelCsv(d: FacturadoOnline): FilaCsvPersona[] {
  const sin = d.crmSinAsignar;
  return [
    ...filasCsv("Pedido del CRM", d.porAsesor),
    ...(sin.base !== 0 || sin.facturas !== 0
      ? [{ tipo: "Pedido del CRM sin asignar", id: null, nombre: "Sin asignar", facturas: sin.facturas, base: sin.base, divisa: sin.divisa }]
      : []),
    ...filasCsv("Facturado directo en SAINT", d.directoPorUsuario),
  ];
}

/**
 * Pestaña «Online» (pedidos del CRM y lo facturado por asesores), V-T6, 2/12/2026: las
 * alertas arriba del todo, las cuatro tarjetas del módulo (la cuarta son los pedidos en
 * espera), los pedidos, la venta en el tiempo SOLO de lo online y los rankings: los
 * pedidos del CRM por asesor (con «Sin asignar» al final) y, APARTE, lo facturado directo
 * en SAINT. Las dos listas no se unen por nombre. La lista de pedidos y las alertas son de V-T7.
 */
export function OnlineVentas({ periodo, totales, anterior, online, pedidos, alertas }: OnlineVentasProps) {
  const anteriorDato = anterior?.ok ? anterior.dato : null;

  return (
    <section className="vs-pestana" aria-label="Online">
      <PanelBloque bloque={alertas} nombre="Alertas de pedidos">
        {(a) => <AlertasPedidos alertas={a} esGerencia />}
      </PanelBloque>

      <PanelBloque bloque={totales} nombre="Totales de ventas">
        {(t) => {
          const comparable = comparaPorModulo(periodo, t, anteriorDato);
          return (
            <>
              {!comparable && <AvisoComparacionPorModulo />}
              <TarjetasVentas
                resumen={t.modulos.online}
                anterior={comparable ? (anteriorDato?.modulos.online ?? null) : null}
                sinVariacion={!comparable}
                contra={textoContra(periodo)}
                cuarta={<TarjetaPedidosEnEspera pedidos={pedidos} />}
              />
            </>
          );
        }}
      </PanelBloque>

      <PanelBloque bloque={pedidos} nombre="Pedidos">
        {(d) => <ListaPedidos periodo={periodo} pagina={d} esGerencia />}
      </PanelBloque>

      <div className="pn-bento">
        {totales.ok && (
          <TarjetaPanel titulo="Venta online en el tiempo" eyebrow="Venta sin IVA" className="pn-c12">
            <GraficoVentas serie={totales.dato.serie} grano={totales.dato.grano} modulo="online" />
          </TarjetaPanel>
        )}
      </div>

      <PanelBloque bloque={online} nombre="Ventas online">
        {(d) => (
          <div className="pn-bento">
            <TarjetaPanel
              titulo="Pedidos del CRM por asesor"
              className="pn-c6"
              acciones={
                <BotonCsv
                  archivo={nombreArchivoCsv("asesores y directos", periodo.desde, periodo.hasta)}
                  generar={() => aCsv(COLUMNAS_CSV_PERSONAS, filasDelCsv(d))}
                />
              }
            >
              <RankingPersonas titulo="Pedidos del CRM por asesor" etiquetaNombre="Asesor" filas={d.porAsesor} sinAsignar={d.crmSinAsignar} />
            </TarjetaPanel>
            <TarjetaPanel titulo="Facturado directo en SAINT" eyebrow="Por usuario de SAINT, aparte de los pedidos del CRM" className="pn-c6">
              <RankingPersonas titulo="Facturado directo en SAINT" etiquetaNombre="Usuario de SAINT" filas={d.directoPorUsuario} />
            </TarjetaPanel>
          </div>
        )}
      </PanelBloque>
    </section>
  );
}
