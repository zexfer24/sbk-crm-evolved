import { describe, expect, it } from "vitest";

/**
 * «Ventas SAINT» a 390 px (2/12/2026). jsdom no calcula layout, así que este test mira
 * la HOJA (mismo patrón que `agent-control-css.test.ts`): las pestañas y los períodos
 * scrollean en un carril `.pn-scroll`, y a `.lm-pills` NUNCA se le pone `overflow`
 * directo (la copia activa mediría solo la parte visible y el recorte quedaría corrido).
 */

async function leer(ruta: string) {
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  return readFile(join(process.cwd(), ruta), "utf8");
}

function bloque(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regla = new RegExp(`(?:^|[}/])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  expect(regla, `no se encontró la regla \`${selector}\``).not.toBeNull();
  return regla![1];
}

describe("la hoja de estilos de Ventas SAINT", () => {
  it("ninguna regla le pone overflow a .lm-pills", async () => {
    const css = await leer("src/components/ventas-saint/ventas-saint.css");
    const reglas = Array.from(css.matchAll(/([^{}]+)\{([^}]*)\}/g));

    for (const [, selector, cuerpo] of reglas) {
      if (/\.lm-pills/.test(selector)) expect(cuerpo, `${selector.trim()} con overflow`).not.toMatch(/overflow/);
    }
  });

  it("el carril .pn-scroll (el de las pestañas y los períodos) scrollea en horizontal y se acota", async () => {
    const regla = bloque(await leer("src/components/paneles/paneles.css"), ".pn-scroll");

    expect(regla).toMatch(/overflow-x:\s*auto\s*;/);
    expect(regla).toMatch(/min-width:\s*0\s*;/);
    expect(regla).toMatch(/max-width:\s*100%\s*;/);
  });

  it(".vs-periodo y .vs-fechas se acotan al ancho disponible: las fechas se envuelven, no ensanchan la página", async () => {
    const css = await leer("src/components/ventas-saint/ventas-saint.css");

    for (const selector of [".vs-periodo", ".vs-fechas"]) {
      const regla = bloque(css, selector);
      expect(regla, `${selector} sin min-width: 0`).toMatch(/min-width:\s*0\s*;/);
      expect(regla, `${selector} sin max-width: 100%`).toMatch(/max-width:\s*100%\s*;/);
    }
    expect(bloque(css, ".vs-fechas")).toMatch(/flex-wrap:\s*wrap\s*;/);
  });

  it("no usa colores literales: solo tokens de tema", async () => {
    const css = await leer("src/components/ventas-saint/ventas-saint.css");
    const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");

    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });

  it("quien monta .lm-pills en esta sección lo envuelve en .pn-scroll", async () => {
    for (const ruta of ["control-periodo.tsx", "ventas-saint-view.tsx"]) {
      const fuente = await leer(`src/components/ventas-saint/${ruta}`);
      expect(fuente, ruta).toMatch(/<div className="pn-scroll">\s*<SlidingPills/);
    }
  });
});
