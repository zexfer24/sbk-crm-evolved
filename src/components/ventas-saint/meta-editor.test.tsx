/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigWriteDeniedError } from "@/lib/config-write";
import { MetaEditor } from "./meta-editor";

/**
 * V-T8a (2/12/2026): el lápiz de la meta diaria, que vivía dentro de la tarjeta
 * del Dashboard, ahora es un componente suelto de UN canal. Los textos y la
 * validación son los de siempre; cambian las etiquetas («divisa, sin IVA») y que
 * ya no hay un formulario de dos campos para el resumen: la suma no se escribe.
 */

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, replace: vi.fn(), push: vi.fn() }),
}));

const clienteFalso = { __cliente: true };
vi.mock("@/lib/supabase/client", () => ({ createClient: () => clienteFalso }));

const guardarMetaVenta = vi.fn();
vi.mock("@/lib/mutations", () => ({
  guardarMetaVenta: (...args: unknown[]) => guardarMetaVenta(...args),
}));

vi.mock("@heroui/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@heroui/react")>();
  return { ...real, toast: { success: vi.fn(), danger: vi.fn() } };
});

// 2/12/2026 22:00 en Caracas = 3/12 02:00 UTC: si el día saliera de UTC, sería «2026-12-03».
const AHORA = new Date("2026-12-03T02:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AHORA);
  refresh.mockClear();
  guardarMetaVenta.mockReset();
  guardarMetaVenta.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

const usuario = () => userEvent.setup({ delay: null, pointerEventsCheck: 0 });

describe("MetaEditor", () => {
  it("online: dice su etiqueta y la meta vigente, y el lápiz abre un solo campo con esa etiqueta", async () => {
    const user = usuario();
    render(<MetaEditor canal="online" metaActual={2600} />);

    expect(screen.getByText("Meta diaria online (divisa, sin IVA)")).toBeInTheDocument();
    expect(screen.getByText("$ 2.600")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Editar la meta diaria online" }));
    expect(screen.getByLabelText("Meta diaria online (divisa, sin IVA)")).toHaveValue(2600);
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeInTheDocument();
  });

  it("tienda: la etiqueta es la de tienda y guarda el canal «tienda» con el día de hoy de Caracas", async () => {
    const user = usuario();
    const alGuardar = vi.fn();
    render(<MetaEditor canal="tienda" metaActual={1800} onGuardada={alGuardar} />);

    expect(screen.getByText("Meta diaria de tienda (divisa, sin IVA)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Editar la meta diaria de tienda" }));
    const campo = screen.getByLabelText("Meta diaria de tienda (divisa, sin IVA)");
    await user.clear(campo);
    await user.type(campo, "2000.5");
    await user.click(screen.getByRole("button", { name: "Guardar meta" }));

    await waitFor(() => expect(guardarMetaVenta).toHaveBeenCalledTimes(1));
    expect(guardarMetaVenta).toHaveBeenCalledWith(clienteFalso, "tienda", 2000.5, "2026-12-02");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(alGuardar).toHaveBeenCalledTimes(1);
    const { toast } = await import("@heroui/react");
    expect(toast.success).toHaveBeenCalledWith("Meta guardada.");
    // Guardada, el formulario se cierra.
    expect(screen.queryByLabelText("Meta diaria de tienda (divisa, sin IVA)")).toBeNull();
  });

  it("online: guarda el canal «online»", async () => {
    const user = usuario();
    render(<MetaEditor canal="online" metaActual={2600} />);
    await user.click(screen.getByRole("button", { name: "Editar la meta diaria online" }));
    const campo = screen.getByLabelText("Meta diaria online (divisa, sin IVA)");
    await user.clear(campo);
    await user.type(campo, "2700");
    await user.click(screen.getByRole("button", { name: "Guardar meta" }));

    await waitFor(() => expect(guardarMetaVenta).toHaveBeenCalledTimes(1));
    expect(guardarMetaVenta).toHaveBeenCalledWith(clienteFalso, "online", 2700, "2026-12-02");
  });

  it("sin meta todavía dice «Sin meta» (no 0) y el campo arranca vacío", async () => {
    const user = usuario();
    render(<MetaEditor canal="online" metaActual={null} />);
    expect(screen.getByText("Sin meta")).toBeInTheDocument();
    expect(screen.queryByText("$ 0,00")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Editar la meta diaria online" }));
    expect(screen.getByLabelText("Meta diaria online (divisa, sin IVA)")).toHaveValue(null);
  });

  it("rechaza una meta que no es un monto positivo antes de llamar a la base", async () => {
    const user = usuario();
    render(<MetaEditor canal="online" metaActual={2600} />);
    await user.click(screen.getByRole("button", { name: "Editar la meta diaria online" }));
    const campo = screen.getByLabelText("Meta diaria online (divisa, sin IVA)");
    await user.clear(campo);
    await user.type(campo, "0");
    await user.click(screen.getByRole("button", { name: "Guardar meta" }));

    expect(guardarMetaVenta).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("La meta tiene que ser un monto en dólares mayor que cero.");
  });

  it("si no se puede guardar, avisa con el motivo, no refresca ni avisa que se guardó", async () => {
    const user = usuario();
    const alGuardar = vi.fn();
    guardarMetaVenta.mockRejectedValue(new ConfigWriteDeniedError());
    render(<MetaEditor canal="tienda" metaActual={1800} onGuardada={alGuardar} />);
    await user.click(screen.getByRole("button", { name: "Editar la meta diaria de tienda" }));
    await user.click(screen.getByRole("button", { name: "Guardar meta" }));

    const { toast } = await import("@heroui/react");
    await waitFor(() => expect(toast.danger).toHaveBeenCalled());
    expect(guardarMetaVenta).toHaveBeenCalledWith(clienteFalso, "tienda", 1800, "2026-12-02");
    expect(refresh).not.toHaveBeenCalled();
    expect(alGuardar).not.toHaveBeenCalled();
    // El formulario sigue abierto para reintentar.
    expect(screen.getByLabelText("Meta diaria de tienda (divisa, sin IVA)")).toBeInTheDocument();
  });

  it("Cancelar cierra el formulario sin guardar", async () => {
    const user = usuario();
    render(<MetaEditor canal="online" metaActual={2600} />);
    await user.click(screen.getByRole("button", { name: "Editar la meta diaria online" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(guardarMetaVenta).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Editar la meta diaria online" })).toBeInTheDocument();
  });
});
