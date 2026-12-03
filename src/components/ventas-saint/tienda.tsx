import { PanelBloque } from "@/components/paneles/panel-marco";
import type { Bloque } from "@/lib/paneles-data";
import { aCsv, nombreArchivoCsv } from "@/lib/ventas-saint/csv";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoTienda, FacturadoTotales, ProductoVendido } from "@/lib/ventas-saint/tipos";
import { BotonCsv } from "./boton-csv";
import { GraficoPorHora, GraficoVentas } from "./grafico-ventas";
import { COLUMNAS_CSV_PERSONAS, filasCsv, RankingPersonas, RankingProductos } from "./ranking";
import { AvisoComparacionPorModulo, TarjetaCajaTop, TarjetaPanel, TarjetasVentas } from "./tarjetas";
import { BloqueCalendario, BloqueMetaDeHoy, type ContextoMetas } from "./meta-de-hoy";
import { comparaPorModulo, textoContra } from "./variacion";

export interface TiendaVentasProps {
  /** La meta de hoy y su calendario (V-T8b): solo gerencia. Sin él la pestaña no pinta ninguno de los dos. */
  meta?: ContextoMetas;
  periodo: PeriodoResuelto;
  totales: Bloque<FacturadoTotales>;
  anterior: Bloque<FacturadoTotales> | null;
  tienda: Bloque<FacturadoTienda>;
  /** Los más vendidos DE LA TIENDA (la página los pide con `modulo = "tienda"`). */
  productos: Bloque<ProductoVendido[]>;
}

/**
 * Pestaña «Tienda» (lo facturado en el mostrador: `directa` y `caja`), V-T6, 2/12/2026:
 * las cuatro tarjetas del módulo (la cuarta es la caja que más vendió), la venta en el
 * tiempo SOLO de la tienda, el ranking por caja y por cajero, la venta por hora y los
 * productos. Antes del 3/12/2026 no hay variación (V6) y un aviso lo explica.
 */
export function TiendaVentas({ periodo, totales, anterior, tienda, productos, meta }: TiendaVentasProps) {
  const anteriorDato = anterior?.ok ? anterior.dato : null;

  return (
    <section className="vs-pestana" aria-label="Tienda">
      <PanelBloque bloque={totales} nombre="Totales de ventas">
        {(t) => {
          const comparable = comparaPorModulo(periodo, t, anteriorDato);
          return (
            <>
              {!comparable && <AvisoComparacionPorModulo />}
              <TarjetasVentas
                resumen={t.modulos.tienda}
                anterior={comparable ? (anteriorDato?.modulos.tienda ?? null) : null}
                sinVariacion={!comparable}
                contra={textoContra(periodo)}
                cuarta={<TarjetaCajaTop tienda={tienda} />}
              />
            </>
          );
        }}
      </PanelBloque>

      {meta && <BloqueMetaDeHoy canal="tienda" contexto={meta} periodo={periodo} />}

      <div className="pn-bento">
        {totales.ok && (
          <TarjetaPanel titulo="Venta de la tienda en el tiempo" eyebrow="Venta sin IVA" className="pn-c8">
            <GraficoVentas serie={totales.dato.serie} grano={totales.dato.grano} modulo="tienda" />
          </TarjetaPanel>
        )}
        <TarjetaPanel titulo="Productos más vendidos" className={totales.ok ? "pn-c4" : "pn-c12"}>
          <PanelBloque bloque={productos} nombre="Productos más vendidos">
            {(p) => <RankingProductos productos={p} />}
          </PanelBloque>
        </TarjetaPanel>
      </div>

      <PanelBloque bloque={tienda} nombre="Ventas de la tienda">
        {(d) => (
          <div className="pn-bento">
            <TarjetaPanel
              titulo="Venta por caja"
              className="pn-c6"
              acciones={
                <BotonCsv
                  archivo={nombreArchivoCsv("cajas y cajeros", periodo.desde, periodo.hasta)}
                  generar={() => aCsv(COLUMNAS_CSV_PERSONAS, [...filasCsv("Caja", d.porCaja), ...filasCsv("Cajero", d.porCajero)])}
                />
              }
            >
              <RankingPersonas titulo="Venta por caja" etiquetaNombre="Caja" filas={d.porCaja} />
            </TarjetaPanel>
            <TarjetaPanel titulo="Venta por cajero" className="pn-c6">
              <RankingPersonas titulo="Venta por cajero" etiquetaNombre="Cajero" filas={d.porCajero} />
            </TarjetaPanel>
            <TarjetaPanel titulo="Venta por hora" eyebrow="Hora de Caracas" className="pn-c12">
              <GraficoPorHora horas={d.porHora} />
            </TarjetaPanel>
          </div>
        )}
      </PanelBloque>

      {meta && <BloqueCalendario canal="tienda" contexto={meta} />}
    </section>
  );
}
