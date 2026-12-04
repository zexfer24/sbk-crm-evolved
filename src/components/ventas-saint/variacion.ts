import { crmDayKey } from "@/lib/sales-day";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import { comparacionPorModuloValida, type PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoTienda, FacturadoTotales, ModuloVenta, ResumenModulo, VentaPorNombre } from "@/lib/ventas-saint/tipos";

/**
 * Cálculos puros de las pestañas de «Ventas SAINT» (V-T6, 2/12/2026): variación contra el
 * período anterior, el texto de «contra qué», la regla V6 (cuándo NO se comparan Online y
 * Tienda), el reparto por módulo, los avisos del cuadre y del último documento. Sin React
 * y sin leer el reloj: lo que necesita la hora la recibe.
 */

const MENOS = "−";
const SIN_DATO = "—";

function conMiles(entero: string): string {
  return entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** `12,3 %`: un decimal, coma decimal y miles con punto. El SIGNO lo pone quien lo muestra. */
export function formatoPorcentaje(n: number): string {
  const [entero, decimal] = Math.abs(n).toFixed(1).split(".");
  return `${conMiles(entero)},${decimal} %`;
}

/**
 * Un texto con sus espacios irrompibles (U+00A0): «Bs 9.070.000,00» y «$ 838.130» no se parten
 * entre la moneda y su cifra a 390 px (revisión visual del 3/12/2026). Quien lo usa decide
 * dónde SÍ puede cortar la línea (el «de», el «·»). Los matchers de Testing Library normalizan
 * el U+00A0 a un espacio, así que los textos no cambian para los tests.
 */
export function sinCorte(texto: string): string {
  return texto.split(" ").join(" ");
}

/** `1.234.567` / `−1.500`. */
export function formatoEntero(n: number): string {
  const texto = conMiles(String(Math.abs(Math.round(n))));
  return n < 0 && Math.round(n) !== 0 ? `${MENOS}${texto}` : texto;
}

/**
 * Cambio porcentual de `actual` contra `previo`. `null` si falta alguno de los dos, no son
 * finitos, o si el previo es ≤ 0 (sin base no hay porcentaje con sentido). Un actual en 0 SÍ
 * se compara: es una venta que cayó, no un dato que falta.
 */
export function variacion(actual: number | null, previo: number | null): number | null {
  if (actual === null || previo === null) return null;
  if (!Number.isFinite(actual) || !Number.isFinite(previo) || previo <= 0) return null;
  return ((actual - previo) / previo) * 100;
}

const DIAS_DE_LA_SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

function diasDelPeriodo(desde: string, hasta: string): number {
  const [a1, m1, d1] = desde.split("-").map(Number);
  const [a2, m2, d2] = hasta.split("-").map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86_400_000) + 1;
}

function losNDias(n: number): string {
  return n === 1 ? "vs. el día anterior" : `vs. los ${n} días anteriores`;
}

/** Contra qué se compara el período (V7 y la tabla del plan); empieza con «vs.». */
export function textoContra(periodo: PeriodoResuelto): string {
  switch (periodo.periodo) {
    case "hoy": {
      const [anio, mes, dia] = periodo.desde.split("-").map(Number);
      // El día sale de la CLAVE de Caracas (`YYYY-MM-DD`), no de un instante: así no cambia con la zona del servidor.
      const diaSemana = new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay();
      return `vs. ${DIAS_DE_LA_SEMANA[diaSemana]} pasado a la misma hora`;
    }
    case "7d":
      return losNDias(7);
    case "30d":
      return losNDias(30);
    case "mes":
      return "vs. el mes pasado a esta fecha";
    case "anio":
      return "vs. el año pasado a esta fecha";
    case "rango":
      return losNDias(diasDelPeriodo(periodo.desde, periodo.hasta));
  }
}

/**
 * V6: Online y Tienda se comparan solo si el período Y su anterior arrancan desde el
 * 3/12/2026 (antes, un pedido del CRM cobrado en caja contaría como Tienda) y la base lo
 * confirma con `origenComparable`. El total NO depende de esto.
 */
export function comparaPorModulo(
  periodo: PeriodoResuelto,
  actual: FacturadoTotales,
  anterior: FacturadoTotales | null
): boolean {
  return (
    actual.origenComparable &&
    (anterior?.origenComparable ?? true) &&
    comparacionPorModuloValida(periodo.desde) &&
    comparacionPorModuloValida(periodo.anterior.desde)
  );
}

export function elegirResumen(t: FacturadoTotales, que: "total" | ModuloVenta): ResumenModulo {
  return que === "total" ? t.total : t.modulos[que];
}

export interface ParteDelReparto {
  id: ModuloVenta;
  nombre: string;
  base: number | null;
}

/**
 * El reparto de la venta entre los tres módulos. `porcentajes` (sobre la suma de los TRES,
 * «Por clasificar» incluido, para que lo visible sume lo mismo que el total) es `null`
 * cuando no tienen sentido: algún módulo sin dato o negativo, o una base total ≤ 0.
 * Entonces la pantalla pinta solo montos.
 */
export function repartoModulos(t: FacturadoTotales): {
  partes: ParteDelReparto[];
  porcentajes: Record<ModuloVenta, number> | null;
} {
  const partes: ParteDelReparto[] = [
    { id: "online", nombre: "Online", base: t.modulos.online.base },
    { id: "tienda", nombre: "Tienda", base: t.modulos.tienda.base },
    { id: "por_clasificar", nombre: "Por clasificar", base: t.modulos.por_clasificar.base },
  ];
  const bases = partes.map((p) => p.base);
  if (bases.some((b) => b === null || !Number.isFinite(b) || b < 0)) return { partes, porcentajes: null };
  const suma = (bases as number[]).reduce((s, b) => s + b, 0);
  if (!(suma > 0)) return { partes, porcentajes: null };
  const pct = (b: number | null) => Math.round(((b as number) / suma) * 100);
  return {
    partes,
    porcentajes: { online: pct(bases[0]), tienda: pct(bases[1]), por_clasificar: pct(bases[2]) },
  };
}

/** La caja que más vendió; `null` si no hay cajas o ninguna vendió. */
export function cajaTop(cajas: FacturadoTienda["porCaja"]): VentaPorNombre | null {
  let mejor: VentaPorNombre | null = null;
  for (const caja of cajas) {
    if (caja.base > 0 && (mejor === null || caja.base > mejor.base)) mejor = caja;
  }
  return mejor;
}

/** Tolerancia del cuadre contra `venta_diaria`, en Bs. */
const TOLERANCIA_CUADRE = 1;

/** El aviso del cuadre, o `null` si cuadra (diferencia dentro de 1 Bs). */
export function avisoCuadre(cuadre: FacturadoTotales["cuadre"]): string | null {
  if (cuadre.diferencia === null) {
    return "No se pudo comprobar que la suma de los módulos coincida con la venta diaria de SAINT.";
  }
  if (Math.abs(cuadre.diferencia) <= TOLERANCIA_CUADRE) return null;
  return `La suma de los módulos no coincide con la venta diaria de SAINT: diferencia de ${formatoBs(cuadre.diferencia)}.`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Caracas no tiene horario de verano: siempre UTC−4. */
const DESFASE_CARACAS_MS = 4 * 3_600_000;

/** `2:42 p. m.` en hora de Caracas; `null` si el texto no es una fecha. */
export function horaCaracas(iso: string): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms - DESFASE_CARACAS_MS);
  const h = d.getUTCHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(d.getUTCMinutes())} ${h < 12 ? "a. m." : "p. m."}`;
}

function fechaCaracas(iso: string): string {
  const [anio, mes, dia] = crmDayKey(iso).split("-").map(Number);
  return `${dia}/${mes}/${anio}`;
}

/** Más de esto sin documentos nuevos, en «hoy», se avisa. */
const ATRASO_AVISABLE_MIN = 30;

/**
 * Cómo se muestra «Último documento de SAINT» y si hay que avisar del atraso de la copia.
 * `texto`: la hora si el documento es del último día del período, la fecha si no. `aviso`
 * solo en «hoy»: el documento no es de hoy, o (si llega `ahora`) pasaron más de 30 min.
 * Sin `ahora` no se inventa un atraso.
 */
export function avisoUltimoDocumento(
  ultimoDocumentoEn: string | null,
  periodo: PeriodoResuelto,
  ahora?: Date
): { texto: string; aviso: string | null } {
  const ms = ultimoDocumentoEn === null ? Number.NaN : Date.parse(ultimoDocumentoEn);
  if (ultimoDocumentoEn === null || Number.isNaN(ms)) return { texto: SIN_DATO, aviso: null };

  const esDelUltimoDia = crmDayKey(ultimoDocumentoEn) === periodo.hasta;
  const texto = (esDelUltimoDia ? horaCaracas(ultimoDocumentoEn) : fechaCaracas(ultimoDocumentoEn)) ?? SIN_DATO;

  if (periodo.periodo !== "hoy") return { texto, aviso: null };
  if (crmDayKey(ultimoDocumentoEn) !== periodo.desde) {
    return { texto, aviso: "El último documento copiado de SAINT no es de hoy: la copia puede estar atrasada." };
  }
  if (ahora) {
    const minutos = Math.floor((ahora.getTime() - ms) / 60_000);
    if (minutos > ATRASO_AVISABLE_MIN) {
      return { texto, aviso: `La copia de SAINT lleva ${minutos} min sin documentos nuevos.` };
    }
  }
  return { texto, aviso: null };
}
