import Link from "next/link";
import { TarjetaVentas } from "@/components/ventas-saint/tarjetas";
import { formatoEntero, sinCorte } from "@/components/ventas-saint/variacion";
import type { Bloque } from "@/lib/paneles-data";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import type { PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import type { FacturadoTienda, PaginaPedidos } from "@/lib/ventas-saint/tipos";

/**
 * Las dos tarjetas propias de la segunda fila del Dashboard FACTURADO (V-T15, 3/12/2026). Viven acá y no en
 * `ventas-saint/tarjetas.tsx` porque son del Dashboard: «Ventas SAINT» tiene las suyas
 * (`TarjetaPedidosEnEspera`, `TarjetaCajaTop`) con otro texto y sin enlace.
 */

/** `11 a. m.`, `12 p. m.`, `12 a. m.` para la hora entera de Caracas (0 a 23). */
export function horaConMeridiano(hora: number): string {
  const h12 = hora % 12 === 0 ? 12 : hora % 12;
  return `${h12} ${hora < 12 ? "a. m." : "p. m."}`;
}

/**
 * Lo único de «lo enviado a SAINT» que sigue en el Dashboard: cuántos pedidos esperan factura. El operador
 * (3/12/2026) quitó «Enviado a SAINT» como medición de dinero; esta cuenta no es dinero, es una cola de trabajo
 * con dueño. Lleva a la lista de pedidos de Online. Lectura caída o ausente → «—».
 */
export function TarjetaPedidosSinFacturar({
  pedidos,
  periodo,
}: {
  pedidos: Bloque<PaginaPedidos> | undefined;
  periodo: PeriodoResuelto;
}) {
  return (
    <TarjetaVentas nombre="Pedidos sin facturar" eyebrow="Pedidos sin facturar">
      <span className="pn-kpi__cifra vs-cifra">{pedidos?.ok ? formatoEntero(pedidos.dato.porEstado.en_espera) : "—"}</span>
      <p className="pn-kpi__pie">Enviados a SAINT desde el CRM en este período y aún sin facturar</p>
      <p className="pn-kpi__pie">
        <Link href={`/ventas-saint?periodo=${periodo.periodo}&vista=online`}>Ver los pedidos</Link>
      </p>
    </TarjetaVentas>
  );
}

/** En tienda: la hora del día con más venta del período (la más temprana si empatan). Sin ventas → «—». */
export function TarjetaHoraPico({ tienda }: { tienda: Bloque<FacturadoTienda> | undefined }) {
  let pico: { hora: number; base: number } | null = null;
  if (tienda?.ok) {
    tienda.dato.porHora.forEach((base, hora) => {
      if (base > 0 && (pico === null || base > pico.base)) pico = { hora, base };
    });
  }
  const mejor = pico as { hora: number; base: number } | null;
  return (
    <TarjetaVentas nombre="Hora con más venta" eyebrow="Hora con más venta">
      {mejor ? (
        <>
          <span className="pn-kpi__cifra vs-cifra">{horaConMeridiano(mejor.hora)}</span>
          <p className="pn-kpi__sub vs-divisa">{sinCorte(formatoBs(mejor.base))}</p>
        </>
      ) : (
        <span className="pn-kpi__cifra vs-cifra">—</span>
      )}
    </TarjetaVentas>
  );
}
