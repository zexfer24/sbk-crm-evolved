import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

/**
 * T3: la guardia de equipo se monta UNA vez, en el layout raíz (`<GuardiaDeEquipo />`
 * devuelve `null`; ver su archivo). Se recorre el árbol que devuelve `RootLayout`
 * en vez de renderizarlo: `<html>` no se puede montar dentro de jsdom.
 */

vi.mock("next/font/local", () => ({
  default: () => ({ variable: "fuente-falsa" }),
}));
vi.mock("@heroui/react", () => ({ Toast: { Provider: () => null } }));
vi.mock("./globals.css", () => ({}));
vi.mock("@/components/acceso/guardia-de-equipo", () => ({ GuardiaDeEquipo: () => null }));

function contar(nodo: ReactNode, tipo: unknown): number {
  if (Array.isArray(nodo)) return nodo.reduce<number>((n, hijo) => n + contar(hijo, tipo), 0);
  if (!isValidElement(nodo)) return 0;
  const propios = nodo.type === tipo ? 1 : 0;
  return propios + contar((nodo.props as { children?: ReactNode }).children, tipo);
}

describe("RootLayout", () => {
  it("monta la guardia de equipo exactamente una vez", async () => {
    const { default: RootLayout } = await import("./layout");
    const { GuardiaDeEquipo } = await import("@/components/acceso/guardia-de-equipo");

    const arbol = RootLayout({ children: <main>contenido</main> } as never);

    expect(contar(arbol, GuardiaDeEquipo)).toBe(1);
  });
});
