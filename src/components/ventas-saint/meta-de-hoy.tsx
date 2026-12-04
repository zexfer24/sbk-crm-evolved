import type { ReactNode } from "react";
import { PanelBloque } from "@/components/paneles/panel-marco";
import type { BusinessHours } from "@/lib/business-hours";
import type { Bloque } from "@/lib/paneles-data";
import type { MetaVenta } from "@/lib/paneles/parse";
import { diaAbierto, metaDiariaDelDia, porcentaje } from "@/lib/paneles/rendimiento";
import { formatoDivisa } from "@/lib/ventas-saint/moneda";
import { INICIO_COMPARACION_POR_MODULO, type PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoTotales, PuntoSerie } from "@/lib/ventas-saint/tipos";
import { CalendarioMetas } from "./calendario-metas";
import { MetaEditor } from "./meta-editor";
import { formatoEntero, sinCorte } from "./variacion";
import "./metas.css";

/**
 * La meta de hoy y su calendario en «Ventas SAINT» (V-T8b, 3/12/2026): se miden contra lo
 * FACTURADO en divisa (plan V8), no contra lo enviado a SAINT. Lo facturado de cada día sale
 * del punto de la serie de los últimos 45 días que lee la página (`recientes`); esa lectura
 * es APARTE de la del período elegido, así que la meta de hoy no cambia con «30 días».
 *
 * De dónde sale el valor de un día (`facturadoDelDia`, la única función que lo decide):
 * - Resumen = la suma de los TRES módulos, «por clasificar» incluido; si alguno es `null`
 *   el día es `null` (una suma parcial parecería verdad).
 * - Online y Tienda = su módulo, y `null` en los días anteriores al 3/12/2026 (V6: antes de
 *   esa fecha un pedido del CRM cobrado en caja contaría como Tienda).
 * - `null` es «la base no lo dio»: se pinta «—», nunca 0. Un 0 de verdad sí es un día sin venta.
 */

/**
 * ÚNICO sitio donde se elige si la divisa de la serie trae IVA. CONFIRMADO el 3/12/2026 (VPS):
 * SAINT entrega la divisa (`divisa_neto`, `venta_divisa`) como `total / 1200` —su tasa interna,
 * no la BCV—, es decir CON IVA; pero la base ya se lo quita antes de entregarla
 * (`facturado_divisa_sin_iva`, migración 20261203010000: `divisa * base / total`, que también
 * cubre los documentos sin IVA). Por eso la serie llega SIN IVA y esto se queda en `false`: con
 * `true` cada monto se dividiría entre `1 + TASA_IVA` DOS veces. La meta se guarda «en divisa,
 * sin IVA», así que comparar lo recibido tal cual es lo correcto.
 */
export const DIVISA_DE_LA_SERIE_INCLUYE_IVA: boolean = false;
const TASA_IVA = 0.16;

function sinIva(monto: number): number {
  return DIVISA_DE_LA_SERIE_INCLUYE_IVA ? Math.round((monto / (1 + TASA_IVA)) * 100) / 100 : monto;
}

export type CanalMeta = "resumen" | "online" | "tienda";

/** Lo facturado en divisa de un día de la serie; `null` si no hay dato (ver la cabecera). */
export function facturadoDelDia(punto: PuntoSerie | undefined, canal: CanalMeta): number | null {
  if (punto === undefined) return null;
  if (canal === "resumen") {
    const { online, tienda, por_clasificar } = punto.divisa;
    if (online === null || tienda === null || por_clasificar === null) return null;
    return sinIva(online) + sinIva(tienda) + sinIva(por_clasificar);
  }
  if (punto.clave < INICIO_COMPARACION_POR_MODULO) return null;
  const monto = punto.divisa[canal];
  return monto === null ? null : sinIva(monto);
}

const CLAVE_DE_DIA = /^\d{4}-\d{2}-\d{2}$/;

/** Un valor por cada día de la serie (también los de 0), listo para `CalendarioMetas`. Una serie que no es por día no sirve: no inventa días. */
export function diasFacturados(totales: FacturadoTotales, canal: CanalMeta): { dia: string; valor: number | null }[] {
  if (totales.grano !== "dia") return [];
  return totales.serie.filter((p) => CLAVE_DE_DIA.test(p.clave)).map((p) => ({ dia: p.clave, valor: facturadoDelDia(p, canal) }));
}

/** Lo facturado HOY; `null` si la serie no trae el día de hoy. */
export function facturadoDeHoy(totales: FacturadoTotales, canal: CanalMeta, hoy: string): number | null {
  if (totales.grano !== "dia") return null;
  return facturadoDelDia(totales.serie.find((p) => p.clave === hoy), canal);
}

/** Todos los días abiertos: sirve para leer la meta VIGENTE de un canal aunque hoy sea domingo (el editor la muestra igual). */
export const SIEMPRE_ABIERTO: BusinessHours = {
  mon: [["00:00", "23:59"]],
  tue: [["00:00", "23:59"]],
  wed: [["00:00", "23:59"]],
  thu: [["00:00", "23:59"]],
  fri: [["00:00", "23:59"]],
  sat: [["00:00", "23:59"]],
  sun: [["00:00", "23:59"]],
};

const NOMBRE_DE_CANAL: Record<CanalMeta, string> = { resumen: "Resumen", online: "Online", tienda: "Tienda" };

/** Todo lo que necesitan la meta de hoy y el calendario; la página lo lee solo para gerencia. */
export interface ContextoMetas {
  metas: Bloque<MetaVenta[]>;
  /** Los últimos 45 días terminando hoy (`fetchTotales`): de ahí sale lo facturado de cada día. */
  recientes: Bloque<FacturadoTotales>;
  horario: BusinessHours;
  /** `YYYY-MM-DD` de hoy en Caracas. */
  hoy: string;
}

/**
 * «Meta de hoy: $ X de $ Y», el porcentaje, una barra accesible y «Faltan $ Z» o «Cumplida».
 * `facturado` `null` es «—» (sin porcentaje ni barra); sin meta, «Sin meta definida»; un día
 * cerrado no tiene meta. Siempre es HOY.
 */
export function MetaDeHoy({
  canal,
  facturado,
  meta,
  abierto,
}: {
  canal: CanalMeta;
  facturado: number | null;
  meta: number | null;
  abierto: boolean;
}) {
  if (!abierto) {
    return (
      <section className="vm-hoy" aria-label="Meta de hoy" data-canal={canal}>
        <p className="vm-hoy__linea">Hoy la tienda está cerrada: no hay meta</p>
        {facturado !== null && <p className="vm-hoy__detalle lm-num">{`Facturado hoy: ${formatoDivisa(facturado)}`}</p>}
      </section>
    );
  }

  if (meta === null) {
    return (
      <section className="vm-hoy" aria-label="Meta de hoy" data-canal={canal}>
        <p className="vm-hoy__linea">Sin meta definida</p>
        {facturado !== null && <p className="vm-hoy__detalle lm-num">{`Facturado hoy: ${formatoDivisa(facturado)}`}</p>}
      </section>
    );
  }

  const pct = porcentaje(facturado, meta);
  const avance = pct === null ? 0 : Math.min(100, Math.max(0, Math.round(pct)));
  return (
    <section className="vm-hoy" aria-label="Meta de hoy" data-canal={canal}>
      <div className="vm-hoy__cab">
        <p className="vm-hoy__linea lm-num">{`Meta de hoy: ${sinCorte(formatoDivisa(facturado))} de ${sinCorte(formatoDivisa(meta))}`}</p>
        {pct !== null && <p className="vm-hoy__pct lm-num">{`${formatoEntero(Math.round(pct))} %`}</p>}
      </div>
      {facturado !== null && (
        <>
          <div
            className="vm-hoy__barra"
            role="progressbar"
            aria-label={`Avance de la meta de hoy (${NOMBRE_DE_CANAL[canal]})`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={avance}
          >
            <span className="vm-hoy__relleno" style={{ width: `${avance}%` }} />
          </div>
          <p className="vm-hoy__detalle lm-num">{facturado >= meta ? "Cumplida" : `Faltan ${sinCorte(formatoDivisa(meta - facturado))}`}</p>
        </>
      )}
    </section>
  );
}

/** La meta vigente de un canal HOY, la haya o no (el editor la muestra aunque la tienda esté cerrada). */
function metaVigente(metas: MetaVenta[], canal: "online" | "tienda", hoy: string): number | null {
  return metaDiariaDelDia(metas, canal, hoy, SIEMPRE_ABIERTO);
}

function Editor({ canal, metas, hoy }: { canal: CanalMeta; metas: MetaVenta[]; hoy: string }): ReactNode {
  if (canal !== "resumen") return <MetaEditor canal={canal} metaActual={metaVigente(metas, canal, hoy)} />;
  const cifra = (c: "online" | "tienda") => {
    const m = metaVigente(metas, c, hoy);
    return m === null ? "sin meta" : sinCorte(formatoDivisa(m));
  };
  return (
    <p className="vm-hoy__suma">
      La meta es la suma de Online y Tienda. <span className="lm-num">{`Online: ${cifra("online")}`}</span> ·{" "}
      <span className="lm-num">{`Tienda: ${cifra("tienda")}`}</span>
    </p>
  );
}

/**
 * La meta de hoy de una pestaña, con su editor (Online y Tienda) o la explicación de la suma
 * (Resumen). Las metas y la serie degradan por separado con `PanelBloque`: si cae la serie, el
 * editor sigue; si caen las metas, no hay ni meta ni editor que mostrar.
 */
export function BloqueMetaDeHoy({
  canal,
  contexto,
  periodo,
}: {
  canal: CanalMeta;
  contexto: ContextoMetas;
  periodo: PeriodoResuelto;
}) {
  const { metas, recientes, horario, hoy } = contexto;
  return (
    <PanelBloque bloque={metas} nombre="Metas diarias">
      {(m) => (
        <div className="vm-hoy-bloque">
          <PanelBloque bloque={recientes} nombre="Facturado de los últimos días">
            {(t) => (
              <>
                <MetaDeHoy
                  canal={canal}
                  facturado={facturadoDeHoy(t, canal, hoy)}
                  meta={metaDiariaDelDia(m, canal, hoy, horario)}
                  abierto={diaAbierto(hoy, horario)}
                />
                {periodo.periodo !== "hoy" && (
                  <p className="vm-hoy__nota">La meta es siempre la de hoy, aunque el período elegido sea otro.</p>
                )}
              </>
            )}
          </PanelBloque>
          <Editor canal={canal} metas={m} hoy={hoy} />
        </div>
      )}
    </PanelBloque>
  );
}

/** El calendario de cumplimiento (últimos 30 días hábiles) de una pestaña, al final de ella. */
export function BloqueCalendario({ canal, contexto }: { canal: CanalMeta; contexto: ContextoMetas }) {
  const { metas, recientes, horario, hoy } = contexto;
  return (
    <PanelBloque bloque={metas} nombre="Metas diarias">
      {(m) => (
        <PanelBloque bloque={recientes} nombre="Facturado de los últimos días">
          {(t) => <CalendarioMetas dias={diasFacturados(t, canal)} metas={m} canal={canal} horario={horario} hoy={hoy} />}
        </PanelBloque>
      )}
    </PanelBloque>
  );
}
