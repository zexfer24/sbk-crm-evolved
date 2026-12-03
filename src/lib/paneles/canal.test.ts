import { afterEach, describe, expect, it, vi } from "vitest";
import {
  VISTAS,
  VISTAS_DEL_SELECTOR,
  mostrarEquipoTienda,
  textoEquipoTiendaOculto,
  textoTiendaOculta,
  vistaDelSelector,
  vistaDesdeParam,
} from "./canal";

// Estos tests describen el canal «tienda» visible (D1, 21/11/2026: hoy está oculto); `tienda-oculta.test.tsx` cubre el caso oculto.
vi.mock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: true }));

describe("VISTAS", () => {
  it("tiene Resumen, Online y En tienda con las líneas de contexto del mockup A", () => {
    expect(VISTAS).toEqual([
      { id: "resumen", etiqueta: "Resumen", contexto: "Online y tienda juntos" },
      { id: "online", etiqueta: "Online", contexto: "Envíos armados desde el chat por los asesores" },
      { id: "tienda", etiqueta: "En tienda", contexto: "Envíos del flujo de Inventario (caja)" },
    ]);
  });
});

describe("vistaDesdeParam", () => {
  it("acepta las tres vistas y cualquier otro valor es «resumen»", () => {
    expect(vistaDesdeParam("online")).toBe("online");
    expect(vistaDesdeParam("tienda")).toBe("tienda");
    expect(vistaDesdeParam("resumen")).toBe("resumen");
    expect(vistaDesdeParam("otra")).toBe("resumen");
    expect(vistaDesdeParam(undefined)).toBe("resumen");
  });
});

describe("mostrarEquipoTienda con la tienda visible", () => {
  it("siempre se muestra, aunque no haya nada (un 0 es información)", () => {
    expect(mostrarEquipoTienda(0)).toBe(true);
    expect(mostrarEquipoTienda(3)).toBe(true);
  });
});

describe("mostrarEquipoTienda con la tienda oculta (D1, 21/11/2026)", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/paneles/canal-config");
    vi.resetModules();
  });

  it("solo aparece si hay algo que mostrar", async () => {
    vi.resetModules();
    vi.doMock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: false }));
    const oculta = await import("./canal");
    expect(oculta.mostrarEquipoTienda(0)).toBe(false);
    expect(oculta.mostrarEquipoTienda(1)).toBe(true);
    expect(oculta.mostrarEquipoTienda(12)).toBe(true);
  });
});

describe("textoEquipoTiendaOculto", () => {
  // 3/12/2026: «En tienda» ya se ve (facturado en el mostrador), así que el texto dejó de decir «(la tienda está oculta)».
  it("va en singular con uno y en plural con varios, sin decir que la tienda está oculta", () => {
    expect(textoEquipoTiendaOculto(1)).toBe("1 armado por la caja");
    expect(textoEquipoTiendaOculto(3)).toBe("3 armados por la caja");
  });
});

describe("textoTiendaOculta", () => {
  it("nombra el origen (Inventario) y va en singular o plural, sin «(el canal está oculto)»", () => {
    expect(textoTiendaOculta(1)).toBe("1 envío desde Inventario incluido en el total");
    expect(textoTiendaOculta(2)).toBe("2 envíos desde Inventario incluidos en el total");
  });
});

// 3/12/2026 (plan «Ventas SAINT», V-T13): el selector de los paneles ofrece SIEMPRE las tres vistas, aunque lo ENVIADO
// siga sin canal «tienda» (`VISTAS`/`vistaDesdeParam` no cambian): «En tienda» pinta lo FACTURADO en el mostrador.
describe("VISTAS_DEL_SELECTOR y vistaDelSelector", () => {
  it("son Resumen, Online y En tienda, siempre las tres", () => {
    expect(VISTAS_DEL_SELECTOR).toEqual([
      { id: "resumen", etiqueta: "Resumen" },
      { id: "online", etiqueta: "Online" },
      { id: "tienda", etiqueta: "En tienda" },
    ]);
  });

  it("acepta las tres y cualquier otro valor es «resumen»", () => {
    expect(vistaDelSelector("online")).toBe("online");
    expect(vistaDelSelector("tienda")).toBe("tienda");
    expect(vistaDelSelector("resumen")).toBe("resumen");
    expect(vistaDelSelector("otra")).toBe("resumen");
    expect(vistaDelSelector(undefined)).toBe("resumen");
  });

  it("con el canal «tienda» de lo enviado oculto sigue ofreciendo las tres, y vistaDesdeParam no cambia", async () => {
    vi.resetModules();
    vi.doMock("@/lib/paneles/canal-config", () => ({ CANAL_TIENDA_VISIBLE: false }));
    const oculta = await import("./canal");
    expect(oculta.VISTAS_DEL_SELECTOR.map((v) => v.id)).toEqual(["resumen", "online", "tienda"]);
    expect(oculta.vistaDelSelector("tienda")).toBe("tienda");
    expect(oculta.vistaDesdeParam("tienda")).toBe("resumen");
    vi.doUnmock("@/lib/paneles/canal-config");
    vi.resetModules();
  });
});
