/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { Bloque } from "@/lib/paneles-data";
import { formatoBs, formatoDivisa } from "@/lib/ventas-saint/moneda";
import { tiendaEjemplo, totalesEjemplo, paginaPedidosEjemplo } from "@/lib/ventas-saint/fixtures";
import type { ResumenModulo } from "@/lib/ventas-saint/tipos";
import {
  AvisoComparacionPorModulo,
  ChipVariacion,
  TarjetaCajaTop,
  TarjetaFacturas,
  TarjetaTicket,
  TarjetaPedidosEnEspera,
  TarjetaReparto,
  TarjetaVentas,
  TarjetasVentas,
} from "./tarjetas";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const CONTRA = "vs. miércoles pasado a la misma hora";
const resumen: ResumenModulo = totalesEjemplo.total;
const previo: ResumenModulo = { ...resumen, base: 8_000_000, facturas: 70, ticketBase: 100_000 };
const tarjeta = (nombre: string) => screen.getByRole("region", { name: nombre });
const ok = <T,>(dato: T): Bloque<T> => ({ ok: true, dato });
const caido = <T,>(): Bloque<T> => ({ ok: false, motivo: "no_disponible", detalle: "Falta conectar" });

describe("TarjetasVentas", () => {
  it("1) venta sin IVA en Bs, la divisa debajo y «IVA … · Total …»", () => {
    render(<TarjetasVentas resumen={resumen} anterior={null} contra={CONTRA} cuarta={<span>cuarta</span>} />);

    const t = tarjeta("Venta sin IVA");
    expect(within(t).getByText("Bs 10.782.500,00")).toBeInTheDocument();
    expect(within(t).getByText(formatoDivisa(4_891.5))).toBeInTheDocument();
    expect(within(t).getByText(`IVA ${formatoBs(1_725_200)} · Total ${formatoBs(12_507_700)}`)).toBeInTheDocument();
  });

  // 3/12/2026 (revisión visual, 390 px): «Bs» se quedaba en una línea y su cifra en la siguiente.
  // Los espacios de cada monto son irrompibles; la línea «IVA … · Total …» solo corta en el «·».
  it("«Bs» y su cifra van pegados con un espacio irrompible, también en «IVA … · Total …»", () => {
    render(<TarjetasVentas resumen={resumen} anterior={null} contra={CONTRA} cuarta={null} />);

    const t = tarjeta("Venta sin IVA");
    expect(t.textContent).toContain("Bs 10.782.500,00");
    const pie = within(t).getByText(`IVA ${formatoBs(1_725_200)} · Total ${formatoBs(12_507_700)}`);
    expect(pie.textContent).toBe(`IVA Bs 1.725.200,00 · Total Bs 12.507.700,00`);
  });

  it("2) facturas, y las devoluciones aparte (singular, plural y cero)", () => {
    const { rerender } = render(<TarjetasVentas resumen={resumen} anterior={null} contra={CONTRA} cuarta={null} />);
    const t = tarjeta("Facturas");
    expect(within(t).getByText("84")).toBeInTheDocument();
    expect(within(t).getByText("3 devoluciones")).toBeInTheDocument();

    rerender(<TarjetasVentas resumen={{ ...resumen, devoluciones: 1 }} anterior={null} contra={CONTRA} cuarta={null} />);
    expect(within(tarjeta("Facturas")).getByText("1 devolución")).toBeInTheDocument();

    rerender(<TarjetasVentas resumen={{ ...resumen, devoluciones: 0 }} anterior={null} contra={CONTRA} cuarta={null} />);
    expect(within(tarjeta("Facturas")).getByText("0 devoluciones")).toBeInTheDocument();
  });

  it("3) ticket promedio en Bs con la divisa debajo", () => {
    render(<TarjetasVentas resumen={resumen} anterior={null} contra={CONTRA} cuarta={null} />);

    const t = tarjeta("Ticket promedio");
    expect(within(t).getByText(formatoBs(resumen.ticketBase))).toBeInTheDocument();
    expect(within(t).getByText(formatoDivisa(resumen.ticketDivisa))).toBeInTheDocument();
  });

  it("4) la cuarta tarjeta es la que llega", () => {
    render(
      <TarjetasVentas
        resumen={resumen}
        anterior={null}
        contra={CONTRA}
        cuarta={<TarjetaVentas nombre="Mi cuarta" eyebrow="Cuarta">contenido propio</TarjetaVentas>}
      />
    );
    expect(within(tarjeta("Mi cuarta")).getByText("contenido propio")).toBeInTheDocument();
  });

  it("un monto que no llegó (null) se pinta «—», nunca como 0", () => {
    const vacio: ResumenModulo = { base: null, iva: null, total: null, divisa: null, facturas: 0, devoluciones: 0, ticketBase: null, ticketDivisa: null };
    render(<TarjetasVentas resumen={vacio} anterior={null} contra={CONTRA} cuarta={null} />);

    const venta = tarjeta("Venta sin IVA");
    expect(venta).not.toHaveTextContent("Bs 0");
    expect(venta).not.toHaveTextContent("$ 0");
    expect(within(venta).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    const ticket = tarjeta("Ticket promedio");
    expect(ticket).not.toHaveTextContent("0,00");
    expect(within(ticket).getAllByText("—")).toHaveLength(2);
  });

  it("un cero REAL sí se pinta como cero (Bs 0,00 no es «—»)", () => {
    render(<TarjetasVentas resumen={{ ...resumen, base: 0, iva: 0, total: 0, divisa: 0, facturas: 0, ticketBase: null, ticketDivisa: null }} anterior={null} contra={CONTRA} cuarta={null} />);
    expect(within(tarjeta("Venta sin IVA")).getByText("Bs 0,00")).toBeInTheDocument();
  });

  describe("variación contra el período anterior", () => {
    it("sube: signo +, porcentaje y contra qué", () => {
      render(<TarjetasVentas resumen={resumen} anterior={previo} contra={CONTRA} cuarta={null} />);
      // 10.782.500 contra 8.000.000 = +34,8 %.
      expect(within(tarjeta("Venta sin IVA")).getByText(`+34,8 % ${CONTRA}`)).toBeInTheDocument();
      // 84 facturas contra 70 = +20,0 %.
      expect(within(tarjeta("Facturas")).getByText(`+20,0 % ${CONTRA}`)).toBeInTheDocument();
    });

    it("baja: signo −", () => {
      render(<TarjetasVentas resumen={{ ...resumen, base: 4_000_000 }} anterior={previo} contra={CONTRA} cuarta={null} />);
      expect(within(tarjeta("Venta sin IVA")).getByText(`−50,0 % ${CONTRA}`)).toBeInTheDocument();
    });

    // 3/12/2026 (revisión visual): una variación que redondea a 0,0 % salía verde con «+» y
    // flecha de subida («+0,0 %») o roja con «−» y flecha de bajada: una subida o una caída
    // que no existen. Va neutra, sin signo ni flecha.
    it("una variación que redondea a 0,0 % va neutra, sin signo ni flecha", () => {
      // 10.782.500 contra 10.782.000: +0,0046 % → 0,0 %.
      render(<TarjetasVentas resumen={resumen} anterior={{ ...previo, base: 10_782_000 }} contra={CONTRA} cuarta={null} />);
      const chip = within(tarjeta("Venta sin IVA")).getByText(`0,0 % ${CONTRA}`);
      expect(chip.className).toContain("pn-chip--neutro");
      expect(chip.className).not.toMatch(/bien|critico/);
      expect(chip.textContent).not.toMatch(/[+−-]/);
      expect(chip.querySelector("svg.lucide-arrow-up-right, svg.lucide-arrow-down-right")).toBeNull();
    });

    it("una caída que redondea a 0,0 % (−0,04 %) tampoco se pinta roja ni con «−»", () => {
      render(<TarjetasVentas resumen={resumen} anterior={{ ...previo, base: 10_786_000 }} contra={CONTRA} cuarta={null} />);
      const chip = within(tarjeta("Venta sin IVA")).getByText(`0,0 % ${CONTRA}`);
      expect(chip.className).toContain("pn-chip--neutro");
      expect(chip.textContent).not.toMatch(/[+−-]/);
    });

    it("un 0,1 % real conserva su signo y su color", () => {
      render(<TarjetasVentas resumen={resumen} anterior={{ ...previo, base: 10_770_000 }} contra={CONTRA} cuarta={null} />);
      const chip = within(tarjeta("Venta sin IVA")).getByText(`+0,1 % ${CONTRA}`);
      expect(chip.className).toContain("pn-chip--bien");
    });

    it("sin período anterior (null) dice «Sin referencia previa», no inventa un 0 %", () => {
      render(<TarjetasVentas resumen={resumen} anterior={null} contra={CONTRA} cuarta={null} />);
      expect(within(tarjeta("Venta sin IVA")).getByText("Sin referencia previa")).toBeInTheDocument();
      expect(tarjeta("Venta sin IVA")).not.toHaveTextContent("0,0 %");
    });

    it("un anterior sin ventas (base 0) no da porcentaje: «Sin referencia previa»", () => {
      render(<TarjetasVentas resumen={resumen} anterior={{ ...previo, base: 0 }} contra={CONTRA} cuarta={null} />);
      expect(within(tarjeta("Venta sin IVA")).getByText("Sin referencia previa")).toBeInTheDocument();
    });

    it("un anterior con la base en null tampoco compara", () => {
      render(<TarjetasVentas resumen={resumen} anterior={{ ...previo, base: null }} contra={CONTRA} cuarta={null} />);
      expect(within(tarjeta("Venta sin IVA")).getByText("Sin referencia previa")).toBeInTheDocument();
    });

    it("V6: con sinVariacion NO hay chips de variación en ninguna tarjeta", () => {
      render(<TarjetasVentas resumen={resumen} anterior={previo} contra={CONTRA} cuarta={null} sinVariacion />);
      expect(screen.queryByText(/vs\./)).toBeNull();
      expect(screen.queryByText("Sin referencia previa")).toBeNull();
    });
  });
});

describe("AvisoComparacionPorModulo (V6)", () => {
  it("dice la fecha y por qué", () => {
    render(<AvisoComparacionPorModulo />);
    expect(
      screen.getByText("Online y Tienda se separan bien desde el 3/12/2026: antes, un pedido del CRM cobrado en caja aparece en Tienda.")
    ).toBeInTheDocument();
  });
});

describe("TarjetaReparto (cuarta del Resumen)", () => {
  it("el reparto con barra, porcentajes y montos, y «Por clasificar» debajo", () => {
    render(<TarjetaReparto totales={totalesEjemplo} comparable />);

    const t = tarjeta("Reparto Online y Tienda");
    expect(within(t).getByText("60 %")).toBeInTheDocument();
    expect(within(t).getByText("37 %")).toBeInTheDocument();
    expect(within(t).getByText("Bs 6.480.000,00")).toBeInTheDocument();
    expect(within(t).getByText("Bs 3.990.500,00")).toBeInTheDocument();
    expect(within(t).getByText("Por clasificar: Bs 312.000,00")).toBeInTheDocument();
    expect(within(t).getByRole("img", { name: /Online 60 %.*Tienda 37 %.*Por clasificar 3 %/ })).toBeInTheDocument();
    expect(within(t).queryByText(/se separan bien/)).toBeNull();
  });

  it("«Por clasificar» se ve SIEMPRE, también en 0", () => {
    const t = structuredClone(totalesEjemplo);
    t.modulos.por_clasificar.base = 0;
    render(<TarjetaReparto totales={t} comparable />);
    expect(screen.getByText("Por clasificar: Bs 0,00")).toBeInTheDocument();
  });

  it("«Por clasificar» sin dato dice «—», no 0", () => {
    const t = structuredClone(totalesEjemplo);
    t.modulos.por_clasificar.base = null;
    render(<TarjetaReparto totales={t} comparable />);
    expect(screen.getByText("Por clasificar: —")).toBeInTheDocument();
  });

  it("con un módulo negativo no hay porcentajes, solo montos", () => {
    const t = structuredClone(totalesEjemplo);
    t.modulos.online.base = -200_000;
    render(<TarjetaReparto totales={t} comparable />);

    const tarj = tarjeta("Reparto Online y Tienda");
    expect(tarj).not.toHaveTextContent("%");
    expect(within(tarj).getByText("−Bs 200.000,00")).toBeInTheDocument();
    expect(within(tarj).getByText("Bs 3.990.500,00")).toBeInTheDocument();
    expect(within(tarj).getByText(/Por clasificar: Bs 312\.000,00/)).toBeInTheDocument();
  });

  it("con una base total en 0 tampoco hay porcentajes", () => {
    const t = structuredClone(totalesEjemplo);
    for (const m of ["online", "tienda", "por_clasificar"] as const) t.modulos[m].base = 0;
    render(<TarjetaReparto totales={t} comparable />);
    expect(tarjeta("Reparto Online y Tienda")).not.toHaveTextContent("%");
    expect(screen.getByText("Por clasificar: Bs 0,00")).toBeInTheDocument();
  });

  it("si Online y Tienda no se comparan, el reparto lleva el aviso del 3/12", () => {
    render(<TarjetaReparto totales={totalesEjemplo} comparable={false} />);
    expect(within(tarjeta("Reparto Online y Tienda")).getByText(/Online y Tienda se separan bien desde el 3\/12\/2026/)).toBeInTheDocument();
  });
});

describe("TarjetaPedidosEnEspera (cuarta de Online)", () => {
  it("muestra los pedidos en espera del período", () => {
    render(<TarjetaPedidosEnEspera pedidos={ok(paginaPedidosEjemplo)} />);
    expect(within(tarjeta("Pedidos en espera")).getByText("7")).toBeInTheDocument();
  });

  it("cero en espera es un 0 de verdad", () => {
    render(<TarjetaPedidosEnEspera pedidos={ok({ ...paginaPedidosEjemplo, porEstado: { ...paginaPedidosEjemplo.porEstado, en_espera: 0 } })} />);
    expect(within(tarjeta("Pedidos en espera")).getByText("0")).toBeInTheDocument();
  });

  it("con el bloque caído muestra «—» y no un 0", () => {
    render(<TarjetaPedidosEnEspera pedidos={caido()} />);
    const t = tarjeta("Pedidos en espera");
    expect(within(t).getByText("—")).toBeInTheDocument();
    expect(t).not.toHaveTextContent("0");
  });
});

describe("TarjetaCajaTop (cuarta de Tienda)", () => {
  it("la caja que más vendió, con su venta", () => {
    render(<TarjetaCajaTop tienda={ok(tiendaEjemplo)} />);
    const t = tarjeta("Caja que más vendió");
    expect(within(t).getByText("Caja 1")).toBeInTheDocument();
    expect(within(t).getByText("Bs 2.410.500,00")).toBeInTheDocument();
  });

  it("sin cajas, o con el bloque caído, «—»", () => {
    const { rerender } = render(<TarjetaCajaTop tienda={ok({ ...tiendaEjemplo, porCaja: [] })} />);
    expect(within(tarjeta("Caja que más vendió")).getByText("—")).toBeInTheDocument();
    rerender(<TarjetaCajaTop tienda={caido()} />);
    expect(within(tarjeta("Caja que más vendió")).getByText("—")).toBeInTheDocument();
  });
});

// V-T15 (3/12/2026): el Dashboard usa las tarjetas de Ticket y Facturas sueltas (y el chip de variación).
describe("TarjetaTicket y TarjetaFacturas (sueltas, para el Dashboard)", () => {
  it("TarjetaTicket: el ticket en Bs, la divisa debajo y la variación contra el anterior", () => {
    render(<TarjetaTicket resumen={resumen} anterior={previo} contra={CONTRA} />);
    const t = tarjeta("Ticket promedio");
    expect(within(t).getByText(formatoBs(resumen.ticketBase))).toBeInTheDocument();
    expect(within(t).getByText(formatoDivisa(resumen.ticketDivisa))).toBeInTheDocument();
    expect(t.textContent).toContain(CONTRA);
  });

  it("TarjetaFacturas: las facturas, las devoluciones y la variación", () => {
    render(<TarjetaFacturas resumen={resumen} anterior={previo} contra={CONTRA} />);
    const t = tarjeta("Facturas");
    expect(within(t).getByText("84")).toBeInTheDocument();
    expect(within(t).getByText("3 devoluciones")).toBeInTheDocument();
    expect(t.textContent).toContain(CONTRA);
  });

  it("con `sinVariacion` (V6) las dos callan: ni porcentaje ni «Sin referencia previa»", () => {
    render(
      <>
        <TarjetaTicket resumen={resumen} anterior={previo} contra={CONTRA} sinVariacion />
        <TarjetaFacturas resumen={resumen} anterior={previo} contra={CONTRA} sinVariacion />
      </>
    );
    expect(document.body.textContent).not.toMatch(/%|Sin referencia previa|vs\./);
  });

  it("sin anterior dicen «Sin referencia previa»", () => {
    render(<TarjetaTicket resumen={resumen} anterior={null} contra={CONTRA} />);
    expect(within(tarjeta("Ticket promedio")).getByText("Sin referencia previa")).toBeInTheDocument();
  });

  it("la salida de TarjetasVentas no cambió: sigue pintando las dos con su mismo nombre", () => {
    render(<TarjetasVentas resumen={resumen} anterior={previo} contra={CONTRA} cuarta={null} />);
    expect(tarjeta("Ticket promedio")).toBeInTheDocument();
    expect(tarjeta("Facturas")).toBeInTheDocument();
  });
});

describe("ChipVariacion exportado", () => {
  it("sube en verde, baja en rojo y un 0,0 % es neutro", () => {
    const { container, rerender } = render(<ChipVariacion valor={12.5} contra="vs. antes" />);
    expect(container.querySelector(".pn-chip--bien")).toHaveTextContent("+12,5 % vs. antes");
    rerender(<ChipVariacion valor={-3} contra="vs. antes" />);
    expect(container.querySelector(".pn-chip--critico")).toHaveTextContent("−3,0 % vs. antes");
    rerender(<ChipVariacion valor={0.01} contra="vs. antes" />);
    expect(container.querySelector(".pn-chip--neutro")).toHaveTextContent("0,0 % vs. antes");
  });
});
