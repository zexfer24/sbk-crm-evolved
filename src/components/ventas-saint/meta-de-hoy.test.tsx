/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/business-hours";
import type { Bloque } from "@/lib/paneles-data";
import type { MetaVenta } from "@/lib/paneles/parse";
import { INICIO_COMPARACION_POR_MODULO, resolverPeriodo } from "@/lib/ventas-saint/periodos";
import { totalesEjemplo } from "@/lib/ventas-saint/fixtures";
import type { FacturadoTotales, ModuloVenta, PuntoSerie } from "@/lib/ventas-saint/tipos";
import {
  BloqueCalendario,
  BloqueMetaDeHoy,
  diasFacturados,
  facturadoDeHoy,
  facturadoDelDia,
  MetaDeHoy,
} from "./meta-de-hoy";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/mutations", () => ({ guardarMetaVenta: vi.fn() }));

/**
 * V-T8b (3/12/2026): la meta de hoy y su calendario se miden contra lo FACTURADO en
 * divisa, que sale de la serie de los últimos 45 días. Lo que se prueba acá: de dónde
 * sale el valor de cada día (Resumen = suma de los TRES módulos, V8; Online y Tienda no
 * antes del 3/12, V6; `null` nunca es 0) y cómo se pinta la meta de hoy.
 */

const HOY = "2026-12-04"; // viernes
const ok = <T,>(dato: T): Bloque<T> => ({ ok: true, dato });
const caido = <T,>(detalle = "Falta conectar"): Bloque<T> => ({ ok: false, motivo: "no_disponible", detalle });

const divisa = (online: number | null, tienda: number | null, porClasificar: number | null): Record<ModuloVenta, number | null> => ({
  online,
  tienda,
  por_clasificar: porClasificar,
});

function punto(clave: string, d: Record<ModuloVenta, number | null>): PuntoSerie {
  return { clave, online: 0, tienda: 0, porClasificar: 0, divisa: d };
}

/** Los 45 días que terminan en `hasta`, todos en cero salvo lo que se pise en `especiales`. */
function serie45(hasta: string, especiales: Record<string, Record<ModuloVenta, number | null>> = {}): PuntoSerie[] {
  const fin = new Date(`${hasta}T12:00:00Z`);
  return Array.from({ length: 45 }, (_, i) => {
    const d = new Date(fin);
    d.setUTCDate(fin.getUTCDate() - (44 - i));
    const clave = d.toISOString().slice(0, 10);
    return punto(clave, especiales[clave] ?? divisa(0, 0, 0));
  });
}

const recientesCon = (serie: PuntoSerie[]): FacturadoTotales => ({ ...structuredClone(totalesEjemplo), grano: "dia", serie });

const metas: MetaVenta[] = [
  { canal: "online", vigente_desde: "2026-11-01", monto_usd: 2_600 },
  { canal: "tienda", vigente_desde: "2026-11-01", monto_usd: 1_800 },
];

describe("facturadoDelDia: de dónde sale el valor de un día", () => {
  it("Resumen es la suma de los TRES módulos, «por clasificar» incluido", () => {
    expect(facturadoDelDia(punto("2026-12-04", divisa(1_000, 500, 200)), "resumen")).toBe(1_700);
  });

  it("Resumen con un módulo sin dato es null, no una suma parcial", () => {
    expect(facturadoDelDia(punto("2026-12-04", divisa(1_000, null, 200)), "resumen")).toBeNull();
    expect(facturadoDelDia(punto("2026-12-04", divisa(1_000, 500, null)), "resumen")).toBeNull();
  });

  it("Online y Tienda son su módulo", () => {
    const p = punto("2026-12-04", divisa(1_000, 500, 200));
    expect(facturadoDelDia(p, "online")).toBe(1_000);
    expect(facturadoDelDia(p, "tienda")).toBe(500);
  });

  it("un módulo null es null, y un 0 de verdad sigue siendo 0", () => {
    expect(facturadoDelDia(punto("2026-12-04", divisa(null, 0, 0)), "online")).toBeNull();
    expect(facturadoDelDia(punto("2026-12-04", divisa(null, 0, 0)), "tienda")).toBe(0);
  });

  it("V6: Online y Tienda no tienen dato antes del 3/12/2026; el Resumen sí", () => {
    expect(INICIO_COMPARACION_POR_MODULO).toBe("2026-12-03");
    const antes = punto("2026-12-02", divisa(100, 50, 10));
    expect(facturadoDelDia(antes, "online")).toBeNull();
    expect(facturadoDelDia(antes, "tienda")).toBeNull();
    expect(facturadoDelDia(antes, "resumen")).toBe(160);
    const desde = punto("2026-12-03", divisa(100, 50, 10));
    expect(facturadoDelDia(desde, "online")).toBe(100);
  });

  it("un día que no está en la serie es null", () => {
    expect(facturadoDelDia(undefined, "resumen")).toBeNull();
  });
});

describe("diasFacturados y facturadoDeHoy", () => {
  it("la lista trae un valor por cada día de la serie, también los de 0", () => {
    const t = recientesCon(serie45(HOY, { [HOY]: divisa(1_000, 500, 200) }));
    const dias = diasFacturados(t, "resumen");
    expect(dias).toHaveLength(45);
    expect(dias[44]).toEqual({ dia: HOY, valor: 1_700 });
    expect(dias[0].valor).toBe(0);
  });

  it("una serie por hora o por mes no sirve para el calendario: no inventa días", () => {
    const porHora = recientesCon([punto("08", divisa(1, 1, 1))]);
    expect(diasFacturados({ ...porHora, grano: "hora" }, "resumen")).toEqual([]);
  });

  it("hoy sale del punto de HOY, no del total del período", () => {
    const t = recientesCon(serie45(HOY, { [HOY]: divisa(1_000, 500, 200) }));
    expect(facturadoDeHoy(t, "resumen", HOY)).toBe(1_700);
    expect(facturadoDeHoy(t, "online", HOY)).toBe(1_000);
    expect(facturadoDeHoy(t, "tienda", HOY)).toBe(500);
  });

  it("si hoy no viene en la serie, es null (nunca 0)", () => {
    const t = recientesCon(serie45("2026-12-03"));
    expect(facturadoDeHoy(t, "resumen", HOY)).toBeNull();
  });
});

describe("MetaDeHoy", () => {
  const barra = () => screen.queryByRole("progressbar");

  it("muestra lo facturado contra la meta, el porcentaje, la barra y lo que falta", () => {
    render(<MetaDeHoy canal="resumen" facturado={3_300} meta={4_400} abierto />);

    expect(screen.getByText("Meta de hoy: $ 3.300 de $ 4.400")).toBeInTheDocument();
    expect(screen.getByText("75 %")).toBeInTheDocument();
    expect(barra()).toHaveAttribute("aria-valuenow", "75");
    expect(barra()).toHaveAttribute("aria-valuemin", "0");
    expect(barra()).toHaveAttribute("aria-valuemax", "100");
    expect(barra()).toHaveAccessibleName(/meta de hoy/i);
    expect(screen.getByText("Faltan $ 1.100")).toBeInTheDocument();
    expect(screen.queryByText("Cumplida")).toBeNull();
  });

  // 3/12/2026 (revisión visual, 390 px): «$ 838.130 de $ 4.400» se cortaba entre el «$» y su
  // cifra, y «19048 %» se partía en dos líneas. Los espacios DENTRO de cada monto son
  // irrompibles (U+00A0: los matchers de Testing Library los normalizan a un espacio), y solo
  // el «de» entre los dos montos puede ser un corte de línea.
  it("el «$» va pegado a su cifra con un espacio irrompible; el corte permitido es el «de»", () => {
    render(<MetaDeHoy canal="resumen" facturado={3_300} meta={4_400} abierto />);

    const linea = screen.getByText("Meta de hoy: $ 3.300 de $ 4.400");
    expect(linea.textContent).toContain("$ 3.300");
    expect(linea.textContent).toContain("$ 4.400");
    expect(linea.textContent).toContain("3.300 de $");
    expect(screen.getByText("Faltan $ 1.100").textContent).toContain("$ 1.100");
  });

  it("el porcentaje lleva miles con punto y nunca se parte («19.048 %»)", () => {
    render(<MetaDeHoy canal="resumen" facturado={838_130} meta={4_400} abierto />);

    const pct = screen.getByText("19.048 %");
    expect(pct.textContent).toBe("19.048 %");
    expect(screen.queryByText("19048 %")).toBeNull();
  });

  it("pasada la meta dice «Cumplida» y la barra se queda en 100", () => {
    render(<MetaDeHoy canal="online" facturado={5_000} meta={4_400} abierto />);

    expect(screen.getByText("Cumplida")).toBeInTheDocument();
    expect(screen.queryByText(/Faltan/)).toBeNull();
    expect(barra()).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByText("114 %")).toBeInTheDocument();
  });

  it("justo en la meta también está cumplida", () => {
    render(<MetaDeHoy canal="online" facturado={4_400} meta={4_400} abierto />);
    expect(screen.getByText("Cumplida")).toBeInTheDocument();
  });

  it("facturado null es «—»: sin porcentaje, sin barra, sin «Faltan» ni «Cumplida»", () => {
    render(<MetaDeHoy canal="tienda" facturado={null} meta={1_800} abierto />);

    expect(screen.getByText("Meta de hoy: — de $ 1.800")).toBeInTheDocument();
    expect(barra()).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.queryByText(/Faltan/)).toBeNull();
    expect(screen.queryByText("Cumplida")).toBeNull();
  });

  it("facturado 0 NO es null: barra en 0 y falta toda la meta", () => {
    render(<MetaDeHoy canal="tienda" facturado={0} meta={1_800} abierto />);

    expect(barra()).toHaveAttribute("aria-valuenow", "0");
    expect(screen.getByText("Faltan $ 1.800")).toBeInTheDocument();
    expect(screen.getByText("0 %")).toBeInTheDocument();
  });

  it("un facturado negativo (más devoluciones que ventas) deja la barra en 0, no negativa", () => {
    render(<MetaDeHoy canal="online" facturado={-90} meta={1_800} abierto />);
    expect(barra()).toHaveAttribute("aria-valuenow", "0");
    expect(screen.getByText(/Faltan/)).toBeInTheDocument();
  });

  it("sin meta dice «Sin meta definida» y no pinta barra", () => {
    render(<MetaDeHoy canal="online" facturado={900} meta={null} abierto />);

    expect(screen.getByText("Sin meta definida")).toBeInTheDocument();
    expect(barra()).toBeNull();
    expect(screen.queryByText(/Faltan|Cumplida/)).toBeNull();
  });

  it("día cerrado: «Hoy la tienda está cerrada: no hay meta», y lo facturado si lo hay", () => {
    const { rerender } = render(<MetaDeHoy canal="resumen" facturado={350} meta={4_400} abierto={false} />);
    expect(screen.getByText("Hoy la tienda está cerrada: no hay meta")).toBeInTheDocument();
    expect(screen.getByText("Facturado hoy: $ 350")).toBeInTheDocument();
    expect(barra()).toBeNull();
    expect(screen.queryByText(/Faltan|Cumplida/)).toBeNull();

    rerender(<MetaDeHoy canal="resumen" facturado={null} meta={null} abierto={false} />);
    expect(screen.getByText("Hoy la tienda está cerrada: no hay meta")).toBeInTheDocument();
    expect(screen.queryByText(/Facturado hoy/)).toBeNull();
  });
});

describe("BloqueMetaDeHoy", () => {
  const contexto = (extra = {}) => ({
    metas: ok(metas),
    recientes: ok(recientesCon(serie45(HOY, { [HOY]: divisa(2_600, 1_800, 0) }))),
    horario: DEFAULT_BUSINESS_HOURS,
    hoy: HOY,
    ...extra,
  });
  const periodoHoy = resolverPeriodo({}, new Date("2026-12-04T14:20:00-04:00"));
  const periodo30 = resolverPeriodo({ periodo: "30d" }, new Date("2026-12-04T14:20:00-04:00"));

  it("Resumen: la meta es la suma $4.400 = 2.600 + 1.800, con las dos cifras y sin editor", () => {
    render(<BloqueMetaDeHoy canal="resumen" contexto={contexto()} periodo={periodoHoy} />);

    expect(screen.getByText("Meta de hoy: $ 4.400 de $ 4.400")).toBeInTheDocument();
    expect(screen.getByText(/La meta es la suma de Online y Tienda\./)).toBeInTheDocument();
    expect(screen.getByText(/Online: \$ 2\.600/)).toBeInTheDocument();
    expect(screen.getByText(/Tienda: \$ 1\.800/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar la meta/ })).toBeNull();
    // Las cifras de la explicación tampoco se parten entre el «$» y el monto (revisión del 3/12/2026).
    expect(screen.getByText(/Online: \$ 2\.600/).textContent).toBe("Online: $ 2.600");
  });

  it("Online: su propio editor y su propia meta", () => {
    render(<BloqueMetaDeHoy canal="online" contexto={contexto()} periodo={periodoHoy} />);

    expect(screen.getByText("Meta de hoy: $ 2.600 de $ 2.600")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar la meta diaria online" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /de tienda/ })).toBeNull();
  });

  it("Tienda: su propio editor", () => {
    render(<BloqueMetaDeHoy canal="tienda" contexto={contexto()} periodo={periodoHoy} />);
    expect(screen.getByText("Meta de hoy: $ 1.800 de $ 1.800")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar la meta diaria de tienda" })).toBeInTheDocument();
  });

  it("con otro período dice que la meta es siempre la de hoy, y el número no cambia", () => {
    render(<BloqueMetaDeHoy canal="resumen" contexto={contexto()} periodo={periodo30} />);

    expect(screen.getByText("Meta de hoy: $ 4.400 de $ 4.400")).toBeInTheDocument();
    expect(screen.getByText(/siempre la de hoy/i)).toBeInTheDocument();
  });

  it("con el período «hoy» no repite esa aclaración", () => {
    render(<BloqueMetaDeHoy canal="resumen" contexto={contexto()} periodo={periodoHoy} />);
    expect(screen.queryByText(/siempre la de hoy/i)).toBeNull();
  });

  it("un día cerrado según el horario no tiene meta aunque haya una vigente", () => {
    const sabado = "2026-12-05";
    render(
      <BloqueMetaDeHoy
        canal="resumen"
        contexto={contexto({ hoy: sabado, recientes: ok(recientesCon(serie45(sabado, { [sabado]: divisa(100, 50, 0) }))) })}
        periodo={periodoHoy}
      />
    );

    expect(screen.getByText("Hoy la tienda está cerrada: no hay meta")).toBeInTheDocument();
    expect(screen.getByText("Facturado hoy: $ 150")).toBeInTheDocument();
  });

  it("sin ninguna meta vigente: «Sin meta definida»", () => {
    render(<BloqueMetaDeHoy canal="online" contexto={contexto({ metas: ok([]) })} periodo={periodoHoy} />);
    expect(screen.getByText("Sin meta definida")).toBeInTheDocument();
  });

  it("si la serie no trae hoy, el facturado es «—»", () => {
    render(
      <BloqueMetaDeHoy
        canal="online"
        contexto={contexto({ recientes: ok(recientesCon(serie45("2026-12-03"))) })}
        periodo={periodoHoy}
      />
    );
    expect(screen.getByText("Meta de hoy: — de $ 2.600")).toBeInTheDocument();
  });

  it("las metas caídas avisan solo lo suyo; la serie caída no se lleva al editor", () => {
    const { unmount } = render(<BloqueMetaDeHoy canal="online" contexto={contexto({ metas: caido() })} periodo={periodoHoy} />);
    expect(screen.getByRole("alert", { name: "Metas diarias" })).toBeInTheDocument();
    expect(screen.queryByText(/Meta de hoy/)).toBeNull();
    unmount();

    render(<BloqueMetaDeHoy canal="online" contexto={contexto({ recientes: caido() })} periodo={periodoHoy} />);
    expect(screen.getByRole("alert", { name: "Facturado de los últimos días" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar la meta diaria online" })).toBeInTheDocument();
  });
});

describe("BloqueCalendario", () => {
  const especiales = {
    "2026-12-02": divisa(100, 50, 10),
    "2026-12-03": divisa(3_000, 1_900, 0),
  };
  const contexto = (extra = {}) => ({
    metas: ok(metas),
    recientes: ok(recientesCon(serie45(HOY, especiales))),
    horario: DEFAULT_BUSINESS_HOURS,
    hoy: HOY,
    ...extra,
  });

  it("2/12: sin dato en Online (V6) y con dato en Resumen", () => {
    const { unmount } = render(<BloqueCalendario canal="online" contexto={contexto()} />);
    expect(screen.getByLabelText(/2 dic: sin dato/)).toBeInTheDocument();
    expect(screen.getByLabelText(/3 dic: \$ 3\.000 de \$ 2\.600/)).toBeInTheDocument();
    unmount();

    render(<BloqueCalendario canal="resumen" contexto={contexto()} />);
    expect(screen.getByLabelText(/2 dic: \$ 160 de \$ 4\.400/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/2 dic: sin dato/)).toBeNull();
  });

  it("Tienda también deja el 2/12 sin dato", () => {
    render(<BloqueCalendario canal="tienda" contexto={contexto()} />);
    expect(screen.getByLabelText(/2 dic: sin dato/)).toBeInTheDocument();
  });

  it("un día sin dato no es un 0: no corta la racha ni cuenta como incumplido", () => {
    render(<BloqueCalendario canal="online" contexto={contexto()} />);
    // Los 30 días hábiles: los de antes del 3/12 son «sin dato»; el 3/12 cumplió y hoy está en curso.
    const cumplidas = within(screen.getByRole("group", { name: "Cumplidas" }));
    expect(cumplidas.getByText("1 de 1")).toBeInTheDocument();
  });

  it("si la serie o las metas caen, avisa solo lo suyo", () => {
    const { unmount } = render(<BloqueCalendario canal="resumen" contexto={contexto({ recientes: caido() })} />);
    expect(screen.getByRole("alert", { name: "Facturado de los últimos días" })).toBeInTheDocument();
    unmount();
    render(<BloqueCalendario canal="resumen" contexto={contexto({ metas: caido() })} />);
    expect(screen.getByRole("alert", { name: "Metas diarias" })).toBeInTheDocument();
  });
});
