import { describe, expect, it } from "vitest";

/**
 * La lista de pedidos a 390 px (V-T7, 2/12/2026). jsdom no calcula layout, así que este
 * test mira la HOJA (mismo patrón que `ventas-saint-css.test.ts`): la fila es una tarjeta
 * cuando la tabla es angosta, nada desborda y los colores salen de los tokens de tema.
 */

async function leer(ruta: string) {
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  return readFile(join(process.cwd(), ruta), "utf8");
}

const RUTA = "src/components/ventas-saint/pedidos.css";

function bloque(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regla = new RegExp(`(?:^|[}/])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  expect(regla, `no se encontró la regla \`${selector}\``).not.toBeNull();
  return regla![1];
}

describe("la hoja de estilos de los pedidos", () => {
  it("no usa colores literales: solo tokens de tema", async () => {
    const css = (await leer(RUTA)).replace(/\/\*[\s\S]*?\*\//g, "");

    // `rgb(var(--lm-hot-rgb) / 0.12)` es un token con transparencia (como en paneles.css): vale.
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\((?!\s*var\()/);
  });

  it("la tabla se vuelve tarjeta por SU ancho (sirve en el teléfono y dentro de una hoja)", async () => {
    const css = await leer(RUTA);

    expect(bloque(css, ".pe-tabla")).toMatch(/container-type:\s*inline-size\s*;/);
    const tarjeta = /@container\s*\(max-width:\s*\d+px\)\s*\{([\s\S]*)\n\}/.exec(css);
    expect(tarjeta, "falta el bloque @container de la tarjeta").not.toBeNull();
    expect(tarjeta![1]).toMatch(/\.pe-cab\s*\{\s*display:\s*none/);
    expect(tarjeta![1]).toMatch(/\.pe-fila\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(tarjeta![1]).toMatch(/\.pe-celda\[data-label\]::before\s*\{[^}]*content:\s*attr\(data-label\)/);
  });

  it("las filas y las celdas se pueden encoger: ninguna ensancha la página", async () => {
    const css = await leer(RUTA);

    expect(bloque(css, ".pe-lista")).toMatch(/min-width:\s*0\s*;/);
    expect(bloque(css, ".pe-celda")).toMatch(/min-width:\s*0\s*;/);
    expect(bloque(css, ".pe-lista-pedidos")).toMatch(/min-width:\s*0\s*;/);
  });

  it("la fila se ve enfocada con el teclado", async () => {
    const css = await leer(RUTA);

    expect(css).toMatch(/\.pe-fila:focus-visible\s*\{[^}]*outline:/);
  });

  it("a .lm-pills nunca se le pone overflow directo", async () => {
    const css = await leer(RUTA);
    const reglas = Array.from(css.matchAll(/([^{}]+)\{([^}]*)\}/g));

    for (const [, selector, cuerpo] of reglas) {
      if (/\.lm-pills/.test(selector)) expect(cuerpo, `${selector.trim()} con overflow`).not.toMatch(/overflow/);
    }
  });

  it("quien monta las píldoras de los pedidos las envuelve en .pn-scroll", async () => {
    const fuente = await leer("src/components/ventas-saint/pedidos.tsx");

    expect(fuente).toMatch(/<div className="pn-scroll">\s*<SlidingPills/);
  });
});
