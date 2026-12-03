import { describe, expect, it } from "vitest";

/**
 * Revisión visual de «Ventas SAINT» (3/12/2026). jsdom no calcula layout, así que cada regla CSS
 * de esta ronda se fija mirando la HOJA (mismo patrón que `ventas-saint-css.test.ts`); la medida
 * real se tomó en el navegador, a 1440 y a 390 px, en claro y oscuro.
 */

async function leer(ruta: string) {
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  return readFile(join(process.cwd(), ruta), "utf8");
}

const VS = "src/components/ventas-saint/ventas-saint.css";
const PE = "src/components/ventas-saint/pedidos.css";
const VM = "src/components/ventas-saint/metas.css";

/** El cuerpo de la regla cuyo selector es EXACTAMENTE `selector` (o lo lleva en una lista). */
function cuerpo(css: string, selector: string): string {
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const reglas = Array.from(sinComentarios.matchAll(/([^{}]+)\{([^}]*)\}/g));
  const hallada = reglas.find(([, sel]) =>
    sel
      .split(",")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .includes(selector)
  );
  expect(hallada, `no se encontró la regla \`${selector}\``).toBeTruthy();
  return hallada![2];
}

describe("b) ningún monto se parte", () => {
  it("las columnas de montos de las tablas no se parten; la del producto es la que cede", async () => {
    const css = await leer(VS);

    expect(cuerpo(css, ".vs-pestana .pn-tabla td.lm-num")).toMatch(/white-space:\s*nowrap\s*;/);
    expect(cuerpo(css, ".vs-pestana .pn-tabla th.pn-der")).toMatch(/white-space:\s*nowrap\s*;/);
    // `anywhere` baja el mínimo de la primera columna: es la que se encoge para que el monto quepa.
    expect(cuerpo(css, ".vs-pestana .pn-tabla td:first-child")).toMatch(/overflow-wrap:\s*anywhere\s*;/);
    expect(cuerpo(css, ".vs-pestana .pn-tabla td:not(.lm-num)")).toMatch(/overflow-wrap:\s*anywhere\s*;/);
  });

  it("a 390 px las tablas y las tarjetas se aprietan para que el monto se vea entero", async () => {
    const css = await leer(VS);
    const movil = /@media\s*\(max-width:\s*560px\)\s*\{([\s\S]*?)\n\}/.exec(css);

    expect(movil, "falta el bloque @media (max-width: 560px)").not.toBeNull();
    expect(movil![1]).toMatch(/\.vs-pestana \.pn-tabla td[^{]*\{[^}]*padding/);
    expect(movil![1]).toMatch(/\.vs-panel\s*\{[^}]*padding/);
  });

  it("el porcentaje de la meta no se parte y baja a su línea si no cabe", async () => {
    const css = await leer(VM);

    expect(cuerpo(css, ".vm-hoy__pct")).toMatch(/white-space:\s*nowrap\s*;/);
    expect(cuerpo(css, ".vm-hoy__cab")).toMatch(/flex-wrap:\s*wrap\s*;/);
  });
});

describe("d) contraste de los chips y del aviso ámbar en claro", () => {
  it("los chips «bien» y «alerta» de las pestañas usan una tinta más oscura (tokens y color-mix, sin literales)", async () => {
    const css = await leer(VS);

    expect(cuerpo(css, ".vs-pestana .pn-chip--bien")).toMatch(/color:\s*var\(--lm-stock-in-ink\)\s*;/);
    expect(cuerpo(css, ".vs-pestana .pn-chip--alerta")).toMatch(/color:\s*color-mix\(in srgb,\s*var\(--lm-wait-ink\)\s*\d+%,\s*var\(--lm-ink\)\)\s*;/);
  });

  it("lo mismo dentro de la hoja de un pedido", async () => {
    const css = await leer(PE);

    expect(cuerpo(css, ".pe-hoja .pn-chip--bien")).toMatch(/color:\s*var\(--lm-stock-in-ink\)\s*;/);
    expect(cuerpo(css, ".pe-hoja .pn-chip--alerta")).toMatch(/color:\s*color-mix\(in srgb,\s*var\(--lm-wait-ink\)/);
  });

  it("la lista de pedidos (tarjetas sobre fondo hundido) lleva la misma tinta", async () => {
    const css = await leer(PE);

    expect(cuerpo(css, ".pe-fila .pn-chip--bien")).toMatch(/color:\s*var\(--lm-stock-in-ink\)\s*;/);
    expect(cuerpo(css, ".pe-fila .pn-chip--alerta")).toMatch(/color:\s*color-mix\(in srgb,\s*var\(--lm-wait-ink\)/);
  });

  it("el aviso ámbar deja de usar el ámbar de relleno (2,3:1) como color de texto", async () => {
    const css = await leer(VS);
    const aviso = cuerpo(css, ".vs-aviso");

    expect(aviso).toMatch(/color:\s*color-mix\(in srgb,\s*var\(--lm-wait-ink\)\s*\d+%,\s*var\(--lm-ink\)\)\s*;/);
    expect(aviso).not.toMatch(/var\(--pn-alerta\)/);
  });

  it("ninguna de las reglas nuevas usa colores literales", async () => {
    for (const ruta of [VS, PE, VM]) {
      const sin = (await leer(ruta)).replace(/\/\*[\s\S]*?\*\//g, "");
      expect(sin, ruta).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\((?!\s*var\()/);
    }
  });
});

describe("e) el chip de variación mide lo que mide su texto", () => {
  it("no se estira al ancho de la tarjeta", async () => {
    const css = await leer(VS);

    expect(cuerpo(css, ".vs-tarjetas .pn-kpi > .pn-chip")).toMatch(/align-self:\s*flex-start\s*;/);
  });
});

describe("f) el gráfico y «Productos más vendidos» no dejan un hueco al lado del otro", () => {
  it("en las tres pestañas van a todo el ancho, uno debajo del otro", async () => {
    for (const ruta of ["resumen", "online", "tienda"]) {
      const fuente = await leer(`src/components/ventas-saint/${ruta}.tsx`);
      expect(fuente, ruta).not.toMatch(/pn-c8|pn-c4/);
      expect(fuente, ruta).toMatch(/titulo="Productos más vendidos" className="pn-c12"/);
    }
  });
});

describe("h) «No disponible» no es una caja dentro de otra caja", () => {
  it("dentro de una tarjeta de panel o de la meta de hoy el aviso pierde fondo, sombra y relleno", async () => {
    const css = await leer(VS);
    const regla = cuerpo(css, ".vs-panel .pn-degradado");

    expect(regla).toMatch(/background:\s*transparent\s*;/);
    expect(regla).toMatch(/box-shadow:\s*none\s*;/);
    expect(regla).toMatch(/padding:\s*0\s*;/);
    expect(cuerpo(await leer(VM), ".vm-hoy-bloque .pn-degradado")).toMatch(/box-shadow:\s*none\s*;/);
  });
});

describe("i) el cuadrito del calendario no desborda", () => {
  it("el monto no se parte, el cuadrito se puede encoger y recorta lo que sobre", async () => {
    const css = await leer(VM);

    expect(cuerpo(css, ".vm-dia b")).toMatch(/white-space:\s*nowrap\s*;/);
    expect(cuerpo(css, ".vm-dia")).toMatch(/min-width:\s*0\s*;/);
    expect(cuerpo(css, ".vm-dia")).toMatch(/overflow:\s*hidden\s*;/);
  });
});
