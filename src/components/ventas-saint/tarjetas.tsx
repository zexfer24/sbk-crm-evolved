import type { ReactNode } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Equal, Minus } from "lucide-react";
import type { Bloque } from "@/lib/paneles-data";
import { formatoBs, formatoDivisa } from "@/lib/ventas-saint/moneda";
import { INICIO_COMPARACION_POR_MODULO } from "@/lib/ventas-saint/periodos";
import type { FacturadoTienda, FacturadoTotales, PaginaPedidos, ResumenModulo } from "@/lib/ventas-saint/tipos";
import { cajaTop, formatoEntero, formatoPorcentaje, repartoModulos, sinCorte, variacion } from "./variacion";

/**
 * Las cuatro tarjetas de arriba de cada pestaña de «Ventas SAINT» (V-T6, 2/12/2026): venta
 * sin IVA, facturas, ticket promedio y una cuarta que cambia por pestaña. Mismo estilo de
 * los paneles (`pn-card`, `pn-kpi__*`, `pn-bento`); los montos salen SIEMPRE de
 * `formatoBs`/`formatoDivisa` y un dato que no llegó (`null`) se pinta «—», nunca 0.
 */

/** «3/12/2026», desde la constante del plan (V6), para que el texto nunca discrepe de la regla. */
function fechaDeLaRegla(): string {
  const [anio, mes, dia] = INICIO_COMPARACION_POR_MODULO.split("-").map(Number);
  return `${dia}/${mes}/${anio}`;
}

/** V6: el aviso que reemplaza a la variación de Online y Tienda antes del 3/12/2026. */
export function AvisoComparacionPorModulo() {
  return (
    <p className="vs-aviso">
      <AlertTriangle size={14} aria-hidden="true" />
      {`Online y Tienda se separan bien desde el ${fechaDeLaRegla()}: antes, un pedido del CRM cobrado en caja aparece en Tienda.`}
    </p>
  );
}

/** Una tarjeta del primer renglón: región con nombre, etiqueta arriba y su contenido. */
export function TarjetaVentas({ nombre, eyebrow, children }: { nombre: string; eyebrow: string; children: ReactNode }) {
  return (
    <section aria-label={nombre} className="pn-card pn-kpi pn-c3">
      <header className="pn-kpi__cab">
        <span className="pn-eyebrow">{eyebrow}</span>
      </header>
      {children}
    </section>
  );
}

/** Una tarjeta ancha de contenido (gráfico, ranking): título, acciones a la derecha y su cuerpo. */
export function TarjetaPanel({
  titulo,
  eyebrow,
  acciones,
  className = "",
  children,
}: {
  titulo: string;
  eyebrow?: string;
  acciones?: ReactNode;
  /** Una clase de columna del bento (`pn-c6`, `pn-c12`…). */
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={titulo} className={`pn-card pn-card--panel vs-panel ${className}`.trim()}>
      <div className="vs-card-cab">
        <div>
          {eyebrow && <p className="pn-eyebrow">{eyebrow}</p>}
          <h2 className="vs-subtitulo">{titulo}</h2>
        </div>
        {acciones}
      </div>
      {children}
    </section>
  );
}

/** El cambio contra el período anterior; «Sin referencia previa» si no hay con qué comparar. */
export function ChipVariacion({ valor, contra }: { valor: number | null; contra: string }) {
  if (valor === null) {
    return (
      <span className="pn-chip pn-chip--neutro">
        <Minus size={13} aria-hidden="true" />
        Sin referencia previa
      </span>
    );
  }
  // Una variación que redondea a 0,0 % (el formato muestra un decimal) no es una subida ni una
  // caída: va neutra, sin signo ni flecha (revisión visual del 3/12/2026: «+0,0 %» salía verde).
  if (formatoPorcentaje(valor) === "0,0 %") {
    return (
      <span className="pn-chip pn-chip--neutro">
        <Equal size={13} aria-hidden="true" />
        {`${formatoPorcentaje(valor)} ${contra}`}
      </span>
    );
  }
  const sube = valor >= 0;
  const Icono = sube ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={sube ? "pn-chip pn-chip--bien" : "pn-chip pn-chip--critico"}>
      <Icono size={13} aria-hidden="true" />
      {`${sube ? "+" : "−"}${formatoPorcentaje(valor)} ${contra}`}
    </span>
  );
}

export interface TarjetasVentasProps {
  resumen: ResumenModulo;
  /** El mismo módulo en el período anterior; `null` si no se pudo pedir. */
  anterior: ResumenModulo | null;
  /** Contra qué se compara, ya con «vs.» (`textoContra`). */
  contra: string;
  /** La cuarta tarjeta completa (`TarjetaVentas`): cambia por pestaña. */
  cuarta: ReactNode;
  /** V6: no se compara, ni siquiera con «Sin referencia previa». */
  sinVariacion?: boolean;
}

interface TarjetaDeComparacionProps {
  resumen: ResumenModulo;
  /** El mismo módulo en el período anterior; `null` si no se pudo pedir. */
  anterior: ResumenModulo | null;
  /** Contra qué se compara, ya con «vs.» (`textoContra`). */
  contra: string;
  /** V6: no se compara, ni siquiera con «Sin referencia previa». */
  sinVariacion?: boolean;
}

function chipDe(actual: number | null, previo: number | null | undefined, contra: string, sinVariacion: boolean) {
  return sinVariacion ? null : <ChipVariacion valor={variacion(actual, previo ?? null)} contra={contra} />;
}

/**
 * Facturas del período, con las devoluciones aparte. Suelta desde el 3/12/2026 (V-T15) para que el
 * Dashboard la use sin las otras tres; `TarjetasVentas` la sigue pintando igual.
 */
export function TarjetaFacturas({ resumen, anterior, contra, sinVariacion = false }: TarjetaDeComparacionProps) {
  const devoluciones = `${resumen.devoluciones} ${resumen.devoluciones === 1 ? "devolución" : "devoluciones"}`;
  return (
    <TarjetaVentas nombre="Facturas" eyebrow="Facturas">
      <span className="pn-kpi__cifra vs-cifra">{formatoEntero(resumen.facturas)}</span>
      <p className="pn-kpi__sub">{devoluciones}</p>
      {chipDe(resumen.facturas, anterior?.facturas, contra, sinVariacion)}
    </TarjetaVentas>
  );
}

/** Ticket promedio en Bs con la divisa debajo. Suelta desde el 3/12/2026 (V-T15), como `TarjetaFacturas`. */
export function TarjetaTicket({ resumen, anterior, contra, sinVariacion = false }: TarjetaDeComparacionProps) {
  return (
    <TarjetaVentas nombre="Ticket promedio" eyebrow="Ticket promedio">
      <span className="pn-kpi__cifra vs-cifra">{sinCorte(formatoBs(resumen.ticketBase))}</span>
      <p className="pn-kpi__sub vs-divisa">{sinCorte(formatoDivisa(resumen.ticketDivisa))}</p>
      {chipDe(resumen.ticketBase, anterior?.ticketBase, contra, sinVariacion)}
    </TarjetaVentas>
  );
}

export interface TarjetasVentasProps extends TarjetaDeComparacionProps {
  /** La cuarta tarjeta completa (`TarjetaVentas`): cambia por pestaña. */
  cuarta: ReactNode;
}

export function TarjetasVentas({ resumen, anterior, contra, cuarta, sinVariacion = false }: TarjetasVentasProps) {
  return (
    <div className="pn-bento vs-tarjetas">
      <TarjetaVentas nombre="Venta sin IVA" eyebrow="Venta sin IVA">
        <span className="pn-kpi__cifra vs-cifra">{sinCorte(formatoBs(resumen.base))}</span>
        <p className="pn-kpi__sub vs-divisa">{sinCorte(formatoDivisa(resumen.divisa))}</p>
        {/* «Bs» y su cifra van juntos; el único corte permitido de esta línea es el «·». */}
        <p className="pn-kpi__pie">{`${sinCorte(`IVA ${formatoBs(resumen.iva)}`)} · ${sinCorte(`Total ${formatoBs(resumen.total)}`)}`}</p>
        {chipDe(resumen.base, anterior?.base, contra, sinVariacion)}
      </TarjetaVentas>

      <TarjetaFacturas resumen={resumen} anterior={anterior} contra={contra} sinVariacion={sinVariacion} />
      <TarjetaTicket resumen={resumen} anterior={anterior} contra={contra} sinVariacion={sinVariacion} />

      {cuarta}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cuartas tarjetas
// ---------------------------------------------------------------------------

const COLOR_DE_MODULO = {
  online: "var(--pn-online)",
  tienda: "var(--pn-tienda)",
  por_clasificar: "var(--pn-previa)",
} as const;

/**
 * Resumen: el reparto de la venta entre Online, Tienda y «Por clasificar». «Por clasificar»
 * va SIEMPRE debajo, también en 0: una venta sin módulo que se esconde es una venta que nadie
 * revisa. Con algún módulo negativo o sin dato, o una base total ≤ 0, no hay porcentajes.
 * `comparable = false` (V6) agrega el aviso del 3/12 aquí.
 */
export function TarjetaReparto({ totales, comparable }: { totales: FacturadoTotales; comparable: boolean }) {
  const { partes, porcentajes } = repartoModulos(totales);
  const porClasificar = partes[2];
  const etiquetaBarra = porcentajes
    ? `Reparto de la venta: ${partes.map((p) => `${p.nombre} ${porcentajes[p.id]} %`).join(", ")}.`
    : "";

  return (
    <TarjetaVentas nombre="Reparto Online y Tienda" eyebrow="Online / Tienda">
      {porcentajes && (
        <div className="pn-apilada vs-reparto" role="img" aria-label={etiquetaBarra}>
          {partes
            .filter((p) => (p.base ?? 0) > 0)
            .map((p) => (
              <span
                key={p.id}
                className="pn-apilada__seg"
                style={{ width: `${porcentajes[p.id]}%`, background: COLOR_DE_MODULO[p.id] }}
              />
            ))}
        </div>
      )}
      <ul className="vs-reparto-lista">
        {partes.slice(0, 2).map((p) => (
          <li key={p.id}>
            <i className="pn-leyenda__sw" style={{ background: COLOR_DE_MODULO[p.id] }} aria-hidden="true" />
            <span>{p.nombre}</span>
            {porcentajes && <b className="lm-num">{`${porcentajes[p.id]} %`}</b>}
            <span className="lm-num vs-reparto-monto">{sinCorte(formatoBs(p.base))}</span>
          </li>
        ))}
      </ul>
      <p className="pn-kpi__pie vs-porclasificar">{`Por clasificar: ${sinCorte(formatoBs(porClasificar.base))}`}</p>
      {!comparable && <AvisoComparacionPorModulo />}
    </TarjetaVentas>
  );
}

/** Online: cuántos pedidos del período siguen en espera de factura. Bloque caído → «—». */
export function TarjetaPedidosEnEspera({ pedidos }: { pedidos: Bloque<PaginaPedidos> }) {
  return (
    <TarjetaVentas nombre="Pedidos en espera" eyebrow="Pedidos en espera">
      <span className="pn-kpi__cifra vs-cifra">{pedidos.ok ? formatoEntero(pedidos.dato.porEstado.en_espera) : "—"}</span>
      <p className="pn-kpi__pie">Enviados a SAINT en este período y aún sin facturar</p>
    </TarjetaVentas>
  );
}

/** Tienda: la caja que más vendió. Sin cajas, o bloque caído → «—». */
export function TarjetaCajaTop({ tienda }: { tienda: Bloque<FacturadoTienda> }) {
  const caja = tienda.ok ? cajaTop(tienda.dato.porCaja) : null;
  return (
    <TarjetaVentas nombre="Caja que más vendió" eyebrow="Caja que más vendió">
      {caja ? (
        <>
          <span className="pn-kpi__cifra vs-cifra">{caja.nombre}</span>
          <p className="pn-kpi__sub vs-divisa">{sinCorte(formatoBs(caja.base))}</p>
          <p className="pn-kpi__pie">{`${caja.facturas} ${caja.facturas === 1 ? "factura" : "facturas"}`}</p>
        </>
      ) : (
        <span className="pn-kpi__cifra vs-cifra">—</span>
      )}
    </TarjetaVentas>
  );
}
