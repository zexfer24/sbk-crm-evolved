import { describe, expect, it } from "vitest";
import { aCsv, nombreArchivoCsv } from "./csv";

type Fila = { a: string | number | null | undefined; b?: string | number | null };
const cols = [
  { titulo: "Cliente", valor: (f: Fila) => f.a },
  { titulo: "Monto", valor: (f: Fila) => f.b },
];
const BOM = "\uFEFF";

describe("aCsv", () => {
  it("empieza con BOM UTF-8, separa con «;» y termina cada línea con CRLF", () => {
    expect(aCsv(cols, [{ a: "Ana", b: 5 }])).toBe(`${BOM}Cliente;Monto\r\nAna;5\r\n`);
  });

  it("sin filas deja solo el encabezado", () => {
    expect(aCsv(cols, [])).toBe(`${BOM}Cliente;Monto\r\n`);
  });

  it("los números van con coma decimal y sin separador de miles", () => {
    expect(aCsv(cols, [{ a: "x", b: 1234567.5 }, { a: "y", b: 0.25 }, { a: "z", b: 12 }])).toBe(
      `${BOM}Cliente;Monto\r\nx;1234567,5\r\ny;0,25\r\nz;12\r\n`
    );
  });

  it("un número no se escribe en notación científica", () => {
    expect(aCsv(cols, [{ a: "x", b: 1e-7 }, { a: "y", b: 1e21 }])).toBe(
      `${BOM}Cliente;Monto\r\nx;0,0000001\r\ny;1000000000000000000000\r\n`
    );
  });

  it("un número negativo sigue siendo número: no se neutraliza", () => {
    expect(aCsv(cols, [{ a: "x", b: -1234.5 }])).toBe(`${BOM}Cliente;Monto\r\nx;-1234,5\r\n`);
  });

  it("null, undefined y no finitos son celdas vacías, nunca 0", () => {
    expect(aCsv(cols, [{ a: null, b: undefined }, { a: "x", b: Number.NaN }, { a: "y", b: Number.POSITIVE_INFINITY }])).toBe(
      `${BOM}Cliente;Monto\r\n;\r\nx;\r\ny;\r\n`
    );
  });

  it("conserva los acentos y la eñe tal cual", () => {
    expect(aCsv(cols, [{ a: "José Núñez — Cajón", b: 1 }])).toBe(`${BOM}Cliente;Monto\r\nJosé Núñez — Cajón;1\r\n`);
  });

  it("un texto con «;» va entre comillas", () => {
    expect(aCsv(cols, [{ a: "Pérez; hijos", b: 1 }])).toBe(`${BOM}Cliente;Monto\r\n"Pérez; hijos";1\r\n`);
  });

  it("las comillas se doblan y el texto con comillas va entre comillas", () => {
    expect(aCsv(cols, [{ a: 'Casco "Pro"', b: 1 }])).toBe(`${BOM}Cliente;Monto\r\n"Casco ""Pro""";1\r\n`);
  });

  it("un salto de línea dentro de una celda queda dentro de comillas", () => {
    expect(aCsv(cols, [{ a: "línea 1\nlínea 2", b: 1 }])).toBe(`${BOM}Cliente;Monto\r\n"línea 1\nlínea 2";1\r\n`);
  });

  it("la coma dentro de un texto no obliga a nada (el separador es «;»)", () => {
    expect(aCsv(cols, [{ a: "Pérez, Ana", b: 1 }])).toBe(`${BOM}Cliente;Monto\r\nPérez, Ana;1\r\n`);
  });

  describe("inyección de fórmulas", () => {
    it.each([
      ["=", "=HYPERLINK(\"http://x\")"],
      ["+", "+cmd|' /C calc'!A0"],
      ["-", "-2+3"],
      ["@", "@SUMA(A1)"],
      ["tab", "\t=1+1"],
      ["CR", "\r=1+1"],
    ])("un texto que empieza por %s se neutraliza con un apóstrofo", (_n, texto) => {
      const csv = aCsv(cols, [{ a: texto, b: 1 }]);
      const celda = csv.slice(`${BOM}Cliente;Monto\r\n`.length);
      // El primer carácter de la celda (tras una posible comilla de apertura) es el apóstrofo.
      expect(celda.replace(/^"/, "").startsWith("'")).toBe(true);
    });

    it("el texto neutralizado conserva el resto intacto", () => {
      expect(aCsv(cols, [{ a: "=A1+1", b: 1 }])).toBe(`${BOM}Cliente;Monto\r\n'=A1+1;1\r\n`);
    });

    it("también se neutralizan los encabezados", () => {
      const csv = aCsv([{ titulo: "=EVIL()", valor: (f: Fila) => f.a }], [{ a: "x" }]);
      expect(csv).toBe(`${BOM}'=EVIL()\r\nx\r\n`);
    });

    it("un texto normal no se toca", () => {
      expect(aCsv(cols, [{ a: "Ana - Pérez", b: 1 }])).toBe(`${BOM}Cliente;Monto\r\nAna - Pérez;1\r\n`);
    });
  });
});

describe("nombreArchivoCsv", () => {
  it("arma ventas-saint-<qué>-<desde>_<hasta>.csv", () => {
    expect(nombreArchivoCsv("pedidos", "2026-12-01", "2026-12-05")).toBe("ventas-saint-pedidos-2026-12-01_2026-12-05.csv");
  });

  it("limpia acentos, espacios y caracteres raros", () => {
    expect(nombreArchivoCsv("Más vendidos / Tienda", "2026-12-01", "2026-12-05")).toBe(
      "ventas-saint-mas-vendidos-tienda-2026-12-01_2026-12-05.csv"
    );
  });

  it("un «qué» que queda vacío usa «datos» y una fecha rara no mete caracteres peligrosos", () => {
    const nombre = nombreArchivoCsv("///", "../../etc", "2026-12-05");
    expect(nombre).toMatch(/^[a-z0-9._-]+$/);
    expect(nombre).toContain("ventas-saint-datos-");
    expect(nombre.endsWith(".csv")).toBe(true);
  });
});
