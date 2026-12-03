"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import type { LecturaDashboard } from "@/app/ventas-saint/leer";
import type { BusinessHours } from "@/lib/business-hours";
import type { Bloque, BloqueConTope } from "@/lib/paneles-data";
import type { Vista } from "@/lib/paneles/canal";
import type { PeriodoId } from "@/lib/paneles/periodos";
import type { PanelConversaciones, PanelVentasActivas } from "@/lib/paneles/parse";
import type { FacturadoTotales } from "@/lib/ventas-saint/tipos";
import { ControlPeriodo, ControlVista, PanelBloque, PanelMarco } from "@/components/paneles/panel-marco";
import { FacturadoPeriodo } from "@/components/paneles/dashboard/facturado-periodo";
import { HojaConversion, HojaVentasActivas } from "@/components/paneles/dashboard/hojas";
import { HoyFacturado } from "@/components/paneles/dashboard/hoy-facturado";
import { KpiConversion, KpiVentasActivas } from "@/components/paneles/dashboard/kpis";
import { LoMasViejo } from "@/components/paneles/dashboard/lo-mas-viejo";
import { ConversionPorPersona } from "@/components/paneles/dashboard/por-persona";
import { TarjetaHoraPico, TarjetaPedidosSinFacturar } from "@/components/paneles/dashboard/tarjetas-facturado";
import { aCsv, nombreArchivoCsv } from "@/lib/ventas-saint/csv";
import { BotonCsv } from "@/components/ventas-saint/boton-csv";
import { GraficoVentas } from "@/components/ventas-saint/grafico-ventas";
import { COLUMNAS_CSV_PERSONAS, filasCsv, RankingPersonas } from "@/components/ventas-saint/ranking";
import { TarjetaCajaTop, TarjetaFacturas, TarjetaPanel, TarjetaTicket } from "@/components/ventas-saint/tarjetas";
import { comparaPorModulo, textoContra } from "@/components/ventas-saint/variacion";
import { AVISO_ANULADAS } from "@/components/ventas-saint/ventas-saint-view";
import "@/components/ventas-saint/ventas-saint.css";
import "@/components/paneles/dashboard/dashboard.css";

/**
 * Dashboard (`/panel`). Plan "Paneles", C4, 13/11/2026; REESCRITO el 3/12/2026 (plan «Ventas SAINT», V-T15,
 * «El Dashboard se unifica en lo FACTURADO»). Hasta esa fecha el Dashboard medía dos veces el dinero: lo
 * ENVIADO a SAINT (una espera creada, sin cobrar) y, arriba, lo FACTURADO con su meta. El operador pidió una
 * sola medición —la facturada—: «Enviado a SAINT no tiene lógica si ya se sabe exactamente quién factura», la
 * meta de hoy y la gráfica del día son la misma tarjeta, y del envío solo queda la cuenta de los pedidos que
 * aún esperan factura.
 *
 * Las tres vistas (Resumen · Online · En tienda) comparten la estructura, un bento de 12 columnas:
 *   1. «Facturado hoy» (la ÚNICA tarjeta oscura: cifra del día, meta, barra y ritmo por hora) y «Facturado en
 *      SAINT» (el período, con su desglose).
 *   2. Cuatro tarjetas: ticket promedio, facturas y, según la vista, pedidos sin facturar + conversión
 *      (Resumen y Online) o caja que más vendió + hora con más venta (En tienda).
 *   3. «Facturado en el tiempo» (no con «hoy»: ese día ya está en la tarjeta de arriba).
 *   4. «Quién facturó»: dos rankings.
 *   5. «En curso» (solo Resumen y Online: lo que pasa por el CRM y todavía no se factura).
 * En el celular no hay reglas de `order`: la página se lee en el orden del documento.
 *
 * `page.tsx` lee con `leerDashboard` y llega todo por las props de abajo. Cada tarjeta vive en su propio
 * `PanelBloque`: una lectura caída pinta el degradado con Reintentar en ESE hueco y las demás siguen.
 * «En tienda» no lee ni lo en curso ni las conversaciones (la caja no pasa por el CRM): sus props quedan
 * `undefined` y la vista no las pinta.
 */
export interface DashboardViewProps {
  periodo: PeriodoId;
  vista: Vista;
  /** Instante de la lectura (lo fija el servidor). */
  ahora: Date;
  /** Todo lo FACTURADO en SAINT que lee `leerDashboard`: totales, anterior, lo de hoy, metas y, según la vista, Online/Tienda/pedidos. */
  lectura: LecturaDashboard;
  horario: BusinessHours;
  /** Presupuestos y carritos sin enviar a SAINT, al precio de hoy. No llega en «En tienda». */
  ventasActivas?: Bloque<PanelVentasActivas>;
  /** Conversaciones del período (conversión por persona). `recortado` = el rango pasó el tope de 92 días. No llega en «En tienda». */
  conversaciones?: BloqueConTope<PanelConversaciones>;
}

type HojaId = "activas" | "conversion";

/** Un bloque que la página no leyó: se avisa en su sitio en vez de lanzar. */
function ausente<T>(): Bloque<T> {
  return { ok: false, motivo: "error", detalle: "Esta vista no recibió sus datos. Reintenta." };
}

function ausenteConTope(): BloqueConTope<PanelConversaciones> {
  return { ...ausente<PanelConversaciones>(), recortado: false };
}

/** Una celda del bento: lleva su lugar en la grilla y su turno de entrada (`--i`, escalonado). */
function Celda({
  ancho,
  indice,
  facturado = false,
  children,
}: {
  ancho: string;
  indice: number;
  /** La celda habla de lo facturado: puede decir «venta», «facturado» y «meta» (`sin-palabra-venta.test.tsx` barre el resto). */
  facturado?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`${ancho} pd-celda${facturado ? " pd-celda--facturado" : ""}`} style={{ "--i": indice } as CSSProperties}>
      {children}
    </div>
  );
}

export function DashboardView(props: DashboardViewProps) {
  const { periodo, vista, ahora, lectura, horario } = props;
  const ventasActivas = props.ventasActivas ?? ausente<PanelVentasActivas>();
  const conversaciones = props.conversaciones ?? ausenteConTope();
  const [hoja, setHoja] = useState<HojaId | null>(null);
  const cerrar = () => setHoja(null);

  const enTienda = vista === "tienda";
  const resuelto = lectura.periodo;
  const anteriorDato = lectura.anterior?.ok ? lectura.anterior.dato : null;
  const contra = textoContra(resuelto);

  /** El módulo (o el total) de la vista y su anterior; en Online/Tienda sin variación antes del 3/12/2026 (V6). */
  function comparado(t: FacturadoTotales) {
    const comparable = comparaPorModulo(resuelto, t, anteriorDato);
    return {
      resumen: vista === "resumen" ? t.total : t.modulos[vista],
      anterior: vista === "resumen" ? (anteriorDato?.total ?? null) : comparable ? (anteriorDato?.modulos[vista] ?? null) : null,
      sinVariacion: vista !== "resumen" && !comparable,
    };
  }

  const tienda = lectura.tienda ?? ausente<NonNullable<LecturaDashboard["tienda"]> extends Bloque<infer T> ? T : never>();
  const online = lectura.online ?? ausente<NonNullable<LecturaDashboard["online"]> extends Bloque<infer T> ? T : never>();

  return (
    <PanelMarco
      panel="dashboard"
      titulo="Dashboard"
      ahora={ahora}
      controles={
        <>
          <ControlVista vista={vista} />
          <ControlPeriodo periodo={periodo} />
        </>
      }
    >
      <div className="pn-bento pd">
        {/* Fila 1: lo de hoy y lo del período. */}
        <Celda ancho="pn-c7" indice={0} facturado>
          <PanelBloque bloque={lectura.deHoy} nombre="Facturado hoy">
            {(deHoy) => <HoyFacturado vista={vista} deHoy={deHoy} metas={lectura.metas} horario={horario} ahora={ahora} />}
          </PanelBloque>
        </Celda>
        <Celda ancho="pn-c5" indice={1} facturado>
          <PanelBloque bloque={lectura.totales} nombre="Facturado en SAINT">
            {(t) => (
              <FacturadoPeriodo
                vista={vista}
                periodo={resuelto}
                totales={t}
                anterior={anteriorDato}
                online={lectura.online}
                tienda={lectura.tienda}
              />
            )}
          </PanelBloque>
        </Celda>

        {/* Fila 2: cuatro tarjetas. */}
        <Celda ancho="pn-c3" indice={2} facturado>
          <PanelBloque bloque={lectura.totales} nombre="Ticket promedio">
            {(t) => <TarjetaTicket {...comparado(t)} contra={contra} />}
          </PanelBloque>
        </Celda>
        <Celda ancho="pn-c3" indice={3} facturado>
          <PanelBloque bloque={lectura.totales} nombre="Facturas">
            {(t) => <TarjetaFacturas {...comparado(t)} contra={contra} />}
          </PanelBloque>
        </Celda>
        {enTienda ? (
          <>
            <Celda ancho="pn-c3" indice={4} facturado>
              <TarjetaCajaTop tienda={tienda} />
            </Celda>
            <Celda ancho="pn-c3" indice={5} facturado>
              <TarjetaHoraPico tienda={lectura.tienda} />
            </Celda>
          </>
        ) : (
          <>
            <Celda ancho="pn-c3" indice={4}>
              <TarjetaPedidosSinFacturar pedidos={lectura.pedidos} periodo={resuelto} />
            </Celda>
            <Celda ancho="pn-c3" indice={5}>
              <PanelBloque bloque={conversaciones} nombre="Tasa de conversión">
                {(dato) => <KpiConversion conversaciones={dato} recortado={conversaciones.recortado} onAbrir={() => setHoja("conversion")} />}
              </PanelBloque>
            </Celda>
          </>
        )}

        {/* Fila 3: el tiempo. Con «hoy» ya está en «Facturado hoy». */}
        {resuelto.periodo !== "hoy" && lectura.totales.ok && (
          <Celda ancho="pn-c12" indice={6} facturado>
            <TarjetaPanel titulo="Facturado en el tiempo" className="pn-c12">
              <GraficoVentas
                serie={lectura.totales.dato.serie}
                grano={lectura.totales.dato.grano}
                modulo={vista === "resumen" ? "todos" : vista}
              />
            </TarjetaPanel>
          </Celda>
        )}

        {/* Fila 4: quién facturó. */}
        <h2 className="vs-subtitulo pn-c12">Quién facturó</h2>
        {vista === "resumen" && (
          <>
            <Celda ancho="pn-c6" indice={7} facturado>
              <PanelBloque bloque={online} nombre="Pedidos del CRM por asesor">
                {(d) => (
                  <TarjetaPanel titulo="Pedidos del CRM por asesor" eyebrow="Por usuario del CRM" className="pn-c6">
                    <RankingPersonas
                      titulo="Pedidos del CRM por asesor"
                      etiquetaNombre="Asesor"
                      etiquetaMonto="Facturado"
                      filas={d.porAsesor}
                      sinAsignar={d.crmSinAsignar}
                    />
                  </TarjetaPanel>
                )}
              </PanelBloque>
            </Celda>
            <Celda ancho="pn-c6" indice={8} facturado>
              <PanelBloque bloque={tienda} nombre="En tienda, por cajero">
                {(d) => (
                  <TarjetaPanel titulo="En tienda, por cajero" eyebrow="Mostrador" className="pn-c6">
                    <RankingPersonas titulo="En tienda, por cajero" etiquetaNombre="Cajero" etiquetaMonto="Facturado" filas={d.porCajero} />
                    <p className="vs-pie">Lo facturado directo en SAINT por asesores está en Online.</p>
                  </TarjetaPanel>
                )}
              </PanelBloque>
            </Celda>
          </>
        )}
        {vista === "online" && (
          <>
            <Celda ancho="pn-c6" indice={7} facturado>
              <PanelBloque bloque={online} nombre="Pedidos del CRM por asesor">
                {(d) => (
                  <TarjetaPanel
                    titulo="Pedidos del CRM por asesor"
                    className="pn-c6"
                    acciones={
                      <BotonCsv
                        archivo={nombreArchivoCsv("asesores y directos", resuelto.desde, resuelto.hasta)}
                        generar={() =>
                          aCsv(COLUMNAS_CSV_PERSONAS, [
                            ...filasCsv("Pedido del CRM", d.porAsesor),
                            ...filasCsv("Facturado directo en SAINT", d.directoPorUsuario),
                          ])
                        }
                      />
                    }
                  >
                    <RankingPersonas
                      titulo="Pedidos del CRM por asesor"
                      etiquetaNombre="Asesor"
                      etiquetaMonto="Facturado"
                      filas={d.porAsesor}
                      sinAsignar={d.crmSinAsignar}
                    />
                    {/* C2 (3/12/2026): `por_asesor` suma facturas brutas y el total del CRM viene neto de
                        devoluciones; estas caen en «Sin asignar», que puede quedar negativo. */}
                    <p className="vs-pie">Por asesor no se descuentan las devoluciones; se restan en «Sin asignar».</p>
                  </TarjetaPanel>
                )}
              </PanelBloque>
            </Celda>
            <Celda ancho="pn-c6" indice={8} facturado>
              <PanelBloque bloque={online} nombre="Facturado directo en SAINT">
                {(d) => (
                  <TarjetaPanel titulo="Facturado directo en SAINT" eyebrow="Por usuario de SAINT, aparte de los pedidos del CRM" className="pn-c6">
                    <RankingPersonas
                      titulo="Facturado directo en SAINT"
                      etiquetaNombre="Usuario de SAINT"
                      etiquetaMonto="Facturado"
                      filas={d.directoPorUsuario}
                    />
                  </TarjetaPanel>
                )}
              </PanelBloque>
            </Celda>
          </>
        )}
        {enTienda && (
          <>
            <Celda ancho="pn-c6" indice={7} facturado>
              <PanelBloque bloque={tienda} nombre="Por caja">
                {(d) => (
                  <TarjetaPanel
                    titulo="Por caja"
                    className="pn-c6"
                    acciones={
                      <BotonCsv
                        archivo={nombreArchivoCsv("cajas y cajeros", resuelto.desde, resuelto.hasta)}
                        generar={() => aCsv(COLUMNAS_CSV_PERSONAS, [...filasCsv("Caja", d.porCaja), ...filasCsv("Cajero", d.porCajero)])}
                      />
                    }
                  >
                    <RankingPersonas titulo="Por caja" etiquetaNombre="Caja" etiquetaMonto="Facturado" filas={d.porCaja} />
                  </TarjetaPanel>
                )}
              </PanelBloque>
            </Celda>
            <Celda ancho="pn-c6" indice={8} facturado>
              <PanelBloque bloque={tienda} nombre="Por cajero">
                {(d) => (
                  <TarjetaPanel titulo="Por cajero" className="pn-c6">
                    <RankingPersonas titulo="Por cajero" etiquetaNombre="Cajero" etiquetaMonto="Facturado" filas={d.porCajero} />
                  </TarjetaPanel>
                )}
              </PanelBloque>
            </Celda>
          </>
        )}

        {/* Fila 5: lo que pasa por el CRM y todavía no se factura. La caja no pasa por el CRM. */}
        {!enTienda && (
          <>
            <h2 className="vs-subtitulo pn-c12">En curso</h2>
            <Celda ancho="pn-c4" indice={9}>
              <PanelBloque bloque={ventasActivas} nombre="Ventas activas">
                {(dato) => <KpiVentasActivas datos={dato} vista={vista} ahora={ahora} onAbrir={() => setHoja("activas")} />}
              </PanelBloque>
            </Celda>
            <Celda ancho="pn-c8" indice={10}>
              <PanelBloque bloque={ventasActivas} nombre="Lo más viejo sin procesar">
                {(dato) => <LoMasViejo datos={dato} vista={vista} ahora={ahora} onVerTodas={() => setHoja("activas")} />}
              </PanelBloque>
            </Celda>
            <Celda ancho="pn-c12" indice={11}>
              <PanelBloque bloque={conversaciones} nombre="Conversión por persona">
                {(dato) => <ConversionPorPersona conversaciones={dato} vista={vista} recortado={conversaciones.recortado} />}
              </PanelBloque>
            </Celda>
          </>
        )}
      </div>

      <p className="vs-pie">Montos sin IVA, a la tasa interna de SAINT en dólares.</p>
      <p className="vs-pie">{AVISO_ANULADAS}</p>

      {!enTienda && ventasActivas.ok && (
        <HojaVentasActivas abierta={hoja === "activas"} onCerrar={cerrar} datos={ventasActivas.dato} vista={vista} ahora={ahora} />
      )}
      {!enTienda && conversaciones.ok && (
        <HojaConversion abierta={hoja === "conversion"} onCerrar={cerrar} conversaciones={conversaciones.dato} />
      )}
    </PanelMarco>
  );
}
