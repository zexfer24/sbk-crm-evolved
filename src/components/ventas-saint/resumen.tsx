import { AlertTriangle } from "lucide-react";
import { PanelBloque } from "@/components/paneles/panel-marco";
import type { Bloque } from "@/lib/paneles-data";
import { aCsv, nombreArchivoCsv, type ColumnaCsv } from "@/lib/ventas-saint/csv";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoTotales, ProductoVendido, PuntoSerie } from "@/lib/ventas-saint/tipos";
import { BotonCsv } from "./boton-csv";
import { GraficoVentas } from "./grafico-ventas";
import { RankingProductos } from "./ranking";
import { TarjetaPanel, TarjetaReparto, TarjetasVentas } from "./tarjetas";
import { BloqueCalendario, BloqueMetaDeHoy, type ContextoMetas } from "./meta-de-hoy";
import { avisoCuadre, avisoUltimoDocumento, comparaPorModulo, textoContra } from "./variacion";

export interface ResumenVentasProps {
  /** La meta de hoy y su calendario (V-T8b): solo gerencia. Sin él la pestaña no pinta ninguno de los dos. */
  meta?: ContextoMetas;
  periodo: PeriodoResuelto;
  totales: Bloque<FacturadoTotales>;
  /** El período anterior (V7: con «hoy», cortado a la hora del último documento); `null` si no se pudo pedir. */
  anterior: Bloque<FacturadoTotales> | null;
  productos: Bloque<ProductoVendido[]>;
  /**
   * El instante de la lectura, fijado por el servidor (`VentasSaintView.ahora`). Solo sirve
   * para avisar que la copia de SAINT se atrasó más de 30 min en «hoy»; sin él esa parte del
   * aviso no se calcula (el componente nunca lee el reloj: evita diferencias de hidratación).
   */
  ahora?: Date;
}

/** La serie como CSV: una fila por tramo (hora, día o mes), los montos como números. */
const COLUMNAS_SERIE: ColumnaCsv<PuntoSerie>[] = [
  { titulo: "Período", valor: (p) => p.clave },
  { titulo: "Online", valor: (p) => p.online },
  { titulo: "Tienda", valor: (p) => p.tienda },
  { titulo: "Por clasificar", valor: (p) => p.porClasificar },
  { titulo: "Total", valor: (p) => p.online + p.tienda + p.porClasificar },
];

const TITULO_POR_GRANO = { hora: "Venta por hora", dia: "Venta por día", mes: "Venta por mes" } as const;

/**
 * Pestaña «Resumen» de «Ventas SAINT» (V-T6, 2/12/2026): las cuatro tarjetas del total (la
 * cuarta es el reparto Online/Tienda con «Por clasificar» siempre a la vista), el cuadre
 * contra la venta diaria, el último documento copiado, la venta en el tiempo y los
 * productos. Cada bloque va en su `PanelBloque`: uno caído no se lleva al otro.
 */
export function ResumenVentas({ periodo, totales, anterior, productos, ahora, meta }: ResumenVentasProps) {
  const anteriorDato = anterior?.ok ? anterior.dato : null;
  const contra = textoContra(periodo);

  return (
    <section className="vs-pestana" aria-label="Resumen">
      <PanelBloque bloque={totales} nombre="Totales de ventas">
        {(t) => {
          const cuadre = avisoCuadre(t.cuadre);
          const ultimo = avisoUltimoDocumento(t.ultimoDocumentoEn, periodo, ahora);
          const porClasificar = t.porClasificarDetalle;
          return (
            <>
              {cuadre && (
                <p className="vs-aviso">
                  <AlertTriangle size={14} aria-hidden="true" />
                  {cuadre}
                </p>
              )}
              <TarjetasVentas
                resumen={t.total}
                anterior={anteriorDato?.total ?? null}
                contra={contra}
                cuarta={<TarjetaReparto totales={t} comparable={comparaPorModulo(periodo, t, anteriorDato)} />}
              />
              <p className="vs-ultimo">{`Último documento de SAINT: ${ultimo.texto}`}</p>
              {ultimo.aviso && (
                <p className="vs-aviso">
                  <AlertTriangle size={14} aria-hidden="true" />
                  {ultimo.aviso}
                </p>
              )}
              {porClasificar.length > 0 && (
                <details className="vs-detalle">
                  <summary>{`Ver el detalle de lo por clasificar (${porClasificar.length} ${porClasificar.length === 1 ? "origen" : "orígenes"})`}</summary>
                  <div className="pn-tabla-wrap">
                    <table className="pn-tabla" aria-label="Detalle de lo por clasificar">
                      <thead>
                        <tr>
                          <th scope="col">Estación</th>
                          <th scope="col">Usuario</th>
                          <th scope="col" className="pn-der">
                            Facturas
                          </th>
                          <th scope="col" className="pn-der">
                            Venta sin IVA
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {porClasificar.map((f, i) => (
                          <tr key={`${f.estacion ?? ""}|${f.usuario ?? ""}|${i}`}>
                            <td>{f.estacion ?? "Sin estación"}</td>
                            <td>{f.usuario ?? "Sin usuario"}</td>
                            <td className="pn-der lm-num">{f.facturas}</td>
                            <td className="pn-der lm-num">{formatoBs(f.base)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </>
          );
        }}
      </PanelBloque>

      {meta && <BloqueMetaDeHoy canal="resumen" contexto={meta} periodo={periodo} />}

      <div className="pn-bento">
        {totales.ok && (
          <TarjetaPanel
            titulo={TITULO_POR_GRANO[totales.dato.grano]}
            eyebrow="Online, Tienda y Por clasificar"
            className="pn-c8"
            acciones={
              <BotonCsv
                archivo={nombreArchivoCsv("serie", periodo.desde, periodo.hasta)}
                generar={() => aCsv(COLUMNAS_SERIE, totales.dato.serie)}
              />
            }
          >
            <GraficoVentas serie={totales.dato.serie} grano={totales.dato.grano} modulo="todos" />
          </TarjetaPanel>
        )}
        <TarjetaPanel titulo="Productos más vendidos" className={totales.ok ? "pn-c4" : "pn-c12"}>
          <PanelBloque bloque={productos} nombre="Productos más vendidos">
            {(p) => <RankingProductos productos={p} />}
          </PanelBloque>
        </TarjetaPanel>
      </div>

      {meta && <BloqueCalendario canal="resumen" contexto={meta} />}
    </section>
  );
}
