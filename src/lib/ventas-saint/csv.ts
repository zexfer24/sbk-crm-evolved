/**
 * CSV de «Ventas SAINT» (plan del 2/12/2026), pensado para abrirse en Excel con
 * configuración regional en español: separador `;`, coma decimal y BOM UTF-8
 * para que los acentos y la eñe no se rompan. Sin dependencias: el repo no
 * tiene librerías de CSV.
 *
 * Seguridad (inyección de fórmulas): un TEXTO que empieza por `=`, `+`, `-`,
 * `@`, tabulador o retorno de carro se lee como fórmula en Excel y LibreOffice;
 * se neutraliza anteponiéndole un apóstrofo. Un NÚMERO, aunque sea negativo, no
 * es texto y se escribe tal cual: así un monto `-1234,5` sigue siendo numérico.
 * El tipo lo decide el valor de JavaScript, nunca su aspecto.
 */

export type CeldaCsv = string | number | null | undefined;

export interface ColumnaCsv<T> {
  titulo: string;
  valor: (fila: T) => CeldaCsv;
}

const SEPARADOR = ";";
const FIN_DE_LINEA = "\r\n";
const BOM = "\uFEFF";
const INICIO_DE_FORMULA = /^[=+\-@\t\r]/;

/** Un número como texto: coma decimal, sin miles y sin notación científica. */
function numeroACsv(n: number): string {
  if (!Number.isFinite(n)) return "";
  let texto = String(n);
  if (/e/i.test(texto)) {
    // 1e-7 → 0.0000001; 1e21 → 1000000000000000000000.
    texto = Math.abs(n) < 1 ? n.toFixed(20).replace(/0+$/, "") : BigInt(Math.round(n)).toString();
  }
  return texto.replace(".", ",");
}

function textoACsv(texto: string): string {
  const seguro = INICIO_DE_FORMULA.test(texto) ? `'${texto}` : texto;
  return /[;"\r\n]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

function celdaACsv(celda: CeldaCsv): string {
  if (celda === null || celda === undefined) return "";
  return typeof celda === "number" ? numeroACsv(celda) : textoACsv(celda);
}

/** El CSV completo: BOM, encabezado y una línea por fila, todas con CRLF. */
export function aCsv<T>(columnas: ColumnaCsv<T>[], filas: T[]): string {
  const encabezado = columnas.map((c) => textoACsv(c.titulo)).join(SEPARADOR);
  const cuerpo = filas.map((fila) => columnas.map((c) => celdaACsv(c.valor(fila))).join(SEPARADOR));
  return BOM + [encabezado, ...cuerpo].map((linea) => linea + FIN_DE_LINEA).join("");
}

function limpiar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `ventas-saint-<qué>-<desde>_<hasta>.csv`, solo con letras, dígitos, guiones y punto. */
export function nombreArchivoCsv(que: string, desde: string, hasta: string): string {
  return `ventas-saint-${limpiar(que) || "datos"}-${limpiar(desde) || "sin-fecha"}_${limpiar(hasta) || "sin-fecha"}.csv`;
}
