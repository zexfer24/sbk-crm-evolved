import { BarrasVerticales, type SerieGrafico } from "@/components/paneles/panel-graficos";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import type { FacturadoTotales, PuntoSerie } from "@/lib/ventas-saint/tipos";

/**
 * Gráficos de venta de «Ventas SAINT» (V-T6, 2/12/2026): barras apiladas Online / Tienda /
 * Por clasificar según el grano del período (hora, día o mes), y las 24 horas de la Tienda.
 * Admiten negativos (un día con más devoluciones que ventas cuelga bajo la línea). Cada uno
 * lleva su `aria-label` con las cifras principales: quien no ve el SVG recibe la conclusión.
 */

export type ModuloDelGrafico = "todos" | "online" | "tienda";

const MENOS = "−";

const SERIES: Record<"online" | "tienda" | "porClasificar", SerieGrafico> = {
  online: { id: "online", nombre: "Online", color: "var(--pn-online)" },
  tienda: { id: "tienda", nombre: "En tienda", color: "var(--pn-tienda)" },
  // Gris neutro: «Por clasificar» no es un canal, es lo que falta por asignar.
  porClasificar: { id: "por_clasificar", nombre: "Por clasificar", color: "var(--pn-previa)" },
};

function conMiles(entero: string): string {
  return entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** `12,5`, `2`, `1.250`: un decimal como máximo y sin «,0» sobrante. */
function numeroCorto(n: number): string {
  const redondeado = Math.round(n * 10) / 10;
  const [entero, decimal] = redondeado.toFixed(1).split(".");
  return decimal === "0" ? conMiles(entero) : `${conMiles(entero)},${decimal}`;
}

/** Bs en el eje del gráfico: `850`, `12,5 mil`, `2,1 M`, `−180 mil`. */
export function formatoBsCorto(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  let texto: string;
  if (abs >= 1_000_000 || Math.round(abs / 100) / 10 >= 1000) texto = `${numeroCorto(abs / 1_000_000)} M`;
  else if (abs >= 1000) texto = `${numeroCorto(abs / 1000)} mil`;
  else texto = String(Math.round(abs));
  return n < 0 && texto !== "0" ? `${MENOS}${texto}` : texto;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function etiquetaDeClave(clave: string, grano: FacturadoTotales["grano"], variosAnios: boolean): string {
  if (grano === "hora") return `${Number(clave)} h`;
  if (grano === "dia") {
    const [, mes, dia] = clave.split("-").map(Number);
    return `${dia}/${mes}`;
  }
  const [anio, mes] = clave.split("-").map(Number);
  const nombre = MESES[mes - 1] ?? clave;
  return variosAnios ? `${nombre} ${String(anio).slice(-2)}` : nombre;
}

/** La serie del servidor como categorías de `BarrasVerticales`, con solo las series del módulo. */
export function categoriasDeSerie(
  serie: PuntoSerie[],
  grano: FacturadoTotales["grano"],
  modulo: ModuloDelGrafico
): { etiqueta: string; valores: number[] }[] {
  const variosAnios = grano === "mes" && new Set(serie.map((p) => p.clave.slice(0, 4))).size > 1;
  return serie.map((p) => ({
    etiqueta: etiquetaDeClave(p.clave, grano, variosAnios),
    valores:
      modulo === "online" ? [p.online] : modulo === "tienda" ? [p.tienda] : [p.online, p.tienda, p.porClasificar],
  }));
}

const NOMBRE_DEL_TRAMO = { hora: "hora", dia: "día", mes: "mes" } as const;

function suma(valores: number[]): number {
  return valores.reduce((s, v) => s + v, 0);
}

/** Cuántos tramos con saldo negativo se nombran en el aria-label (el resto se cuenta). */
const NEGATIVOS_NOMBRADOS = 3;

function resumenDeSerie(
  categorias: { etiqueta: string; valores: number[] }[],
  series: SerieGrafico[],
  grano: FacturadoTotales["grano"]
): string {
  const porSerie = series.map((s, i) => `${s.nombre} ${formatoBs(suma(categorias.map((c) => c.valores[i] ?? 0)))}`);
  const total = suma(categorias.flatMap((c) => c.valores));
  const partes = [`Venta sin IVA por ${NOMBRE_DEL_TRAMO[grano]}`];
  partes[0] += series.length > 1 ? `, ${porSerie.join(", ")}, total ${formatoBs(total)}.` : `, ${porSerie[0]}.`;

  const totales = categorias.map((c) => suma(c.valores));
  const pico = Math.max(...totales);
  if (pico > 0) partes.push(`Mayor ${NOMBRE_DEL_TRAMO[grano]}: ${categorias[totales.indexOf(pico)].etiqueta} con ${formatoBs(pico)}.`);

  const negativos = categorias.flatMap((c) =>
    series.flatMap((s, i) => ((c.valores[i] ?? 0) < 0 ? [`${s.nombre} ${c.etiqueta} ${formatoBs(c.valores[i])}`] : []))
  );
  if (negativos.length > 0) {
    const resto = negativos.length - NEGATIVOS_NOMBRADOS;
    partes.push(
      `Con más devoluciones que ventas: ${negativos.slice(0, NEGATIVOS_NOMBRADOS).join("; ")}${resto > 0 ? ` y ${resto} más` : ""}.`
    );
  }
  return partes.join(" ");
}

const SIN_VENTAS = "Sin ventas en este período.";

export function GraficoVentas({
  serie,
  grano,
  modulo,
}: {
  serie: PuntoSerie[];
  grano: FacturadoTotales["grano"];
  modulo: ModuloDelGrafico;
}) {
  const series =
    modulo === "online" ? [SERIES.online] : modulo === "tienda" ? [SERIES.tienda] : [SERIES.online, SERIES.tienda, SERIES.porClasificar];
  const categorias = categoriasDeSerie(serie, grano, modulo);
  const conVentas = categorias.some((c) => c.valores.some((v) => v !== 0));
  if (!conVentas) return <p className="pn-vacio">{SIN_VENTAS}</p>;

  return (
    <div className="vs-grafico">
      <BarrasVerticales
        categorias={categorias}
        series={series}
        apiladas
        formato={formatoBsCorto}
        alto={240}
        ariaLabel={resumenDeSerie(categorias, series, grano)}
      />
      {series.length > 1 && (
        <ul className="pn-leyenda" aria-label="Leyenda del gráfico">
          {series.map((s) => (
            <li key={s.id} className="pn-leyenda__item">
              <span className="pn-leyenda__sw" style={{ background: s.color }} aria-hidden="true" />
              <span>{s.nombre}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Las 24 horas de la Tienda (hora de Caracas), venta sin IVA en Bs. */
export function GraficoPorHora({ horas }: { horas: number[] }) {
  if (!horas.some((v) => v !== 0)) return <p className="pn-vacio">{SIN_VENTAS}</p>;
  const categorias = horas.map((v, h) => ({ etiqueta: `${h} h`, valores: [v] }));
  const pico = Math.max(...horas);
  const resumen =
    `Venta sin IVA por hora de la tienda: total ${formatoBs(suma(horas))}.` +
    (pico > 0 ? ` Hora pico: ${horas.indexOf(pico)} h con ${formatoBs(pico)}.` : "");

  return (
    <div className="vs-grafico">
      <BarrasVerticales categorias={categorias} series={[SERIES.tienda]} formato={formatoBsCorto} alto={200} ariaLabel={resumen} />
    </div>
  );
}
