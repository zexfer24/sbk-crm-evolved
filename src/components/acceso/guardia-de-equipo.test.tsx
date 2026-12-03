/** @vitest-environment jsdom */
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

/**
 * T3: la guardia es un componente que devuelve `null` (no es un hijo de más del
 * grid de ningún padre: trampa del fragmento del 9/9/2026) y arranca el ciclo
 * de `acceso/guardia.ts` una sola vez por montaje. El ciclo en sí se prueba en
 * `lib/acceso/guardia.test.ts`; acá solo el cableado de React.
 */

let rutaActual = "/inbox";
vi.mock("next/navigation", () => ({
  usePathname: () => rutaActual,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ marca: "cliente-falso" }),
}));

const detenerMock = vi.fn();
const iniciarGuardiaMock = vi.fn<(deps: unknown) => () => void>(() => detenerMock);
vi.mock("@/lib/acceso/guardia", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/acceso/guardia")>()),
  iniciarGuardia: (deps: unknown) => iniciarGuardiaMock(deps),
}));

const { GuardiaDeEquipo } = await import("@/components/acceso/guardia-de-equipo");

beforeEach(() => {
  rutaActual = "/inbox";
  detenerMock.mockClear();
  iniciarGuardiaMock.mockClear();
});

describe("GuardiaDeEquipo", () => {
  it("no pinta nada: ni un nodo (no le roba columnas a ningún grid)", () => {
    const { container } = render(<GuardiaDeEquipo />);

    expect(container.childElementCount).toBe(0);
    expect(container.innerHTML).toBe("");
  });

  it("arranca la guardia una vez, con el cliente del navegador", () => {
    render(<GuardiaDeEquipo />);

    expect(iniciarGuardiaMock).toHaveBeenCalledTimes(1);
    const deps = iniciarGuardiaMock.mock.calls[0][0] as { supabase: unknown };
    expect(deps.supabase).toEqual({ marca: "cliente-falso" });
  });

  it.each(["/login", "/equipo", "/equipo/otra", "/seguridad", "/seguridad/equipos"])("en %s no hace nada", (ruta) => {
    rutaActual = ruta;

    render(<GuardiaDeEquipo />);

    expect(iniciarGuardiaMock).not.toHaveBeenCalled();
  });

  it("un prefijo parecido (/loginx, /equipos) SÍ la arranca", () => {
    rutaActual = "/equipos";
    render(<GuardiaDeEquipo />);

    expect(iniciarGuardiaMock).toHaveBeenCalledTimes(1);
  });

  it("al desmontar detiene todo", () => {
    const { unmount } = render(<GuardiaDeEquipo />);

    unmount();

    expect(detenerMock).toHaveBeenCalledTimes(1);
  });

  it("StrictMode (montar, desmontar, montar) deja UNA guardia viva", () => {
    render(
      <StrictMode>
        <GuardiaDeEquipo />
      </StrictMode>
    );

    expect(iniciarGuardiaMock).toHaveBeenCalledTimes(2);
    expect(detenerMock).toHaveBeenCalledTimes(1);
  });

  it("navegar entre páginas normales no la reinicia", () => {
    const { rerender } = render(<GuardiaDeEquipo />);

    rutaActual = "/clientes";
    rerender(<GuardiaDeEquipo />);

    expect(iniciarGuardiaMock).toHaveBeenCalledTimes(1);
    expect(detenerMock).not.toHaveBeenCalled();
  });

  it("pasar del /login al CRM la arranca; volver a /login la detiene", () => {
    rutaActual = "/login";
    const { rerender } = render(<GuardiaDeEquipo />);
    expect(iniciarGuardiaMock).not.toHaveBeenCalled();

    rutaActual = "/";
    rerender(<GuardiaDeEquipo />);
    expect(iniciarGuardiaMock).toHaveBeenCalledTimes(1);

    rutaActual = "/login";
    rerender(<GuardiaDeEquipo />);
    expect(detenerMock).toHaveBeenCalledTimes(1);
  });
});
