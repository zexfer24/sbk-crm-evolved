import { describe, expect, it } from "vitest";

/**
 * Resguardos de la HOJA del Dashboard (V-T15, 3/12/2026): jsdom no calcula layout, así que lo que depende de la
 * cascada y del tema se fija mirando el CSS (mismo patrón que `paneles-css.test.ts` y `ventas-saint-css.test.ts`).
 */

async function leer(ruta: string) {
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  return readFile(join(process.cwd(), ruta), "utf8");
}

const RUTA = "src/components/paneles/dashboard/dashboard.css";

function reglas(css: string) {
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return Array.from(sinComentarios.matchAll(/([^{}]+)\{([^}]*)\}/g)).map(([, selector, cuerpo]) => ({ selector: selector.trim(), cuerpo }));
}

describe("dashboard.css (V-T15)", () => {
  it("no reordena las celdas en el celular: la página se lee en el orden del documento", async () => {
    const todas = reglas(await leer(RUTA));
    const conOrder = todas.filter((r) => /(^|\n|;)\s*order\s*:/.test(r.cuerpo));
    expect(conOrder.map((r) => r.selector)).toEqual([]);
  });

  it("ningún color literal: solo tokens (los dos temas salen solos)", async () => {
    const css = (await leer(RUTA)).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g)).toBeNull();
  });

  it("el editor de la meta, dentro de la tarjeta oscura, redefine sus tokens con los del héroe", async () => {
    const regla = reglas(await leer(RUTA)).find((r) => r.selector === ".pd-hero__meta");
    expect(regla, "falta la regla .pd-hero__meta").toBeDefined();
    for (const token of ["--lm-ink", "--lm-muted", "--lm-sunken", "--lm-line"]) {
      expect(regla!.cuerpo, token).toMatch(new RegExp(token + String.raw`:\s*var\(--pn-hero-`));
    }
  });

  it("la barra de la meta usa los tokens del héroe, no los de la superficie clara", async () => {
    const todas = reglas(await leer(RUTA));
    const pista = todas.find((r) => r.selector === ".pd-meta__barra");
    const relleno = todas.find((r) => r.selector === ".pd-meta__relleno");
    expect(pista?.cuerpo).toMatch(/var\(--pn-hero-pista\)/);
    expect(relleno?.cuerpo).toMatch(/var\(--pn-hero-bien\)/);
  });

  it("no quedan estilos de lo que se retiró: tablero mensual, mini barras, proyección ni la sección facturada vieja", async () => {
    const css = await leer(RUTA);
    for (const clase of [".pd-mes", ".pd-meses", ".pd-tablero", ".pd-minibarras", ".pd-proyeccion", ".pd-facturado__", ".pd-celda--rendimiento"]) {
      expect(css.includes(clase), clase).toBe(false);
    }
  });

  // Visto en pantalla el 3/12/2026: la regla general `.pd-leyenda-ritmo > span::before` (más específica) pisaba la de
  // la meta y la leyenda «Meta» salía verde y continua, igual que «Facturado».
  it("la leyenda de la meta va punteada con una regla tan específica como la general", async () => {
    const css = await leer(RUTA);
    const regla = css.match(/\.pd-leyenda-ritmo > \.pd-leyenda-ritmo__meta::before\s*\{([^}]*)\}/);
    expect(regla).not.toBeNull();
    expect(regla![1]).toMatch(/border-top-style:\s*dashed/);
    expect(regla![1]).toMatch(/border-top-color:\s*var\(--pn-hero-fg\)/);
  });
});
