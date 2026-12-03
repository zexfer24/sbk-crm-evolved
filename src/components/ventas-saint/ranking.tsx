import type { ColumnaCsv } from "@/lib/ventas-saint/csv";
import { formatoBs, formatoDivisa } from "@/lib/ventas-saint/moneda";
import type { ProductoVendido, VentaPorNombre } from "@/lib/ventas-saint/tipos";
import { formatoEntero, sinCorte } from "./variacion";

/**
 * Rankings de «Ventas SAINT» (V-T6, 2/12/2026): productos y personas/cajas. Tablas dentro de
 * su contenedor con scroll (`pn-tabla-wrap`) para que a 390 px no ensanchen la página. Nunca se
 * muestra un costo, y las personas se identifican por su id, no por el nombre: dos «Ana»
 * distintas son dos filas.
 */

const VACIO = "Sin ventas en este período.";

export function RankingProductos({ productos }: { productos: ProductoVendido[] }) {
  if (productos.length === 0) return <p className="pn-vacio">{VACIO}</p>;
  return (
    <div className="pn-tabla-wrap">
      <table className="pn-tabla" aria-label="Productos más vendidos">
        <thead>
          <tr>
            <th scope="col">Producto</th>
            <th scope="col" className="pn-der">
              Cant.
            </th>
            <th scope="col" className="pn-der">
              Venta sin IVA
            </th>
          </tr>
        </thead>
        <tbody>
          {productos.map((p) => (
            <tr key={p.codigo}>
              <td>
                <span className="vs-nombre">{p.descripcion}</span>
                <small className="vs-codigo">{p.codigo}</small>
              </td>
              <td className="pn-der lm-num">{formatoEntero(p.cantidad)}</td>
              <td className="pn-der lm-num">{sinCorte(formatoBs(p.base))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Una fila del CSV de personas (cajas, cajeros, asesores, directos): `tipo` evita unir listas distintas. */
export interface FilaCsvPersona {
  tipo: string;
  id: string | null;
  nombre: string;
  facturas: number;
  base: number;
  divisa: number | null;
}

export const COLUMNAS_CSV_PERSONAS: ColumnaCsv<FilaCsvPersona>[] = [
  { titulo: "Tipo", valor: (f) => f.tipo },
  { titulo: "Id", valor: (f) => f.id },
  { titulo: "Nombre", valor: (f) => f.nombre },
  { titulo: "Facturas", valor: (f) => f.facturas },
  { titulo: "Venta sin IVA (Bs)", valor: (f) => f.base },
  { titulo: "Divisa", valor: (f) => f.divisa },
];

export function filasCsv(tipo: string, filas: VentaPorNombre[]): FilaCsvPersona[] {
  return filas.map((f) => ({ tipo, id: f.id, nombre: f.nombre, facturas: f.facturas, base: f.base, divisa: f.divisa }));
}

export interface SinAsignar {
  facturas: number;
  base: number;
  divisa: number | null;
}

interface FilaRanking {
  clave: string;
  nombre: string;
  facturas: number;
  base: number;
  divisa: number | null;
}

/**
 * Un ranking de quien vendió: ordenado de mayor a menor venta, con las facturas, los Bs y la
 * divisa debajo. `sinAsignar` (V10: lo facturado de pedidos del CRM sin asesor) va SIEMPRE al
 * final y se muestra mientras no sea cero, aunque sea negativo.
 */
export function RankingPersonas({
  titulo,
  etiquetaNombre,
  etiquetaMonto = "Venta sin IVA",
  filas,
  sinAsignar,
}: {
  titulo: string;
  etiquetaNombre: string;
  /** El encabezado de la columna de dinero; el Dashboard (V-T15, 3/12/2026) la llama «Facturado». */
  etiquetaMonto?: string;
  filas: VentaPorNombre[];
  sinAsignar?: SinAsignar;
}) {
  const ordenadas: FilaRanking[] = [...filas]
    .sort((a, b) => b.base - a.base)
    .map((f) => ({ clave: f.id, nombre: f.nombre, facturas: f.facturas, base: f.base, divisa: f.divisa }));
  if (sinAsignar && (sinAsignar.base !== 0 || sinAsignar.facturas !== 0)) {
    ordenadas.push({ clave: "__sin_asignar__", nombre: "Sin asignar", ...sinAsignar });
  }
  if (ordenadas.length === 0) return <p className="pn-vacio">{VACIO}</p>;

  // La barra es proporcional a la mayor venta; una venta negativa no tiene barra.
  const mayor = Math.max(...ordenadas.map((f) => f.base), 0);

  return (
    <div className="pn-tabla-wrap">
      <table className="pn-tabla" aria-label={titulo}>
        <thead>
          <tr>
            <th scope="col">{etiquetaNombre}</th>
            <th scope="col" className="pn-der">
              Facturas
            </th>
            <th scope="col" className="pn-der">
              {etiquetaMonto}
            </th>
          </tr>
        </thead>
        <tbody>
          {ordenadas.map((f) => (
            <tr key={f.clave}>
              <td>
                <span className="vs-nombre">{f.nombre}</span>
                <i className="vs-pista" aria-hidden="true">
                  <b style={{ width: `${mayor > 0 ? Math.max(0, (f.base / mayor) * 100) : 0}%` }} />
                </i>
              </td>
              <td className="pn-der lm-num">{formatoEntero(f.facturas)}</td>
              <td className="pn-der lm-num">
                <span>{sinCorte(formatoBs(f.base))}</span>
                <small className="vs-divisa-fila">{sinCorte(formatoDivisa(f.divisa))}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
