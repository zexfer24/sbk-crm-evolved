/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import type { MetaVenta } from "@/lib/paneles/parse";
import { CalendarioMetas } from "./calendario-metas";

/**
 * V-T8a (2/12/2026): el calendario de cumplimiento de la meta diaria, mudado de
 * Analíticas. Ya no recibe una serie de envíos: recibe el VALOR FACTURADO de cada
 * día en divisa (`null` = la base no lo dio) y se mide contra lo facturado.
 * Sin `vi.mock` de `canal-config`: el valor real es «tienda oculta», y el
 * resumen suma las dos metas igual.
 */

// 2026-11-13 es viernes; el 14 y el 15 son fin de semana (cerrados en el horario por defecto).
const HOY = "2026-11-13";
const metas: MetaVenta[] = [
  { canal: "online", vigente_desde: "2026-11-01", monto_usd: 100 },
  { canal: "tienda", vigente_desde: "2026-11-01", monto_usd: 50 },
];
const dias = [
  { dia: "2026-11-09", valor: 150 }, // lunes
  { dia: "2026-11-10", valor: 50 },
  { dia: "2026-11-11", valor: 120 },
  { dia: "2026-11-12", valor: 130 },
  { dia: "2026-11-13", valor: 80 }, // hoy
  { dia: "2026-11-14", valor: 999 }, // sábado: cerrado, sin meta
  { dia: "2026-11-15", valor: 0 }, // domingo: cerrado
];

function pintar(extra: Partial<React.ComponentProps<typeof CalendarioMetas>> = {}) {
  return render(<CalendarioMetas dias={dias} metas={metas} canal="online" horario={DEFAULT_BUSINESS_HOURS} hoy={HOY} {...extra} />);
}

const calendario = () => screen.getByRole("list", { name: /Cumplimiento de la meta/ });
const dato = (nombre: string) => within(screen.getByRole("group", { name: nombre }));

describe("CalendarioMetas", () => {
  it("solo lista días hábiles con meta, marca cumplido o no, y deja hoy «en curso»", () => {
    pintar();
    const items = within(calendario()).getAllByRole("listitem");
    // 9 al 13: el sábado y el domingo no tienen meta (día cerrado) y no entran.
    expect(items).toHaveLength(5);
    expect(within(calendario()).getAllByLabelText(/Meta cumplida/)).toHaveLength(3);
    expect(within(calendario()).getAllByLabelText(/No se cumplió la meta/)).toHaveLength(1);
    expect(within(calendario()).getByLabelText(/Día en curso/)).toHaveTextContent("en curso");
    // El cuadrito lleva el monto compacto; el detalle completo va en su aria-label.
    const lunes = within(calendario()).getByLabelText(/lun 9 nov: \$ 150 de \$ 100 \(150 %\)\. Meta cumplida/);
    expect(lunes).toHaveTextContent("$150");
  });

  // 3/12/2026 (revisión visual): a 390 px «$1.019.826» desbordaba su cuadrito de 64 px. Con más
  // de 6 cifras el cuadrito pasa a la forma corta («$1,04 M») y el monto completo sigue en
  // `title` y `aria-label`.
  it("un monto de más de 6 cifras pasa a forma corta y conserva el completo en title y aria-label", () => {
    pintar({ dias: dias.map((d) => (d.dia === "2026-11-09" ? { ...d, valor: 1_040_043 } : d)) });
    const lunes = within(calendario()).getByLabelText(/lun 9 nov: \$ 1\.040\.043 de \$ 100/);

    expect(lunes).toHaveTextContent("$1,04 M");
    expect(lunes).not.toHaveTextContent("1.040.043");
    expect(lunes.getAttribute("title")).toContain("$ 1.040.043");
  });

  it("hasta 6 cifras el cuadrito sigue mostrando el monto entero", () => {
    pintar({ dias: dias.map((d) => (d.dia === "2026-11-09" ? { ...d, valor: 999_999 } : d)) });

    expect(within(calendario()).getByLabelText(/lun 9 nov/)).toHaveTextContent("$999.999");
  });

  it("la forma corta redondea a dos decimales con coma", () => {
    pintar({ dias: dias.map((d) => (d.dia === "2026-11-09" ? { ...d, valor: 12_345_678 } : d)) });

    expect(within(calendario()).getByLabelText(/lun 9 nov/)).toHaveTextContent("$12,35 M");
  });

  it("cuenta racha (sin hoy), mejor día y cumplidas, y dice «facturado», no «enviado»", () => {
    pintar();
    // Terminados: 9 ✓, 10 ✗, 11 ✓, 12 ✓ → racha 2, cumplidas 3 de 4.
    expect(dato("Racha").getByText("2")).toBeInTheDocument();
    expect(dato("Cumplidas").getByText("3 de 4")).toBeInTheDocument();
    expect(dato("Mejor día").getByText("$ 150")).toBeInTheDocument();
    expect(dato("Meta diaria").getByText("$ 100")).toBeInTheDocument();
    expect(screen.getByText(/facturado/i)).toBeInTheDocument();
    expect(screen.queryByText(/enviad/i)).toBeNull();
  });

  it("un día sin dato (null) se pinta «—» y no cuenta ni como incumplido ni como cero", () => {
    pintar({ dias: dias.map((d) => (d.dia === "2026-11-12" ? { ...d, valor: null } : d)) });
    const sinDato = within(calendario()).getByLabelText(/sin dato/);
    expect(sinDato).toHaveTextContent("—");
    expect(within(sinDato).queryByRole("img", { hidden: true })).toBeNull();
    // Terminados con dato: 9 ✓, 10 ✗, 11 ✓ → 2 de 3.
    expect(dato("Cumplidas").getByText("2 de 3")).toBeInTheDocument();
    expect(within(calendario()).getAllByLabelText(/No se cumplió la meta/)).toHaveLength(1);
    expect(screen.getByText("Sin dato")).toBeInTheDocument(); // la leyenda
  });

  it("un día sin dato NO rompe la racha por sí solo: la racha lo salta", () => {
    pintar({ dias: dias.map((d) => (d.dia === "2026-11-12" ? { ...d, valor: null } : d)) });
    // El 12 (el más reciente) sin dato se salta: 11 ✓, 10 ✗ → racha 1. Si el null contara como 0 o como fallo, sería 0.
    expect(dato("Racha").getByText("1")).toBeInTheDocument();
  });

  it("un cero REAL sí es un día incumplido y corta la racha (a diferencia de null)", () => {
    pintar({ dias: dias.map((d) => (d.dia === "2026-11-12" ? { ...d, valor: 0 } : d)) });
    expect(dato("Racha").getByText("0")).toBeInTheDocument();
    expect(dato("Cumplidas").getByText("2 de 4")).toBeInTheDocument();
  });

  it("ningún día con dato: «—» en el mejor día, no $ 0", () => {
    pintar({ dias: dias.map((d) => ({ ...d, valor: null })) });
    expect(dato("Mejor día").getByText("—")).toBeInTheDocument();
    expect(dato("Cumplidas").getByText("0 de 0")).toBeInTheDocument();
  });

  it("el resumen compara contra la SUMA de las metas online y tienda, aunque la tienda esté oculta en los paneles", () => {
    // Meta del resumen: 100 + 50 = 150. Con solo la online (100), el 120 del miércoles cumpliría; con la suma, no.
    pintar({ canal: "resumen" });
    expect(dato("Meta diaria").getByText("$ 150")).toBeInTheDocument();
    // 9 (150) ✓, 10 (50) ✗, 11 (120) ✗, 12 (130) ✗ → 1 de 4, racha 0.
    expect(dato("Cumplidas").getByText("1 de 4")).toBeInTheDocument();
    expect(dato("Racha").getByText("0")).toBeInTheDocument();
  });

  it("cada canal usa SU meta: la de tienda no mira la online", () => {
    pintar({ canal: "tienda" });
    expect(dato("Meta diaria").getByText("$ 50,00")).toBeInTheDocument();
    // Meta 50: 150 ✓, 50 ✓, 120 ✓, 130 ✓ → racha 4.
    expect(dato("Racha").getByText("4")).toBeInTheDocument();
  });

  it("la meta de cada día es la vigente ESE día, no la de hoy", () => {
    const cambiada: MetaVenta[] = [
      { canal: "online", vigente_desde: "2026-11-01", monto_usd: 100 },
      { canal: "online", vigente_desde: "2026-11-12", monto_usd: 140 },
    ];
    pintar({ metas: cambiada });
    // El 11 (120) cumplía la de 100; el 12 (130) ya no cumple la de 140.
    const dia11 = within(calendario()).getByLabelText(/mié 11 nov/);
    expect(dia11).toHaveAttribute("aria-label", expect.stringContaining("Meta cumplida"));
    const dia12 = within(calendario()).getByLabelText(/jue 12 nov/);
    expect(dia12).toHaveAttribute("aria-label", expect.stringContaining("No se cumplió la meta"));
    expect(dato("Meta diaria").getByText("$ 140")).toBeInTheDocument();
  });

  it("un día futuro no entra, y se queda con los 30 más recientes", () => {
    const lunes = new Date("2026-09-07T12:00:00Z");
    const muchos = Array.from({ length: 60 }, (_, i) => {
      const d = new Date(lunes.getTime() + i * 86_400_000);
      return { dia: d.toISOString().slice(0, 10), valor: 200 };
    });
    pintar({ dias: muchos, hoy: "2026-11-02", metas: [{ canal: "online", vigente_desde: "2026-01-01", monto_usd: 100 }] });
    const items = within(calendario()).getAllByRole("listitem");
    expect(items).toHaveLength(30);
    expect(items.at(-1)).toHaveAttribute("aria-label", expect.stringContaining("lun 2 nov"));
  });

  it("sin ninguna meta vigente explica por qué en vez de pintar un calendario vacío", () => {
    pintar({ metas: [] });
    expect(screen.getByText(/Todavía no hay una meta diaria/)).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });
});
