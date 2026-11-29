/** @vitest-environment jsdom */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TrainingPanel } from "@/components/agent-control/training-panel";
import { ConfigWriteDeniedError } from "@/lib/config-write";
import { ENTRENAMIENTO } from "@/lib/seba2/autorrevision";
import { datosDeEntrenamientoFromRpc } from "@/lib/training";
import type { Agent } from "@/lib/types";

/**
 * Pestaña «Entrenamiento» de Control IA (T5 de «Seba v2 entrena 48 h en la
 * sombra», 29/11/2026). La lectura y las dos mutaciones se mockean con sus
 * firmas reales; el criterio de «terminado» NO se mockea: corre el de
 * `seba2/autorrevision.ts`, que es la única fuente.
 */

const fetchSombraEntrenamientoMock = vi.fn();
vi.mock("@/lib/shadow-data", () => ({
  fetchSombraEntrenamiento: (...args: unknown[]) => fetchSombraEntrenamientoMock(...args),
}));

const iniciarEntrenamientoMock = vi.fn();
const registrarReinicioEntrenamientoMock = vi.fn();
vi.mock("@/lib/mutations", () => ({
  iniciarEntrenamiento: (...args: unknown[]) => iniciarEntrenamientoMock(...args),
  registrarReinicioEntrenamiento: (...args: unknown[]) => registrarReinicioEntrenamientoMock(...args),
}));

const FAKE_CLIENT = { fakeClient: true };
vi.mock("@/lib/supabase/client", () => ({ createClient: () => FAKE_CLIENT }));

const successToast = vi.fn();
const dangerToast = vi.fn();
vi.mock("@heroui/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@heroui/react")>();
  return {
    ...real,
    toast: { success: (...a: unknown[]) => successToast(...a), danger: (...a: unknown[]) => dangerToast(...a) },
  };
});

const SUPERVISOR: Agent = {
  id: "sup-1",
  displayName: "Rosa",
  fullName: "Rosa Pérez",
  avatarUrl: null,
  role: "supervisor",
  isActive: true,
};

const HORA = 3_600_000;
const haceHoras = (h: number) => new Date(Date.now() - h * HORA).toISOString();
const horaEnPunto = (h: number) => new Date(Math.floor((Date.now() - h * HORA) / HORA) * HORA).toISOString();

/** Lo que devuelve `sombra_entrenamiento`, ya mapeado. */
function datos(over: Record<string, unknown> = {}) {
  return datosDeEntrenamientoFromRpc({
    inicio: null,
    reinicios: [],
    por_hora: [],
    por_regla: [],
    ultimos: [],
    fallas_at: [],
    humanas: [],
    corridas: [],
    gasto_hoy: 0.5,
    tope_diario: 5,
    ...over,
  });
}

/** Un entrenamiento que cumple todo el criterio de `evaluarEntrenamiento`. */
function datosTerminados() {
  return datos({
    inicio: haceHoras(50),
    por_hora: [{ hora: horaEnPunto(3), busqueda: 210, limpio: 210, dudoso: 0, falla: 0 }],
    humanas: Array.from({ length: ENTRENAMIENTO.minHumanas }, (_, i) => ({
      draft_id: `d${i}`,
      draft_created_at: haceHoras(5),
      reviewed_at: haceHoras(4),
      veredicto: "igual",
      error_tipo: null,
    })),
    corridas: [
      {
        tipo: "reproduccion",
        created_at: haceHoras(1),
        resumen: { fallas: 0, casosVenta: 50, ventaCotizados: 40, ventaAciertos: 40, descartados: 1 },
        costo_usd: 0.8,
      },
    ],
  });
}

function montar(over: Partial<React.ComponentProps<typeof TrainingPanel>> = {}) {
  const onVerEnSombra = vi.fn();
  render(<TrainingPanel currentAgent={SUPERVISOR} onVerEnSombra={onVerEnSombra} {...over} />);
  return { onVerEnSombra };
}

beforeEach(() => {
  vi.clearAllMocks();
  iniciarEntrenamientoMock.mockResolvedValue("2026-11-29T12:00:00.000Z");
  registrarReinicioEntrenamientoMock.mockResolvedValue(["2026-11-29T12:00:00.000Z"]);
});

describe("TrainingPanel — estados", () => {
  it("sin iniciar: lo dice, pinta — en las tarjetas y ofrece iniciar (y no registrar reinicio)", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datos());
    montar();

    expect(await screen.findByTestId("tr-estado")).toHaveTextContent("Sin iniciar");
    expect(screen.getByTestId("tr-card-busquedas")).toHaveTextContent("—");
    expect(screen.getByTestId("tr-card-fallas")).toHaveTextContent("—");
    expect(screen.getByTestId("tr-card-humanas")).toHaveTextContent("—");
    expect(screen.getByRole("button", { name: "Iniciar entrenamiento" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Registrar reinicio/ })).not.toBeInTheDocument();
    expect(screen.getByTestId("tr-faltan")).toHaveTextContent("Falta iniciar el entrenamiento");
  });

  it("en curso: reloj, ventana limpia y tarjetas con lo medido", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(
      datos({
        inicio: haceHoras(12),
        por_hora: [{ hora: horaEnPunto(2), busqueda: 30, limpio: 25, dudoso: 4, falla: 1 }],
        fallas_at: [haceHoras(2)],
      })
    );
    montar();

    expect(await screen.findByTestId("tr-estado")).toHaveTextContent("En curso");
    expect(screen.getByTestId("tr-reloj")).toHaveTextContent("Han pasado 12,0 h de 48");
    // La falla de hace 2 h reinicia la ventana limpia.
    expect(screen.getByTestId("tr-ventana")).toHaveTextContent(/Ventana limpia: 2,0 h de 24 \(desde /);
    expect(screen.getByTestId("tr-card-busquedas")).toHaveTextContent("30");
    expect(screen.getByTestId("tr-card-fallas")).toHaveTextContent("1");
    expect(screen.getByTestId("tr-card-dudosos")).toHaveTextContent("4");
    expect(within(screen.getByTestId("tr-faltan")).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Registrar reinicio/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Iniciar entrenamiento" })).not.toBeInTheDocument();
  });

  it("terminado: cumple el criterio y la lista de lo que falta dice que no falta nada", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datosTerminados());
    montar();

    expect(await screen.findByTestId("tr-estado")).toHaveTextContent("Terminado");
    expect(screen.getByTestId("tr-faltan")).toHaveTextContent("Nada: el entrenamiento cumplió el criterio.");
    expect(screen.getByTestId("tr-card-venta")).toHaveTextContent("100,0 %");
  });

  it("gasto y tope sin leer se pintan —, nunca $0,00", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datos({ inicio: haceHoras(1), gasto_hoy: null, tope_diario: null }));
    montar();

    await screen.findByTestId("tr-estado");
    expect(screen.getByTestId("tr-card-gasto")).toHaveTextContent("—");
    expect(screen.getByTestId("tr-card-gasto")).not.toHaveTextContent("$0");
  });

  it("gasto contra el tope", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datos({ inicio: haceHoras(1), gasto_hoy: 1.25, tope_diario: 5 }));
    montar();

    await screen.findByTestId("tr-estado");
    expect(screen.getByTestId("tr-card-gasto")).toHaveTextContent("$1,25 de $5,00");
  });

  it("sin venta contrastable el acierto contra ventas es —", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datos({ inicio: haceHoras(10) }));
    montar();

    await screen.findByTestId("tr-estado");
    expect(screen.getByTestId("tr-card-venta")).toHaveTextContent("—");
  });

  it("el tope de búsquedas y de revisiones sale del criterio (ENTRENAMIENTO), no de un número propio", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datos({ inicio: haceHoras(10) }));
    montar();

    await screen.findByTestId("tr-estado");
    expect(screen.getByTestId("tr-card-busquedas")).toHaveTextContent(`/ ${ENTRENAMIENTO.minBusquedasVivo}`);
    expect(screen.getByTestId("tr-card-humanas")).toHaveTextContent(`/ ${ENTRENAMIENTO.minHumanas}`);
  });

  it("los topes del criterio son los literales 200 y 60", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datos({ inicio: haceHoras(10) }));
    montar();

    await screen.findByTestId("tr-estado");
    expect(screen.getByTestId("tr-card-busquedas")).toHaveTextContent("/ 200");
    expect(screen.getByTestId("tr-card-humanas")).toHaveTextContent("/ 60");
  });
});

describe("TrainingPanel — carga", () => {
  it("falta la migración: lo dice con su número", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(null);
    montar();

    expect(await screen.findByText(/falta aplicar la migración 20261129010000/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Iniciar entrenamiento" })).not.toBeInTheDocument();
  });

  it("un error de lectura se avisa con Reintentar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchSombraEntrenamientoMock.mockRejectedValueOnce(new Error("timeout"));
    fetchSombraEntrenamientoMock.mockResolvedValue(datos());
    montar();

    expect(await screen.findByRole("alert")).toHaveTextContent(/No se pudo cargar el entrenamiento/);
    await userEvent.setup({ delay: null }).click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByTestId("tr-estado")).toHaveTextContent("Sin iniciar");
  });

  it("pide los datos de las últimas 48 horas", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datos());
    const antes = Date.now();
    montar();

    await screen.findByTestId("tr-estado");
    const [client, desde] = fetchSombraEntrenamientoMock.mock.calls[0];
    expect(client).toBe(FAKE_CLIENT);
    const dif = antes - Date.parse(desde as string);
    expect(dif).toBeGreaterThanOrEqual(48 * HORA - 5_000);
    expect(dif).toBeLessThanOrEqual(48 * HORA + 5_000);
  });
});

describe("TrainingPanel — detalle", () => {
  it("fallas por regla con la etiqueta legible", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(
      datos({
        inicio: haceHoras(10),
        por_regla: [
          { regla: "precio_fuera_de_inventario", tipo: "falla", n: 3 },
          { regla: "guarda_disparada", tipo: "dudoso", n: 7 },
        ],
      })
    );
    montar();

    const tabla = await screen.findByRole("table", { name: "Hallazgos por regla" });
    expect(within(tabla).getByText("Precio fuera del inventario")).toBeInTheDocument();
    expect(within(tabla).getByText("Guarda disparada")).toBeInTheDocument();
    expect(within(tabla).getByText("7")).toBeInTheDocument();
  });

  it("últimas fallas y dudosos: cada una lleva a la pestaña Sombra con su id", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(
      datos({
        inicio: haceHoras(10),
        ultimos: [
          { id: "d1", conversation_id: "c1", created_at: haceHoras(1), veredicto: "falla", reglas: ["existencia_sin_busqueda"] },
          { id: "d2", conversation_id: "c2", created_at: haceHoras(2), veredicto: "dudoso", reglas: ["guarda_disparada"] },
        ],
      })
    );
    const { onVerEnSombra } = montar();

    const lista = await screen.findByRole("list", { name: "Últimas fallas y dudosos" });
    const items = within(lista).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText("Existencia sin búsqueda")).toBeInTheDocument();

    await userEvent.setup({ delay: null }).click(within(items[1]).getByRole("button", { name: /Ver en Sombra/ }));
    expect(onVerEnSombra).toHaveBeenCalledWith("d2");
  });

  it("última reproducción y última autorrevisión con fecha, costo y números", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(
      datos({
        inicio: haceHoras(10),
        corridas: [
          { tipo: "autorrevision", created_at: haceHoras(2), resumen: { revisados: 120 }, costo_usd: 0.12 },
          {
            tipo: "reproduccion",
            created_at: haceHoras(1),
            resumen: { fallas: 2, casosVenta: 50, ventaCotizados: 40, ventaAciertos: 38, descartados: 3 },
            costo_usd: 0.8,
          },
        ],
      })
    );
    montar();

    const repro = await screen.findByTestId("tr-corrida-reproduccion");
    expect(repro).toHaveTextContent("$0,80");
    expect(repro).toHaveTextContent("38");
    expect(repro).toHaveTextContent("50");
    const auto = screen.getByTestId("tr-corrida-autorrevision");
    expect(auto).toHaveTextContent("$0,12");
    expect(auto).toHaveTextContent("120");
  });

  it("sin ninguna corrida lo dice, sin inventar números", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(datos({ inicio: haceHoras(10) }));
    montar();

    expect(await screen.findByTestId("tr-corrida-reproduccion")).toHaveTextContent("Todavía no hay una corrida");
    expect(screen.getByTestId("tr-corrida-autorrevision")).toHaveTextContent("Todavía no hay una corrida");
  });

  it("el gráfico por hora trae una tabla equivalente con las 48 horas", async () => {
    fetchSombraEntrenamientoMock.mockResolvedValue(
      datos({ inicio: haceHoras(10), por_hora: [{ hora: horaEnPunto(2), busqueda: 5, limpio: 3, dudoso: 1, falla: 1 }] })
    );
    montar();

    const tabla = await screen.findByRole("table", { name: "Borradores por hora" });
    expect(within(tabla).getAllByRole("row")).toHaveLength(48 + 1);
    expect(screen.getByRole("img", { name: /Borradores revisados por hora/ })).toBeInTheDocument();
  });
});

describe("TrainingPanel — iniciar y registrar reinicio", () => {
  it("iniciar pide confirmación y pasa pasarASombra = false por defecto", async () => {
    const user = userEvent.setup({ delay: null });
    fetchSombraEntrenamientoMock.mockResolvedValue(datos());
    montar();

    await user.click(await screen.findByRole("button", { name: "Iniciar entrenamiento" }));
    expect(iniciarEntrenamientoMock).not.toHaveBeenCalled();
    expect(screen.getByText(/Empieza a contar 48 h desde ahora/)).toBeInTheDocument();
    expect(screen.getByText(/¿Pasar también Seba v2 a modo sombra\?/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => expect(iniciarEntrenamientoMock).toHaveBeenCalledWith(FAKE_CLIENT, SUPERVISOR, { pasarASombra: false }));
    expect(successToast).toHaveBeenCalled();
  });

  it("marcar la casilla pasa pasarASombra = true", async () => {
    const user = userEvent.setup({ delay: null });
    fetchSombraEntrenamientoMock.mockResolvedValue(datos());
    montar();

    await user.click(await screen.findByRole("button", { name: "Iniciar entrenamiento" }));
    await user.click(screen.getByRole("checkbox", { name: /Pasar también Seba v2 a modo sombra/ }));
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => expect(iniciarEntrenamientoMock).toHaveBeenCalledWith(FAKE_CLIENT, SUPERVISOR, { pasarASombra: true }));
  });

  it("cancelar no escribe nada", async () => {
    const user = userEvent.setup({ delay: null });
    fetchSombraEntrenamientoMock.mockResolvedValue(datos());
    montar();

    await user.click(await screen.findByRole("button", { name: "Iniciar entrenamiento" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(iniciarEntrenamientoMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Confirmar" })).not.toBeInTheDocument();
  });

  it("registrar reinicio pide confirmación y llama a la mutación", async () => {
    const user = userEvent.setup({ delay: null });
    fetchSombraEntrenamientoMock.mockResolvedValue(datos({ inicio: haceHoras(10) }));
    montar();

    await user.click(await screen.findByRole("button", { name: /Registrar reinicio/ }));
    expect(registrarReinicioEntrenamientoMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => expect(registrarReinicioEntrenamientoMock).toHaveBeenCalledWith(FAKE_CLIENT, SUPERVISOR));
    expect(successToast).toHaveBeenCalled();
  });

  it("si la base ignora la escritura (RLS) el toast dice quién puede, no un error genérico", async () => {
    const user = userEvent.setup({ delay: null });
    iniciarEntrenamientoMock.mockRejectedValue(new ConfigWriteDeniedError("Solo un supervisor o administrador puede cambiar esto."));
    fetchSombraEntrenamientoMock.mockResolvedValue(datos());
    montar();

    await user.click(await screen.findByRole("button", { name: "Iniciar entrenamiento" }));
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => expect(dangerToast).toHaveBeenCalledWith("Solo un supervisor o administrador puede cambiar esto."));
    expect(successToast).not.toHaveBeenCalled();
  });

  it("un error de red en el reinicio usa el texto genérico", async () => {
    const user = userEvent.setup({ delay: null });
    registrarReinicioEntrenamientoMock.mockRejectedValue(new Error("fetch failed"));
    fetchSombraEntrenamientoMock.mockResolvedValue(datos({ inicio: haceHoras(10) }));
    montar();

    await user.click(await screen.findByRole("button", { name: /Registrar reinicio/ }));
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => expect(dangerToast).toHaveBeenCalledWith("No se pudo registrar el reinicio."));
  });

  it("tras iniciar vuelve a leer los datos", async () => {
    const user = userEvent.setup({ delay: null });
    fetchSombraEntrenamientoMock.mockResolvedValue(datos());
    montar();

    await user.click(await screen.findByRole("button", { name: "Iniciar entrenamiento" }));
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => expect(fetchSombraEntrenamientoMock.mock.calls.length).toBeGreaterThanOrEqual(2));
  });
});
