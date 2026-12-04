/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { formatoBs, formatoDivisa } from "@/lib/ventas-saint/moneda";
import { onlineEjemplo, tiendaEjemplo, totalesEjemplo } from "@/lib/ventas-saint/fixtures";
import { resolverPeriodo, type PeriodoVentas } from "@/lib/ventas-saint/periodos";
import type { FacturadoTienda, FacturadoTotales, VentaPorNombre } from "@/lib/ventas-saint/tipos";
import { FacturadoPeriodo } from "@/components/paneles/dashboard/facturado-periodo";
import { caido, ok } from "@/components/paneles/dashboard/dashboard-fixtures";

/**
 * V-T15 (3/12/2026): «Facturado en SAINT» es la tarjeta del PERÍODO: la cifra en bolívares sin IVA, la divisa, la
 * variación contra el anterior y el desglose de esa cifra —por módulo en Resumen, por origen en Online, por caja
 * en En tienda—. No lleva IVA, «Total» ni la etiqueta «Venta sin IVA» (eso es de «Ventas SAINT»).
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// 20/12/2026: el período Y su anterior arrancan después del 3/12/2026, así que Online y Tienda se comparan (V6).
const AHORA_COMPARABLE = new Date("2026-12-20T12:00:00-04:00");
const periodoDe = (p: PeriodoVentas, ahora = AHORA_COMPARABLE) => resolverPeriodo({ periodo: p }, ahora);
// 7 días a 20/12 arrancan el 14/12 y su anterior el 7/12: comparable.
const CONTRA_7D = "vs. los 7 días anteriores";

const anteriorMenor = (): FacturadoTotales => {
  const a = structuredClone(totalesEjemplo);
  a.total = { ...a.total, base: 8_000_000, divisa: 3_900, facturas: 70, ticketBase: 100_000, ticketDivisa: 55 };
  a.modulos.online = { ...a.modulos.online, base: 5_000_000 };
  a.modulos.tienda = { ...a.modulos.tienda, base: 2_700_000 };
  return a;
};

function dibujar(
  extra: Partial<React.ComponentProps<typeof FacturadoPeriodo>> = {}
): ReturnType<typeof render> {
  return render(
    <FacturadoPeriodo
      vista="resumen"
      periodo={periodoDe("7d")}
      totales={totalesEjemplo}
      anterior={null}
      online={ok(onlineEjemplo)}
      tienda={ok(tiendaEjemplo)}
      {...extra}
    />
  );
}

const tarjeta = () => screen.getByRole("region", { name: "Facturado en SAINT" });
const fila = (nombre: string) => within(tarjeta()).getByText(nombre).closest("li") as HTMLElement;

describe("FacturadoPeriodo: la cifra", () => {
  it("dice el período arriba, «Facturado en SAINT», los bolívares grandes y la divisa debajo", () => {
    dibujar();
    const t = tarjeta();
    expect(within(t).getByText("7 días")).toBeInTheDocument();
    expect(within(t).getByRole("heading", { level: 2, name: "Facturado en SAINT" })).toBeInTheDocument();
    expect(within(t).getByText(formatoBs(totalesEjemplo.total.base))).toBeInTheDocument();
    expect(within(t).getAllByText(formatoDivisa(totalesEjemplo.total.divisa)).length).toBeGreaterThan(0);
  });

  it("no lleva IVA, «Total» ni la etiqueta «Venta sin IVA»", () => {
    dibujar();
    expect(tarjeta().textContent).not.toMatch(/IVA|Total|Venta sin/);
  });

  it.each([
    ["online", totalesEjemplo.modulos.online],
    ["tienda", totalesEjemplo.modulos.tienda],
  ] as const)("%s: la cifra es la de su módulo", (vista, modulo) => {
    dibujar({ vista });
    expect(within(tarjeta()).getByText(formatoBs(modulo.base))).toBeInTheDocument();
  });

  it("un monto null se pinta «—», nunca 0", () => {
    const t = structuredClone(totalesEjemplo);
    t.total = { ...t.total, base: null, divisa: null };
    dibujar({ totales: t });
    expect(within(tarjeta()).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(tarjeta().textContent).not.toMatch(/Bs 0,00/);
  });
});

describe("FacturadoPeriodo: la variación", () => {
  it("Resumen compara el total contra el anterior", () => {
    dibujar({ anterior: anteriorMenor() });
    // 10.782.500 contra 8.000.000: +34,8 %.
    expect(within(tarjeta()).getByText(`+34,8 % ${CONTRA_7D}`)).toBeInTheDocument();
  });

  it("sin anterior dice «Sin referencia previa»", () => {
    dibujar({ anterior: null });
    expect(within(tarjeta()).getByText("Sin referencia previa")).toBeInTheDocument();
  });

  it("Online se compara cuando el período y su anterior son posteriores al 3/12/2026 (V6)", () => {
    dibujar({ vista: "online", anterior: anteriorMenor() });
    expect(within(tarjeta()).getByText(`+29,6 % ${CONTRA_7D}`)).toBeInTheDocument();
    expect(tarjeta().textContent).not.toMatch(/se separan bien desde/);
  });

  it("V6: con un período anterior al 3/12/2026 Online no se compara, ni «Sin referencia previa», y avisa UNA vez", () => {
    // 7 días a 4/12 arrancan el 28/11.
    dibujar({ vista: "online", periodo: periodoDe("7d", new Date("2026-12-04T12:00:00-04:00")), anterior: anteriorMenor() });
    const t = tarjeta();
    expect(t.querySelector(".pn-chip")).toBeNull();
    expect(t.textContent).not.toMatch(/Sin referencia previa|vs\./);
    expect(within(t).getAllByText(/Online y Tienda se separan bien desde el 3\/12\/2026/)).toHaveLength(1);
  });

  it("V6 no toca el total: Resumen sigue comparando, y el aviso también sale porque su desglose es por módulo", () => {
    dibujar({ vista: "resumen", periodo: periodoDe("7d", new Date("2026-12-04T12:00:00-04:00")), anterior: anteriorMenor() });
    expect(within(tarjeta()).getByText(`+34,8 % ${CONTRA_7D}`)).toBeInTheDocument();
    expect(within(tarjeta()).getAllByText(/Online y Tienda se separan bien desde/)).toHaveLength(1);
  });
});

describe("FacturadoPeriodo: el desglose del Resumen", () => {
  it("lista Online, En tienda y Por clasificar con su porcentaje, sus bolívares y su divisa", () => {
    dibujar();
    const online = fila("Online");
    expect(online).toHaveTextContent("60 %");
    expect(online).toHaveTextContent(formatoBs(totalesEjemplo.modulos.online.base));
    expect(online).toHaveTextContent(formatoDivisa(totalesEjemplo.modulos.online.divisa));
    expect(fila("En tienda")).toHaveTextContent("37 %");
    expect(fila("Por clasificar")).toHaveTextContent("3 %");
  });

  it("Online y En tienda son enlaces que cambian de vista conservando el período; Por clasificar no", () => {
    dibujar({ periodo: periodoDe("30d") });
    expect(within(tarjeta()).getByRole("link", { name: "Online" })).toHaveAttribute("href", "/panel?periodo=30d&vista=online");
    expect(within(tarjeta()).getByRole("link", { name: "En tienda" })).toHaveAttribute("href", "/panel?periodo=30d&vista=tienda");
    expect(within(tarjeta()).queryByRole("link", { name: "Por clasificar" })).toBeNull();
  });

  it("«Por clasificar» se ve siempre, también en 0", () => {
    const t = structuredClone(totalesEjemplo);
    t.modulos.por_clasificar = { ...t.modulos.por_clasificar, base: 0, divisa: 0 };
    dibujar({ totales: t });
    expect(fila("Por clasificar")).toHaveTextContent(formatoBs(0));
  });

  it("dibuja la barra apilada con su resumen en texto", () => {
    dibujar();
    const barra = within(tarjeta()).getByRole("img");
    expect(barra.getAttribute("aria-label")).toMatch(/Online 60 %.*En tienda 37 %.*Por clasificar 3 %/);
  });

  it("con una parte negativa no hay porcentajes ni barra, pero sí los montos", () => {
    const t = structuredClone(totalesEjemplo);
    t.modulos.online = { ...t.modulos.online, base: -180_000 };
    dibujar({ totales: t });
    expect(within(tarjeta()).queryByRole("img")).toBeNull();
    expect(tarjeta().textContent).not.toMatch(/\d %/);
    expect(fila("Online")).toHaveTextContent(formatoBs(-180_000));
  });

  it("con una parte sin dato, o un total de 0, tampoco", () => {
    const sinDato = structuredClone(totalesEjemplo);
    sinDato.modulos.tienda = { ...sinDato.modulos.tienda, base: null };
    const { unmount } = dibujar({ totales: sinDato });
    expect(within(tarjeta()).queryByRole("img")).toBeNull();
    expect(fila("En tienda")).toHaveTextContent("—");
    unmount();

    const cero = structuredClone(totalesEjemplo);
    for (const m of ["online", "tienda", "por_clasificar"] as const) cero.modulos[m] = { ...cero.modulos[m], base: 0, divisa: 0 };
    dibujar({ totales: cero });
    expect(within(tarjeta()).queryByRole("img")).toBeNull();
    expect(tarjeta().textContent).not.toMatch(/\d %/);
  });
});

describe("FacturadoPeriodo: el desglose de Online", () => {
  it("separa «Pedidos del CRM» de «Directo en SAINT»", () => {
    dibujar({ vista: "online" });
    expect(fila("Pedidos del CRM")).toHaveTextContent(formatoBs(onlineEjemplo.crm.base));
    expect(fila("Pedidos del CRM")).toHaveTextContent("91 %");
    expect(fila("Directo en SAINT")).toHaveTextContent(formatoBs(onlineEjemplo.directo.base));
    expect(fila("Directo en SAINT")).toHaveTextContent(formatoDivisa(onlineEjemplo.directo.divisa));
    expect(fila("Directo en SAINT")).toHaveTextContent("9 %");
  });

  it("si su lectura cae, solo cae el desglose: la cifra sigue", () => {
    dibujar({ vista: "online", online: caido("Online caído") });
    expect(tarjeta().textContent).toContain("Online caído");
    expect(within(tarjeta()).getByText(formatoBs(totalesEjemplo.modulos.online.base))).toBeInTheDocument();
  });

  it("sin la lectura (no llegó) también avisa en su sitio en vez de lanzar", () => {
    dibujar({ vista: "online", online: undefined });
    expect(within(tarjeta()).getByText(/No disponible/)).toBeInTheDocument();
  });
});

describe("FacturadoPeriodo: el desglose de En tienda", () => {
  const caja = (id: string, base: number, divisa: number | null = base / 40): VentaPorNombre => ({
    id,
    nombre: `Caja ${id}`,
    facturas: 1,
    base,
    divisa,
  });
  const conCajas = (cajas: VentaPorNombre[]): FacturadoTienda => ({ ...tiendaEjemplo, porCaja: cajas });

  it("lista las cajas con su porcentaje, sus bolívares y su divisa", () => {
    dibujar({ vista: "tienda" });
    expect(fila("Caja 1")).toHaveTextContent(formatoBs(2_410_500));
    expect(fila("Caja 1")).toHaveTextContent(formatoDivisa(980));
    expect(fila("Caja 1")).toHaveTextContent("60 %");
    expect(fila("Caja 2")).toHaveTextContent("40 %");
    expect(within(tarjeta()).queryByText("Otras")).toBeNull();
  });

  it("muestra hasta 5 cajas y suma el resto en «Otras»", () => {
    const siete = [7, 6, 5, 4, 3, 2, 1].map((n) => caja(String(n), n * 1000));
    dibujar({ vista: "tienda", tienda: ok(conCajas(siete)) });
    for (const n of [7, 6, 5, 4, 3]) expect(within(tarjeta()).getByText(`Caja ${n}`)).toBeInTheDocument();
    expect(within(tarjeta()).queryByText("Caja 2")).toBeNull();
    // 2.000 + 1.000.
    expect(fila("Otras")).toHaveTextContent(formatoBs(3_000));
    expect(fila("Otras")).toHaveTextContent(formatoDivisa(3_000 / 40));
  });

  it("con exactamente 5 no hay «Otras»; con una divisa desconocida entre las sobrantes, «Otras» no inventa la suya", () => {
    const cinco = [5, 4, 3, 2, 1].map((n) => caja(String(n), n * 1000));
    const { unmount } = dibujar({ vista: "tienda", tienda: ok(conCajas(cinco)) });
    expect(within(tarjeta()).queryByText("Otras")).toBeNull();
    unmount();

    const seis = [6, 5, 4, 3, 2].map((n) => caja(String(n), n * 1000)).concat(caja("1", 1000, null));
    dibujar({ vista: "tienda", tienda: ok(conCajas(seis)) });
    expect(fila("Otras")).toHaveTextContent("—");
  });

  it("sin cajas no hay nada que desglosar y lo dice", () => {
    dibujar({ vista: "tienda", tienda: ok(conCajas([])) });
    expect(within(tarjeta()).getByText("Sin facturas de caja en este período.")).toBeInTheDocument();
  });

  it("una caja con venta negativa quita los porcentajes", () => {
    dibujar({ vista: "tienda", tienda: ok(conCajas([caja("1", 5000), caja("2", -200)])) });
    expect(within(tarjeta()).queryByRole("img")).toBeNull();
    expect(tarjeta().textContent).not.toMatch(/\d %/);
  });
});

describe("FacturadoPeriodo: el enlace a Ventas SAINT", () => {
  it.each(["resumen", "online", "tienda"] as const)("%s: «Ver todo en Ventas SAINT» lleva el período y la vista", (vista) => {
    dibujar({ vista, periodo: periodoDe("30d") });
    expect(within(tarjeta()).getByRole("link", { name: "Ver todo en Ventas SAINT" })).toHaveAttribute(
      "href",
      `/ventas-saint?periodo=30d&vista=${vista}`
    );
  });
});
