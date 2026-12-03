import { describe, expect, it } from "vitest";
import { urlDeEquipo, volverSeguro } from "./volver";

/**
 * T3, plan "El CRM solo abre en las computadoras del negocio" (2/12/2026): la
 * ruta de regreso que viaja en `/equipo?volver=…` la escribe cualquiera (es una
 * URL), así que solo se acepta una ruta INTERNA. Cualquier otra cosa vuelve a la
 * raíz: un `volver` externo convertiría la pantalla en un redireccionador
 * abierto (phishing con el dominio del CRM).
 */

describe("volverSeguro — lo interno pasa", () => {
  it.each([
    ["/", "/"],
    ["/inbox", "/inbox"],
    ["/inbox?filtro=hoy&p=2", "/inbox?filtro=hoy&p=2"],
    ["/clientes/abc-123", "/clientes/abc-123"],
    ["/inventario?q=casco%20ls2", "/inventario?q=casco%20ls2"],
    ["/ventas#resumen", "/ventas"],
  ])("%s -> %s", (entrada, esperado) => {
    expect(volverSeguro(entrada)).toBe(esperado);
  });
});

describe("volverSeguro — lo externo o raro se ignora", () => {
  it.each([
    ["https://x.example"],
    ["http://x.example/inbox"],
    ["//x.example"],
    ["//x.example/inbox"],
    ["/\\x.example"],
    ["/\\/x.example"],
    ["/%5cx.example"],
    ["/%5Cx.example"],
    ["/%2f%2fx.example"],
    ["/%2F/x.example"],
    ["javascript:alert(1)"],
    ["JaVaScRiPt:alert(1)"],
    ["data:text/html,hola"],
    ["inbox"],
    [""],
    [" /inbox"],
    ["/inbox\n"],
    ["/in\tbox"],
    ["/in\u0000box"],
    ["/inbox\r\nSet-Cookie: x=1"],
    ["/a\\b"],
  ])("%j -> la raíz", (entrada) => {
    expect(volverSeguro(entrada)).toBe("/");
  });

  it.each([[null], [undefined], [42], [{}], [["/inbox"]]])("un valor que no es texto (%j) -> la raíz", (entrada) => {
    expect(volverSeguro(entrada)).toBe("/");
  });

  it("un texto desmesurado -> la raíz", () => {
    expect(volverSeguro(`/${"a".repeat(3000)}`)).toBe("/");
  });
});

describe("volverSeguro — nunca devuelve a las pantallas de acceso ni a /api", () => {
  it.each([
    ["/equipo"],
    ["/equipo?volver=/inbox"],
    ["/equipo/otra"],
    ["/login"],
    ["/login?x=1"],
    ["/api/messages/send"],
    ["/api"],
    ["/seguridad"],
    ["/seguridad/equipos"],
    // Variantes que el navegador normalizaría hacia esas rutas.
    ["/EQUIPO"],
    ["/%65quipo"],
    ["/./equipo"],
    ["/inbox/../equipo"],
    ["/Seguridad"],
  ])("%s -> la raíz", (entrada) => {
    expect(volverSeguro(entrada)).toBe("/");
  });

  it("un prefijo parecido NO es esa ruta: /equipos y /loginx pasan", () => {
    expect(volverSeguro("/equipos")).toBe("/equipos");
    expect(volverSeguro("/apix")).toBe("/apix");
  });
});

describe("urlDeEquipo", () => {
  it("arma /equipo?volver= con la ruta interna codificada", () => {
    expect(urlDeEquipo("/inbox?filtro=hoy")).toBe("/equipo?volver=%2Finbox%3Ffiltro%3Dhoy");
  });

  it("una ruta externa cae en la raíz", () => {
    expect(urlDeEquipo("https://x.example")).toBe("/equipo?volver=%2F");
  });
});
