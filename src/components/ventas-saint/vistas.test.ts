import { describe, expect, it } from "vitest";
import { VISTAS_VENTAS_SAINT, vistaVentasSaintDesdeParam } from "./vistas";

// Las pestañas de «Ventas SAINT» (2/12/2026). NO son las de `paneles/canal.ts`: la «tienda»
// de aquel módulo es el flujo Inventario/caja del CRM; esta es lo facturado en el mostrador.
describe("vistaVentasSaintDesdeParam", () => {
  it("las pestañas, en orden, son Resumen, Online y En tienda", () => {
    expect(VISTAS_VENTAS_SAINT.map((v) => [v.id, v.etiqueta])).toEqual([
      ["resumen", "Resumen"],
      ["online", "Online"],
      ["tienda", "En tienda"],
    ]);
  });

  it.each(["resumen", "online", "tienda"])("%s se respeta", (v) => {
    expect(vistaVentasSaintDesdeParam(v)).toBe(v);
  });

  it.each([undefined, "", "TIENDA", "otra", "por_clasificar", "todos"])("«%s» cae en resumen", (v) => {
    expect(vistaVentasSaintDesdeParam(v)).toBe("resumen");
  });
});
