/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import type { Bloque } from "@/lib/paneles-data";
import type { MetaVenta } from "@/lib/paneles/parse";
import type { FacturadoTotales } from "@/lib/ventas-saint/tipos";
import { HoyFacturado } from "@/components/paneles/dashboard/hoy-facturado";
import {
  AHORA_DOMINGO,
  AHORA_FACTURADO,
  METAS_EJEMPLO,
  caido,
  ok,
  totalesDeHoy,
} from "@/components/paneles/dashboard/dashboard-fixtures";

/**
 * V-T15 (3/12/2026): «Facturado hoy» es UNA tarjeta —la única oscura del Dashboard— con la cifra del día en
 * divisa, su meta, la barra de avance y la gráfica del ritmo por hora (acumulado real contra meta lineal).
 * Antes eran dos mediciones distintas: la meta de lo facturado y «Enviado hoy» con su gráfica.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));
vi.mock("@heroui/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@heroui/react")>();
  return { ...real, toast: { success: vi.fn(), danger: vi.fn() } };
});

beforeEach(() => {
  document.body.innerHTML = "";
});

function dibujar(
  props: Partial<{
    vista: "resumen" | "online" | "tienda";
    deHoy: FacturadoTotales;
    metas: Bloque<MetaVenta[]>;
    ahora: Date;
  }> = {}
) {
  return render(
    <HoyFacturado
      vista={props.vista ?? "resumen"}
      deHoy={props.deHoy ?? totalesDeHoy()}
      metas={props.metas ?? ok(METAS_EJEMPLO)}
      horario={DEFAULT_BUSINESS_HOURS}
      ahora={props.ahora ?? AHORA_FACTURADO}
    />
  );
}

const tarjeta = () => screen.getByRole("region", { name: "Facturado hoy" });

describe("HoyFacturado: la tarjeta", () => {
  it("es una región «Facturado hoy», la tarjeta oscura, con el título y el chip de la vista", () => {
    dibujar();
    expect(tarjeta()).toHaveClass("pn-card--hero");
    expect(within(tarjeta()).getByRole("heading", { level: 2, name: "Facturado hoy" })).toBeInTheDocument();
    expect(within(tarjeta()).getByText("Resumen")).toBeInTheDocument();
  });

  it.each([
    ["resumen", "$ 520", "Resumen"],
    ["online", "$ 350", "Online"],
    ["tienda", "$ 150", "En tienda"],
  ] as const)("%s: la cifra grande es lo facturado hoy de la vista, en divisa", (vista, cifra, chip) => {
    dibujar({ vista });
    expect(within(tarjeta()).getByText(cifra)).toBeInTheDocument();
    expect(within(tarjeta()).getByText(chip)).toBeInTheDocument();
  });

  it("nunca dice «Enviado», «venta sin IVA» ni «Unidades»", () => {
    dibujar();
    expect(tarjeta().textContent).not.toMatch(/Enviad|Venta sin IVA|Unidades/);
  });
});

describe("HoyFacturado: la meta de hoy", () => {
  it("con meta: «de $ 4.400 de meta», el porcentaje, UNA barra de avance y lo que falta", () => {
    dibujar();
    const t = tarjeta();
    expect(within(t).getByText("de $ 4.400 de meta")).toBeInTheDocument();
    expect(within(t).getByText("12 %")).toBeInTheDocument();
    const barras = within(t).getAllByRole("progressbar");
    expect(barras).toHaveLength(1);
    expect(barras[0]).toHaveAttribute("aria-label", "Avance de la meta de hoy (Resumen)");
    expect(barras[0]).toHaveAttribute("aria-valuenow", "12");
    expect(within(t).getByText("Faltan $ 3.880")).toBeInTheDocument();
  });

  it("la meta de cada vista es la suya: online $ 2.600, tienda $ 1.800", () => {
    const { unmount } = dibujar({ vista: "online" });
    expect(within(tarjeta()).getByText("de $ 2.600 de meta")).toBeInTheDocument();
    expect(within(tarjeta()).getByRole("progressbar")).toHaveAttribute("aria-label", "Avance de la meta de hoy (Online)");
    unmount();
    dibujar({ vista: "tienda" });
    expect(within(tarjeta()).getByText("de $ 1.800 de meta")).toBeInTheDocument();
  });

  it("cumplida: «Meta cumplida», sin «Faltan», y la barra no pasa de 100", () => {
    dibujar({ metas: ok([{ canal: "online", vigente_desde: "2026-11-01", monto_usd: 100 }, { canal: "tienda", vigente_desde: "2026-11-01", monto_usd: 100 }]) });
    const t = tarjeta();
    expect(within(t).getByText("Meta cumplida")).toBeInTheDocument();
    expect(t.textContent).not.toMatch(/Faltan/);
    expect(within(t).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    expect(within(t).getByText("260 %")).toBeInTheDocument();
  });

  it("sin meta definida: lo dice, sin barra ni línea punteada, y la gráfica sigue", () => {
    const { container } = dibujar({ metas: ok([]) });
    const t = tarjeta();
    expect(within(t).getByText("Sin meta definida")).toBeInTheDocument();
    expect(within(t).queryByRole("progressbar")).toBeNull();
    expect(container.querySelector(".pd-ritmo__meta")).toBeNull();
    expect(container.querySelector(".pd-ritmo__real")).not.toBeNull();
    // La cifra del día se ve igual.
    expect(within(t).getByText("$ 520")).toBeInTheDocument();
  });

  it("las metas caídas degradan solo esa parte: la cifra y la gráfica siguen", () => {
    const { container } = dibujar({ metas: caido("Sin conexión con las metas") });
    const t = tarjeta();
    expect(t.textContent).toContain("Sin conexión con las metas");
    expect(within(t).queryByRole("progressbar")).toBeNull();
    expect(within(t).getByText("$ 520")).toBeInTheDocument();
    expect(container.querySelector(".pd-ritmo__real")).not.toBeNull();
    expect(container.querySelector(".pd-ritmo__meta")).toBeNull();
  });
});

describe("HoyFacturado: el editor de la meta y el pie del Resumen", () => {
  it("Online y En tienda llevan el editor de su meta en el pie", () => {
    const { unmount } = dibujar({ vista: "online" });
    expect(within(tarjeta()).getByRole("button", { name: "Editar la meta diaria online" })).toBeInTheDocument();
    unmount();
    dibujar({ vista: "tienda" });
    expect(within(tarjeta()).getByRole("button", { name: "Editar la meta diaria de tienda" })).toBeInTheDocument();
  });

  it("el Resumen no se edita: suma «Online $ 2.600 + En tienda $ 1.800»", () => {
    dibujar();
    const t = tarjeta();
    expect(within(t).queryByRole("button", { name: /Editar la meta/ })).toBeNull();
    expect(within(t).getByText("Online $ 2.600 + En tienda $ 1.800")).toBeInTheDocument();
  });

  it("el pie del Resumen nombra la meta que falta en vez de inventarla", () => {
    dibujar({ metas: ok([{ canal: "online", vigente_desde: "2026-11-01", monto_usd: 2_600 }]) });
    expect(within(tarjeta()).getByText("Online $ 2.600 + En tienda sin meta")).toBeInTheDocument();
  });

  it("el editor del pie vive en una zona con los tokens redefinidos para el fondo oscuro", () => {
    const { container } = dibujar({ vista: "online" });
    const pie = container.querySelector(".pd-hero__meta");
    expect(pie).not.toBeNull();
    expect(pie!.querySelector(".vm-meta")).not.toBeNull();
  });
});

describe("HoyFacturado: la gráfica del ritmo", () => {
  it("dibuja el acumulado real (hasta la hora actual) y la meta punteada, con su leyenda", () => {
    const { container } = dibujar();
    const grafica = within(tarjeta()).getByRole("img");
    // Llevas $ 520 (el acumulado de las 12:00 incluye la hora en curso).
    expect(grafica.getAttribute("aria-label")).toContain("$520,00");
    expect(container.querySelector(".pd-ritmo__real")).not.toBeNull();
    expect(container.querySelector(".pd-ritmo__meta")).not.toBeNull();
    const leyenda = container.querySelector(".pd-leyenda-ritmo");
    expect(leyenda).toHaveTextContent("Facturado");
    expect(leyenda).toHaveTextContent("Meta");
  });

  it("sin meta la leyenda no nombra la meta", () => {
    const { container } = dibujar({ metas: ok([]) });
    expect(container.querySelector(".pd-leyenda-ritmo")).not.toHaveTextContent("Meta");
  });

  it("si algún punto trae la divisa en null, la cifra va igual y la gráfica se cambia por un aviso", () => {
    const total = totalesDeHoy();
    total.serie[9] = { ...total.serie[9], divisa: { ...total.serie[9].divisa, online: null } };
    const { container } = dibujar({ deHoy: total });
    const t = tarjeta();
    expect(within(t).getByText("$ 520")).toBeInTheDocument();
    expect(within(t).getByText("El detalle por hora no está disponible.")).toBeInTheDocument();
    expect(within(t).queryByRole("img")).toBeNull();
    expect(container.querySelector(".pd-ritmo__real")).toBeNull();
  });

  it("una devolución baja el acumulado y la gráfica lo respeta (no se aplana)", () => {
    const total = totalesDeHoy();
    total.serie[12] = { ...total.serie[12], divisa: { online: -80, tienda: 0, por_clasificar: 0 } };
    dibujar({ deHoy: total, vista: "online" });
    // 100 + 200 − 80 = 220 al cierre de la hora actual.
    expect(within(tarjeta()).getByRole("img").getAttribute("aria-label")).toContain("$220,00");
  });

  it("la cifra no depende de la serie: si el total del módulo es null, dice «—»", () => {
    const total = totalesDeHoy();
    total.modulos.online = { ...total.modulos.online, divisa: null };
    dibujar({ deHoy: total, vista: "online" });
    expect(within(tarjeta()).getAllByText("—").length).toBeGreaterThan(0);
    expect(within(tarjeta()).queryByRole("progressbar")).toBeNull();
  });
});

describe("HoyFacturado: un día en que la tienda no abre", () => {
  it("dice que no abre, lo facturado si lo hay y la próxima apertura; no pinta barra ni gráfica", () => {
    const { container } = dibujar({ ahora: AHORA_DOMINGO });
    const t = tarjeta();
    expect(within(t).getByText("Hoy la tienda no abre")).toBeInTheDocument();
    expect(within(t).getByText(/Aun así se facturaron \$ 520/)).toBeInTheDocument();
    expect(within(t).getByText("Próxima apertura")).toBeInTheDocument();
    expect(within(t).queryByRole("progressbar")).toBeNull();
    expect(container.querySelector(".pd-ritmo")).toBeNull();
  });

  it("sin nada facturado no menciona lo facturado", () => {
    const vacio = totalesDeHoy();
    for (const m of ["online", "tienda", "por_clasificar"] as const) vacio.modulos[m] = { ...vacio.modulos[m], divisa: 0 };
    vacio.total = { ...vacio.total, divisa: 0 };
    dibujar({ ahora: AHORA_DOMINGO, deHoy: vacio });
    expect(tarjeta().textContent).not.toMatch(/Aun así/);
  });

  it("el editor de la meta sigue disponible: un domingo es cuando se deja la del próximo día", () => {
    dibujar({ ahora: AHORA_DOMINGO, vista: "online" });
    expect(within(tarjeta()).getByRole("button", { name: "Editar la meta diaria online" })).toBeInTheDocument();
  });
});
