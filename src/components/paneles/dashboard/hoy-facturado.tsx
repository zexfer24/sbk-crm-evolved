"use client";

import type { BusinessHours } from "@/lib/business-hours";
import type { Bloque } from "@/lib/paneles-data";
import { VISTAS_DEL_SELECTOR, type Vista } from "@/lib/paneles/canal";
import type { MetaVenta } from "@/lib/paneles/parse";
import { metaDiariaDelDia, porcentaje } from "@/lib/paneles/rendimiento";
import { todayKey } from "@/lib/sales-day";
import { formatoDivisa } from "@/lib/ventas-saint/moneda";
import { acumuladoFacturadoPorHora, metaAcumuladaPorHora } from "@/lib/ventas-saint/ritmo";
import type { FacturadoTotales } from "@/lib/ventas-saint/tipos";
import { formatoUsd } from "@/components/paneles/panel-marco";
import { horaEnteraDeCaracas, proximaApertura, ventanaDeHoy } from "@/components/paneles/dashboard/calculos";
import { Cifra } from "@/components/paneles/dashboard/cifra";
import { GraficoRitmo } from "@/components/paneles/dashboard/grafico-ritmo";
import { SIEMPRE_ABIERTO } from "@/components/ventas-saint/meta-de-hoy";
import { MetaEditor } from "@/components/ventas-saint/meta-editor";
import { formatoEntero, sinCorte } from "@/components/ventas-saint/variacion";

/**
 * «Facturado hoy»: la tarjeta héroe oscura del Dashboard, la ÚNICA de la página (V-T15, 3/12/2026, plan
 * «Ventas SAINT»). Reemplaza a dos tarjetas que medían cosas distintas: la meta de lo facturado (`FacturadoSaint`,
 * V-T13) y «Enviado hoy a SAINT» con su gráfica (`TarjetaRendimiento`, 13/11/2026). El operador pidió una sola
 * medición de dinero —la facturada— y que la meta y la gráfica fueran la misma tarjeta: «Enviado a SAINT no
 * tiene lógica si ya se sabe exactamente quién factura».
 *
 * - La cifra grande es lo facturado HOY de la vista, en divisa (la unidad de la meta). Llega de `deHoy`, la
 *   lectura de un solo día de `facturado_totales`, cuya serie es por HORA y trae la divisa por módulo.
 * - Debajo, «de $ X de meta», el porcentaje, la barra (la ÚNICA `progressbar` de la página) y «Faltan $ Y» o
 *   «Meta cumplida». Sin meta, «Sin meta definida» y nada más; con las metas caídas, solo esa parte avisa.
 * - La gráfica es el acumulado real por hora contra la meta lineal entre la apertura y el cierre
 *   (`acumuladoFacturadoPorHora`, `metaAcumuladaPorHora`). Si algún punto de la serie no trae la divisa de la
 *   vista, no se inventa una línea: «El detalle por hora no está disponible.» y la cifra sigue.
 * - Un día en que la tienda no abre dice cuándo abre; si aun así se facturó algo, lo nombra.
 * - La meta de Online y de En tienda se edita desde el pie (`MetaEditor`, que se mudó de «Ventas SAINT»); la del
 *   Resumen es la suma de las dos y no se escribe.
 *
 * Los montos salen de `formatoDivisa`. En online/tienda no se aplica la regla V6 (que antes del 3/12/2026 no
 * separa los módulos): «hoy» ya no puede ser anterior a esa fecha en producción.
 */

const NOMBRE_DE_VISTA: Record<Vista, string> = { resumen: "Resumen", online: "Online", tienda: "Tienda" };

/** Lo facturado hoy en divisa para la vista: Resumen es el total (los tres módulos), el resto su módulo. */
function facturadoDeLaVista(t: FacturadoTotales, vista: Vista): number | null {
  return vista === "resumen" ? t.total.divisa : t.modulos[vista].divisa;
}

/** La meta VIGENTE hoy de un canal, la haya o no el día abierto: el editor la muestra siempre. */
function metaVigente(metas: MetaVenta[], canal: "online" | "tienda", hoy: string): number | null {
  return metaDiariaDelDia(metas, canal, hoy, SIEMPRE_ABIERTO);
}

function PieDeLaMeta({ vista, metas, hoy }: { vista: Vista; metas: Bloque<MetaVenta[]>; hoy: string }) {
  if (!metas.ok) {
    return <p className="pd-hero__aviso">{`La meta no está disponible: ${metas.detalle}`}</p>;
  }
  if (vista === "resumen") {
    const cifra = (canal: "online" | "tienda") => {
      const m = metaVigente(metas.dato, canal, hoy);
      return m === null ? "sin meta" : sinCorte(formatoDivisa(m));
    };
    return <p className="pd-hero__suma lm-num">{`Online ${cifra("online")} + En tienda ${cifra("tienda")}`}</p>;
  }
  return (
    <div className="pd-hero__meta">
      <MetaEditor canal={vista} metaActual={metaVigente(metas.dato, vista, hoy)} />
    </div>
  );
}

export function HoyFacturado({
  vista,
  deHoy,
  metas,
  horario,
  ahora,
}: {
  vista: Vista;
  /** Lo facturado hoy (grano `hora`). Si el período elegido ES hoy, es el mismo bloque que los totales. */
  deHoy: FacturadoTotales;
  metas: Bloque<MetaVenta[]>;
  horario: BusinessHours;
  /** El instante de la lectura: «hoy» y la hora actual son los de Caracas en ese instante. */
  ahora: Date;
}) {
  const hoy = todayKey(ahora);
  const ventana = ventanaDeHoy(horario, ahora);
  const abre = ventana !== null;
  const facturado = facturadoDeLaVista(deHoy, vista);
  const meta = metas.ok ? metaDiariaDelDia(metas.dato, vista, hoy, horario) : null;
  const etiquetaVista = VISTAS_DEL_SELECTOR.find((v) => v.id === vista)?.etiqueta ?? "";

  const pct = porcentaje(facturado, meta);
  const avance = pct === null ? 0 : Math.min(100, Math.max(0, Math.round(pct)));

  const horaActual = horaEnteraDeCaracas(ahora);
  const real = acumuladoFacturadoPorHora(deHoy, vista, horaActual);
  // El eje del ritmo: del inicio de la atención al cierre (incluye una hora de gracia si se factura después).
  const desdeHora = ventana ? Math.floor(ventana.desde) : 0;
  const hastaHora = ventana ? Math.min(23, Math.ceil(ventana.hasta)) : 23;
  const metaPorHora = meta !== null && ventana ? metaAcumuladaPorHora(meta, ventana) : undefined;
  const apertura = abre ? null : proximaApertura(horario, ahora);

  return (
    <section aria-label="Facturado hoy" className="pn-card pn-card--panel pn-card--hero pd-hero">
      <div className="pn-card__cab">
        <div>
          <p className="pn-eyebrow">Hoy</p>
          <h2 className="pn-card__titulo">Facturado hoy</h2>
        </div>
        <span className="pn-chip">{etiquetaVista}</span>
      </div>

      {!abre ? (
        <div className="pd-cerrado">
          <p className="pd-cerrado__txt">Hoy la tienda no abre</p>
          {facturado !== null && facturado > 0 && (
            <p className="pn-subtitulo">{`Aun así se facturaron ${formatoDivisa(facturado)}.`}</p>
          )}
          <dl className="pd-cerrado__datos">
            <div>
              <dt className="pn-eyebrow">Próxima apertura</dt>
              <dd>{apertura ? `${apertura.etiqueta} a las ${apertura.hora}` : "—"}</dd>
            </div>
          </dl>
        </div>
      ) : (
        <>
          <div className="pd-hero__top">
            <div className="pd-hero__datos">
              <Cifra valor={facturado} formato={(n) => sinCorte(formatoDivisa(n))} className="pd-logrado" />
              {metas.ok && meta === null ? (
                <p className="pd-etq">Sin meta definida</p>
              ) : meta !== null ? (
                <div className="pd-meta__cab">
                  <p className="pd-etq lm-num">{`de ${sinCorte(formatoDivisa(meta))} de meta`}</p>
                  {pct !== null && <p className="pd-meta__pct lm-num">{`${formatoEntero(Math.round(pct))} %`}</p>}
                </div>
              ) : (
                <p className="pd-etq">facturado hoy</p>
              )}
            </div>
          </div>

          {meta !== null && facturado !== null && (
            <>
              <div
                className="pd-meta__barra"
                role="progressbar"
                aria-label={`Avance de la meta de hoy (${NOMBRE_DE_VISTA[vista]})`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={avance}
              >
                <span className="pd-meta__relleno" style={{ width: `${avance}%` }} />
              </div>
              <p className="pd-meta__detalle lm-num">
                {facturado >= meta ? "Meta cumplida" : `Faltan ${sinCorte(formatoDivisa(meta - facturado))}`}
              </p>
            </>
          )}

          <div className="pd-ritmo-bloque">
            <div className="pd-ritmo-bloque__tit">
              <span className="pn-eyebrow">Ritmo por hora</span>
              {real !== null && (
                <span className="pd-leyenda-ritmo">
                  <span className="pd-leyenda-ritmo__real">Facturado</span>
                  {metaPorHora && <span className="pd-leyenda-ritmo__meta">Meta</span>}
                </span>
              )}
            </div>
            {real === null ? (
              <p className="pd-hero__aviso">El detalle por hora no está disponible.</p>
            ) : (
              <GraficoRitmo
                real={real}
                meta={metaPorHora}
                desdeHora={desdeHora}
                hastaHora={hastaHora}
                horaActual={horaActual}
                ariaLabel={`Facturado por hora: llevas ${formatoUsd(real[real.length - 1] ?? 0)} facturados hoy`}
              />
            )}
          </div>
        </>
      )}

      <PieDeLaMeta vista={vista} metas={metas} hoy={hoy} />
    </section>
  );
}
