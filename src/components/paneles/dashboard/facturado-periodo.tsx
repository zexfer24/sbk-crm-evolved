"use client";

import Link from "next/link";
import { PanelBloque } from "@/components/paneles/panel-marco";
import { AvisoComparacionPorModulo, ChipVariacion } from "@/components/ventas-saint/tarjetas";
import { comparaPorModulo, repartoModulos, sinCorte, textoContra, variacion } from "@/components/ventas-saint/variacion";
import type { Bloque } from "@/lib/paneles-data";
import type { Vista } from "@/lib/paneles/canal";
import { formatoBs, formatoDivisa } from "@/lib/ventas-saint/moneda";
import { PERIODOS_VENTAS, type PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoOnline, FacturadoTienda, FacturadoTotales, VentaPorNombre } from "@/lib/ventas-saint/tipos";
import "@/components/ventas-saint/ventas-saint.css";

/**
 * «Facturado en SAINT»: la tarjeta del PERÍODO del Dashboard (V-T15, 3/12/2026). Junto a «Facturado hoy» es todo
 * el dinero que el Dashboard mide; lo ENVIADO a SAINT dejó de medirse (queda solo la cuenta de «pedidos sin
 * facturar»). La cifra grande son los bolívares SIN IVA, con la divisa debajo y la variación contra el período
 * anterior; sin IVA, sin «Total» y sin la etiqueta «Venta sin IVA» —eso es de «Ventas SAINT»—.
 *
 * Debajo, el desglose de esa cifra con una barra apilada y una lista (nombre, porcentaje, bolívares y divisa):
 * - Resumen: Online, En tienda y «Por clasificar» (siempre visible, también en 0: una venta sin módulo que se
 *   esconde es una venta que nadie revisa). Online y En tienda son enlaces que cambian de vista conservando el
 *   período.
 * - Online: los pedidos del CRM contra lo facturado directo en SAINT.
 * - En tienda: las cajas, hasta cinco y el resto sumado en «Otras».
 * Con una parte negativa o sin dato, o un total ≤ 0, no hay porcentajes ni barra: un porcentaje sobre una suma
 * que no es verdad sería peor que ninguno.
 *
 * V6: antes del 3/12/2026 Online y Tienda no se comparan (un pedido del CRM cobrado en caja contaría como
 * Tienda) y el desglose por módulo tampoco es de fiar; el aviso sale UNA vez, aquí, para toda la página.
 */

interface Parte {
  id: string;
  nombre: string;
  base: number | null;
  divisa: number | null;
  color: string;
  /** Solo las filas que llevan a otra vista del Dashboard. */
  href?: string;
}

const MAX_CAJAS = 5;
const COLOR_ONLINE = "var(--pn-online)";
const COLOR_TIENDA = "var(--pn-tienda)";
const COLOR_GRIS = "var(--pn-previa)";

/** Un tono más claro del mismo color, para distinguir partes de una misma familia en la barra. */
function tono(color: string, pasos: number): string {
  return pasos <= 0 ? color : `color-mix(in srgb, ${color} ${Math.max(35, 100 - pasos * 14)}%, var(--lm-surface))`;
}

/** Los porcentajes de las partes, o `null` si alguna no tiene dato o es negativa, o si la suma no es positiva. */
function repartir(partes: Parte[]): Record<string, number> | null {
  const bases = partes.map((p) => p.base);
  if (bases.some((b) => b === null || !Number.isFinite(b) || b < 0)) return null;
  const suma = (bases as number[]).reduce((s, b) => s + b, 0);
  if (!(suma > 0)) return null;
  return Object.fromEntries(partes.map((p) => [p.id, Math.round(((p.base as number) / suma) * 100)]));
}

function sumaODesconocida(valores: (number | null)[]): number | null {
  return valores.some((v) => v === null) ? null : (valores as number[]).reduce((s, v) => s + v, 0);
}

function deCajas(cajas: VentaPorNombre[]): Parte[] {
  const ordenadas = [...cajas].sort((a, b) => b.base - a.base);
  const partes: Parte[] = ordenadas
    .slice(0, MAX_CAJAS)
    .map((c, i) => ({ id: c.id, nombre: c.nombre, base: c.base, divisa: c.divisa, color: tono(COLOR_TIENDA, i) }));
  const resto = ordenadas.slice(MAX_CAJAS);
  if (resto.length > 0) {
    partes.push({
      id: "__otras__",
      nombre: "Otras",
      base: resto.reduce((s, c) => s + c.base, 0),
      divisa: sumaODesconocida(resto.map((c) => c.divisa)),
      color: COLOR_GRIS,
    });
  }
  return partes;
}

function Desglose({ partes, etiqueta, vacio }: { partes: Parte[]; etiqueta: string; vacio?: string }) {
  if (partes.length === 0) return <p className="pn-vacio">{vacio}</p>;
  const porcentajes = repartir(partes);
  const resumen = porcentajes ? `${etiqueta}: ${partes.map((p) => `${p.nombre} ${porcentajes[p.id]} %`).join(", ")}.` : "";
  return (
    <div className="pd-desglose-periodo">
      {porcentajes && (
        <div className="pn-apilada vs-reparto" role="img" aria-label={resumen}>
          {partes
            .filter((p) => (p.base ?? 0) > 0)
            .map((p) => (
              <span key={p.id} className="pn-apilada__seg" style={{ width: `${porcentajes[p.id]}%`, background: p.color }} />
            ))}
        </div>
      )}
      <ul className="vs-reparto-lista" aria-label={etiqueta}>
        {partes.map((p) => (
          <li key={p.id}>
            <i className="pn-leyenda__sw" style={{ background: p.color }} aria-hidden="true" />
            {p.href ? (
              <Link className="pd-desglose-periodo__nombre" href={p.href}>
                {p.nombre}
              </Link>
            ) : (
              <span className="pd-desglose-periodo__nombre">{p.nombre}</span>
            )}
            {porcentajes && <b className="lm-num">{`${porcentajes[p.id]} %`}</b>}
            <span className="lm-num vs-reparto-monto">
              {sinCorte(formatoBs(p.base))}
              <small className="vs-divisa-fila">{sinCorte(formatoDivisa(p.divisa))}</small>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Un bloque que la página no leyó: se avisa en su sitio en vez de lanzar. */
function ausente<T>(): Bloque<T> {
  return { ok: false, motivo: "error", detalle: "Esta vista no recibió sus datos. Reintenta." };
}

function partesDelResumen(totales: FacturadoTotales, periodo: PeriodoResuelto): Parte[] {
  const { partes } = repartoModulos(totales);
  const dePanel = (vista: "online" | "tienda") => `/panel?periodo=${periodo.periodo}&vista=${vista}`;
  return [
    { id: "online", nombre: "Online", base: partes[0].base, divisa: totales.modulos.online.divisa, color: COLOR_ONLINE, href: dePanel("online") },
    { id: "tienda", nombre: "En tienda", base: partes[1].base, divisa: totales.modulos.tienda.divisa, color: COLOR_TIENDA, href: dePanel("tienda") },
    { id: "por_clasificar", nombre: "Por clasificar", base: partes[2].base, divisa: totales.modulos.por_clasificar.divisa, color: COLOR_GRIS },
  ];
}

export function FacturadoPeriodo({
  vista,
  periodo,
  totales,
  anterior,
  online,
  tienda,
}: {
  vista: Vista;
  periodo: PeriodoResuelto;
  totales: FacturadoTotales;
  /** El mismo período anterior ya leído; `null` si no se pudo pedir. */
  anterior: FacturadoTotales | null;
  /** Solo Resumen y Online. */
  online?: Bloque<FacturadoOnline>;
  /** Solo En tienda (y Resumen, que no la usa). */
  tienda?: Bloque<FacturadoTienda>;
}) {
  const comparable = comparaPorModulo(periodo, totales, anterior);
  const resumen = vista === "resumen" ? totales.total : totales.modulos[vista];
  const previo = vista === "resumen" ? (anterior?.total ?? null) : (anterior?.modulos[vista] ?? null);
  // V6: Online y Tienda no se comparan hacia atrás del 3/12/2026; el total sí.
  const sinVariacion = vista !== "resumen" && !comparable;
  const etiquetaPeriodo = PERIODOS_VENTAS.find((p) => p.id === periodo.periodo)?.etiqueta ?? "";

  return (
    <section aria-label="Facturado en SAINT" className="pn-card pn-card--panel pd-facturado-periodo">
      <div className="pn-card__cab">
        <div>
          <p className="pn-eyebrow">{etiquetaPeriodo}</p>
          <h2 className="pn-card__titulo">Facturado en SAINT</h2>
        </div>
      </div>

      <div className="pd-facturado-periodo__cifra">
        <span className="pn-kpi__cifra vs-cifra">{sinCorte(formatoBs(resumen.base))}</span>
        <p className="pn-kpi__sub vs-divisa">{sinCorte(formatoDivisa(resumen.divisa))}</p>
        {!sinVariacion && <ChipVariacion valor={variacion(resumen.base, previo?.base ?? null)} contra={textoContra(periodo)} />}
      </div>

      {vista === "resumen" && <Desglose partes={partesDelResumen(totales, periodo)} etiqueta="Reparto de lo facturado" />}
      {vista === "online" && (
        <PanelBloque bloque={online ?? ausente<FacturadoOnline>()} nombre="Facturado en Online">
          {(o) => (
            <Desglose
              etiqueta="Reparto de lo facturado en Online"
              partes={[
                { id: "crm", nombre: "Pedidos del CRM", base: o.crm.base, divisa: o.crm.divisa, color: COLOR_ONLINE },
                { id: "directo", nombre: "Directo en SAINT", base: o.directo.base, divisa: o.directo.divisa, color: tono(COLOR_ONLINE, 4) },
              ]}
            />
          )}
        </PanelBloque>
      )}
      {vista === "tienda" && (
        <PanelBloque bloque={tienda ?? ausente<FacturadoTienda>()} nombre="Facturado en la tienda">
          {(t) => (
            <Desglose etiqueta="Reparto de lo facturado por caja" partes={deCajas(t.porCaja)} vacio="Sin facturas de caja en este período." />
          )}
        </PanelBloque>
      )}

      {!comparable && <AvisoComparacionPorModulo />}

      <p className="pd-facturado-periodo__enlace">
        <Link href={`/ventas-saint?periodo=${periodo.periodo}&vista=${vista}`}>Ver todo en Ventas SAINT</Link>
      </p>
    </section>
  );
}
