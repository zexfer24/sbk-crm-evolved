/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { resolverPeriodo, type PeriodoResuelto } from "@/lib/ventas-saint/periodos";
import { ControlPeriodo } from "./control-periodo";

/**
 * «Ventas SAINT» (2/12/2026), V-T5: el selector de período. La URL es la fuente de
 * verdad (como en los paneles): cada cambio es un `router.replace` con `{scroll:false}`
 * que conserva lo demás —sobre todo `?vista=`— y el rango libre solo viaja con
 * `periodo=rango`.
 */

const replace = vi.fn();
let consulta = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/ventas-saint",
  useSearchParams: () => new URLSearchParams(consulta),
}));

const AHORA = new Date("2026-12-04T14:20:00-04:00");
const periodoDe = (params: { periodo?: string; desde?: string; hasta?: string }): PeriodoResuelto =>
  resolverPeriodo(params, AHORA);
const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });

function urlLlamada(n = 0) {
  const [url, opciones] = replace.mock.calls[n];
  const [ruta, buscado] = String(url).split("?");
  return { ruta, params: new URLSearchParams(buscado), opciones };
}

beforeEach(() => {
  replace.mockClear();
  consulta = "";
});

describe("ControlPeriodo", () => {
  it("ofrece Hoy, 7 días, 30 días, Este mes, Este año y Del–al, con el período actual marcado", () => {
    render(<ControlPeriodo periodo={periodoDe({ periodo: "30d" })} />);

    const grupo = screen.getByRole("group", { name: "Período" });
    const botones = Array.from(grupo.querySelectorAll("button:not([tabindex='-1'])")).map((b) => b.textContent);
    expect(botones).toEqual(["Hoy", "7 días", "30 días", "Este mes", "Este año", "Del–al"]);
    expect(screen.getByRole("button", { name: "30 días" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Hoy" })).toHaveAttribute("aria-pressed", "false");
  });

  it("elegir un período reemplaza la URL conservando la vista, sin saltar al inicio", async () => {
    consulta = "vista=online";
    render(<ControlPeriodo periodo={periodoDe({})} />);

    await usuario().click(screen.getByRole("button", { name: "7 días" }));

    expect(replace).toHaveBeenCalledTimes(1);
    const { ruta, params, opciones } = urlLlamada();
    expect(ruta).toBe("/ventas-saint");
    expect(params.get("periodo")).toBe("7d");
    expect(params.get("vista")).toBe("online");
    expect(opciones).toEqual({ scroll: false });
  });

  it("al salir de un rango libre se descartan desde y hasta", async () => {
    consulta = "periodo=rango&desde=2026-12-01&hasta=2026-12-03&vista=tienda";
    render(<ControlPeriodo periodo={periodoDe({ periodo: "rango", desde: "2026-12-01", hasta: "2026-12-03" })} />);

    await usuario().click(screen.getByRole("button", { name: "Este mes" }));

    const { params } = urlLlamada();
    expect(params.get("periodo")).toBe("mes");
    expect(params.has("desde")).toBe(false);
    expect(params.has("hasta")).toBe(false);
    expect(params.get("vista")).toBe("tienda");
  });

  it("Del–al muestra las dos fechas y el botón Aplicar, sin navegar todavía", async () => {
    render(<ControlPeriodo periodo={periodoDe({})} />);
    expect(screen.queryByLabelText("Desde")).toBeNull();

    await usuario().click(screen.getByRole("button", { name: "Del–al" }));

    expect(screen.getByLabelText("Desde")).toHaveAttribute("type", "date");
    expect(screen.getByLabelText("Hasta")).toHaveAttribute("type", "date");
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("Aplicar manda periodo=rango con las dos fechas y conserva la vista", async () => {
    consulta = "vista=online";
    const u = usuario();
    render(<ControlPeriodo periodo={periodoDe({})} />);

    await u.click(screen.getByRole("button", { name: "Del–al" }));
    await u.type(screen.getByLabelText("Desde"), "2026-12-01");
    await u.type(screen.getByLabelText("Hasta"), "2026-12-03");
    await u.click(screen.getByRole("button", { name: "Aplicar" }));

    expect(replace).toHaveBeenCalledTimes(1);
    const { params, opciones } = urlLlamada();
    expect(params.get("periodo")).toBe("rango");
    expect(params.get("desde")).toBe("2026-12-01");
    expect(params.get("hasta")).toBe("2026-12-03");
    expect(params.get("vista")).toBe("online");
    expect(opciones).toEqual({ scroll: false });
  });

  it("con un rango en la URL las fechas ya están visibles y rellenas", () => {
    consulta = "periodo=rango&desde=2026-12-01&hasta=2026-12-03";
    render(<ControlPeriodo periodo={periodoDe({ periodo: "rango", desde: "2026-12-01", hasta: "2026-12-03" })} />);

    expect(screen.getByLabelText("Desde")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("Hasta")).toHaveValue("2026-12-03");
    expect(screen.getByRole("button", { name: "Del–al" })).toHaveAttribute("aria-pressed", "true");
  });

  it("un rango inválido muestra el aviso, sigue mostrando lo que el usuario escribió y no oculta Aplicar", () => {
    consulta = "periodo=rango&desde=2026-12-03&hasta=2026-12-01";
    const periodo = periodoDe({ periodo: "rango", desde: "2026-12-03", hasta: "2026-12-01" });
    expect(periodo.error).toBeTruthy();

    render(<ControlPeriodo periodo={periodo} />);

    expect(screen.getByRole("alert")).toHaveTextContent(periodo.error!);
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-12-03");
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeInTheDocument();
  });

  it("sin error no hay aviso", () => {
    render(<ControlPeriodo periodo={periodoDe({ periodo: "7d" })} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("los períodos van en un carril con scroll propio (.pn-scroll), nunca overflow directo en .lm-pills", () => {
    const { container } = render(<ControlPeriodo periodo={periodoDe({})} />);

    const pills = container.querySelector(".lm-pills")!;
    expect(pills.parentElement).toHaveClass("pn-scroll");
  });
});
