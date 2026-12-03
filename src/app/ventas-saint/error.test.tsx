/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import VentasSaintError from "./error";

// Mismo espejo de mocks que `ventas/error.test.tsx`: `error.tsx` monta `AppRail`.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/ventas-saint",
  useSearchParams: () => new URLSearchParams(),
}));

function fakeChannel() {
  const channel = { on: () => channel, subscribe: () => channel };
  return channel;
}

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { signOut: vi.fn(), getSession: vi.fn().mockResolvedValue({ data: { session: null } }) },
    channel: () => fakeChannel(),
    removeChannel: vi.fn(),
  }),
}));

vi.mock("@heroui/react", async (importOriginal) => {
  const real = await importOriginal<typeof import("@heroui/react")>();
  return { ...real, toast: vi.fn() };
});

describe("VentasSaintError", () => {
  it("muestra el mensaje en español y marca «Ventas SAINT» en el rail", () => {
    render(<VentasSaintError error={new Error("boom")} retry={vi.fn()} />);

    expect(screen.getByText("Ventas SAINT no pudo cargar")).toBeInTheDocument();
    expect(screen.getByLabelText("Ventas SAINT").getAttribute("data-active")).toBe("true");
  });

  it("el botón Reintentar llama a retry() (la prop de este Next es retry, no reset)", () => {
    const retry = vi.fn();
    render(<VentasSaintError error={new Error("boom")} retry={retry} />);

    fireEvent.click(screen.getByRole("button", { name: /reintentar/i }));

    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("avisa el error por consola (no hay lib/log.ts en un boundary de cliente)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("42501 permission denied");

    render(<VentasSaintError error={error} retry={vi.fn()} />);

    expect(spy).toHaveBeenCalledWith(expect.stringContaining("Ventas SAINT"), error);
    spy.mockRestore();
  });

  // Trampa del 9/9/2026: un tercer hijo directo le roba la columna al contenido.
  it("deja exactamente dos hijos directos en .dash-frame (AppRail + el contenido)", () => {
    const { container } = render(<VentasSaintError error={new Error("boom")} retry={vi.fn()} />);

    expect(container.querySelector(".dash-frame")?.childElementCount).toBe(2);
  });
});
