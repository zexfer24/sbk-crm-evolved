import { describe, expect, it } from "vitest";

/**
 * Resguardos de la HOJA de los paneles (3/12/2026, V-T15): jsdom no calcula layout, así que
 * lo que depende de la cascada se fija mirando el CSS (mismo patrón que `ventas-saint-css.test.ts`).
 */

async function leer(ruta: string) {
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  return readFile(join(process.cwd(), ruta), "utf8");
}

function reglas(css: string) {
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return Array.from(sinComentarios.matchAll(/([^{}]+)\{([^}]*)\}/g)).map(([, selector, cuerpo]) => ({
    selector: selector.trim(),
    cuerpo,
  }));
}

describe("el botón «Refrescar ahora» de la cabecera de los paneles", () => {
  it("su padding en 0 le gana al padding de .pn-boton: el ícono no se aplasta (círculo vacío)", async () => {
    // Causa real (3/12/2026): `.pn-boton--refrescar { padding: 0; width: 26px }` está ANTES que
    // `.pn-boton { padding: 7px 14px }` en la hoja y las dos pesan una clase, así que ganaba la
    // segunda: 28 px de padding horizontal sobre 26 px de ancho dejaban el svg en 0 px.
    const todas = reglas(await leer("src/components/paneles/paneles.css"));
    const refrescar = todas.find((r) => /\.pn-boton--refrescar\s*$/.test(r.selector) && /padding:\s*0\s*;/.test(r.cuerpo));
    expect(refrescar, "no hay regla base de .pn-boton--refrescar con padding: 0").toBeDefined();

    // Para ganarle a `.pn-boton` desde antes en la hoja necesita MÁS especificidad (dos clases)…
    expect(refrescar!.selector).toMatch(/^\.pn-boton\.pn-boton--refrescar$/);
    // …y `.pn-boton` no puede estar declarado con una especificidad mayor.
    const base = todas.find((r) => r.selector === ".pn-boton");
    expect(base).toBeDefined();
  });

  it("el ícono no se encoge dentro del botón", async () => {
    const todas = reglas(await leer("src/components/paneles/paneles.css"));
    const icono = todas.find((r) => /\.pn-boton--refrescar\s*>\s*svg\s*$/.test(r.selector) && /flex-shrink:\s*0/.test(r.cuerpo));
    expect(icono, "falta `flex-shrink: 0` en el svg del botón de refrescar").toBeDefined();
  });
});
