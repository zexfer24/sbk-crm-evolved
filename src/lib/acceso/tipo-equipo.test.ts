import { describe, expect, it } from "vitest";
import { describirEquipo } from "./tipo-equipo";

const UA = {
  windowsChrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  windowsEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  windowsFirefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  windowsOpera:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15",
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  linuxChrome:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  chromeOs:
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  androidTablet:
    "Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
  iphoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1",
  ipad:
    "Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1",
  ipadComoMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15",
};

describe("describirEquipo: computadoras", () => {
  it("Windows con Chrome", () => {
    expect(describirEquipo({ userAgent: UA.windowsChrome })).toEqual({ tipo: "computadora", navegador: "Chrome", sistema: "Windows" });
  });

  it("Windows táctil sigue siendo computadora", () => {
    expect(describirEquipo({ userAgent: UA.windowsChrome, maxTouchPoints: 10 }).tipo).toBe("computadora");
  });

  it("Edge, Firefox y Opera se distinguen de Chrome", () => {
    expect(describirEquipo({ userAgent: UA.windowsEdge }).navegador).toBe("Edge");
    expect(describirEquipo({ userAgent: UA.windowsFirefox }).navegador).toBe("Firefox");
    expect(describirEquipo({ userAgent: UA.windowsOpera }).navegador).toBe("Opera");
  });

  it("Brave solo cuando el navegador lo declara", () => {
    expect(describirEquipo({ userAgent: UA.windowsChrome, brave: true }).navegador).toBe("Brave");
    expect(describirEquipo({ userAgent: UA.windowsChrome, brave: false }).navegador).toBe("Chrome");
  });

  it("Mac con Safari y con Chrome", () => {
    expect(describirEquipo({ userAgent: UA.macSafari, maxTouchPoints: 0 })).toEqual({ tipo: "computadora", navegador: "Safari", sistema: "macOS" });
    expect(describirEquipo({ userAgent: UA.macChrome, maxTouchPoints: 0 })).toEqual({ tipo: "computadora", navegador: "Chrome", sistema: "macOS" });
  });

  it("Linux y ChromeOS son computadoras", () => {
    expect(describirEquipo({ userAgent: UA.linuxChrome })).toEqual({ tipo: "computadora", navegador: "Chrome", sistema: "Linux" });
    expect(describirEquipo({ userAgent: UA.chromeOs })).toEqual({ tipo: "computadora", navegador: "Chrome", sistema: "ChromeOS" });
  });
});

describe("describirEquipo: teléfonos y tabletas", () => {
  it("Android (teléfono y tableta sin 'Mobile') es movil", () => {
    expect(describirEquipo({ userAgent: UA.androidChrome })).toEqual({ tipo: "movil", navegador: "Chrome", sistema: "Android" });
    expect(describirEquipo({ userAgent: UA.androidTablet }).tipo).toBe("movil");
    expect(describirEquipo({ userAgent: UA.androidTablet }).sistema).toBe("Android");
  });

  it("iPhone (Safari y Chrome) es movil", () => {
    expect(describirEquipo({ userAgent: UA.iphoneSafari })).toEqual({ tipo: "movil", navegador: "Safari", sistema: "iPhone" });
    expect(describirEquipo({ userAgent: UA.iphoneChrome })).toEqual({ tipo: "movil", navegador: "Chrome", sistema: "iPhone" });
  });

  it("iPad con su propio User-Agent es movil", () => {
    expect(describirEquipo({ userAgent: UA.ipad })).toEqual({ tipo: "movil", navegador: "Safari", sistema: "iPad" });
  });

  it("iPad que se presenta como Mac (Macintosh + más de un punto táctil) es movil", () => {
    expect(describirEquipo({ userAgent: UA.ipadComoMac, maxTouchPoints: 5 })).toEqual({ tipo: "movil", navegador: "Safari", sistema: "iPad" });
  });

  it("un Mac con un solo punto táctil o ninguno sigue siendo computadora", () => {
    expect(describirEquipo({ userAgent: UA.ipadComoMac, maxTouchPoints: 1 }).tipo).toBe("computadora");
    expect(describirEquipo({ userAgent: UA.ipadComoMac }).tipo).toBe("computadora");
  });

  it("uaMovil verdadero fuerza movil aunque el User-Agent parezca de escritorio", () => {
    expect(describirEquipo({ userAgent: UA.windowsChrome, uaMovil: true }).tipo).toBe("movil");
  });
});

describe("describirEquipo: entradas raras", () => {
  it("un User-Agent vacío o ausente no lanza y se queda en computadora desconocida", () => {
    expect(describirEquipo({ userAgent: "" })).toEqual({ tipo: "computadora", navegador: "Otro", sistema: "Otro" });
    expect(describirEquipo({ userAgent: undefined as unknown as string }).tipo).toBe("computadora");
  });
});
