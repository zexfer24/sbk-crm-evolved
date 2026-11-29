import { describe, expect, it } from "vitest";
import { afirmaExistencia, niegaExistencia, oracionQueAfirmaExistencia } from "./existencia";

// T1 del plan «Seba v2 entrena 48 h en la sombra» (29/11/2026). Los textos son
// inventados: el repo es público.

describe("afirmaExistencia — lo que SÍ afirma", () => {
  const afirmaciones = [
    "Sí lo tenemos, ¿para qué moto es?",
    "Tenemos varios modelos de casco",
    "Sí hay",
    "Hay disponible en talla M",
    "Hay disponibles dos colores",
    "Hay 3 unidades",
    "Lo tengo en azul",
    "La tenemos en negro",
    "Los tenemos desde hoy",
    "Las tengo todas",
    "Está disponible en la tienda",
    "Disponibles en varios colores",
    "Lo tenemos en existencia",
    "Quedan 3 unidades",
    "Queda una sola",
    "Quedan pocas",
    "Nos llegó esta semana",
    "Nos llegaron ayer",
    "Contamos con ese modelo",
    "Sí lo manejamos",
    "¡Claro! Tenemos ese repuesto",
    "No tenemos el rojo, pero sí lo tenemos en azul",
    "SÍ LO TENEMOS",
  ];
  for (const texto of afirmaciones) {
    it(`afirma: ${texto}`, () => {
      expect(afirmaExistencia(texto)).toBe(true);
    });
  }

  it("una afirmación en la misma línea que una pregunta sigue afirmando", () => {
    expect(afirmaExistencia("Sí lo tenemos, ¿para qué moto es?")).toBe(true);
  });

  it("un monto con punto decimal no parte la oración", () => {
    expect(oracionQueAfirmaExistencia("Mira: lo tenemos en $12.50 BCV y sale hoy. Escríbeme.")).toBe(
      "Mira: lo tenemos en $12.50 BCV y sale hoy."
    );
  });
});

describe("afirmaExistencia — lo que NO afirma", () => {
  const excepciones = [
    "Tenemos envío a todo el país",
    "Tenemos envíos por MRW",
    "Tenemos delivery en Barinas",
    "Tenemos tienda física en Barinas",
    "Tenemos horario de lunes a viernes",
    "Hay que confirmar con un asesor",
    "Tenemos que revisar el pedido",
    "Tenemos pago móvil",
    "Tenemos transferencia bancaria",
    "Tenemos formas de pago en bolívares y divisas",
    "Tenemos métodos de pago a tu elección",
    "Estoy disponible para lo que necesites",
    "Estamos disponibles para ayudarte",
    "Te confirmo si lo tenemos",
    "Voy a revisar si hay",
    "Nada más por ahora, gracias",
    "¿Para qué moto es el casco?",
    "Dime la talla y te cotizo",
  ];
  for (const texto of excepciones) {
    it(`no afirma: ${texto}`, () => {
      expect(afirmaExistencia(texto)).toBe(false);
    });
  }

  const negadas = [
    "No tenemos ese modelo",
    "Por ahora no lo tenemos",
    "No hay en este momento",
    "No hay disponibles",
    "Ese casco no está disponible",
    "Ya no queda ninguno",
    "No quedan unidades",
    "No lo manejamos",
    "No sé si lo tenemos",
  ];
  for (const texto of negadas) {
    it(`una oración negada no afirma: ${texto}`, () => {
      expect(afirmaExistencia(texto)).toBe(false);
    });
  }

  const preguntas = [
    "¿Hay algo más en lo que te pueda ayudar?",
    "¿Lo tenemos en azul?",
    "¿Tienen disponible el casco?",
    "¿Hay disponibles en talla M?",
    "¿Quedan unidades?",
  ];
  for (const texto of preguntas) {
    it(`una pregunta no afirma: ${texto}`, () => {
      expect(afirmaExistencia(texto)).toBe(false);
    });
  }

  it("una pregunta sin signo de apertura (termina en «?») tampoco afirma", () => {
    expect(afirmaExistencia("Lo tenemos en azul?")).toBe(false);
  });
});

describe("oracionQueAfirmaExistencia", () => {
  it("devuelve la oración original (con tildes y mayúsculas) que afirma", () => {
    expect(oracionQueAfirmaExistencia("Hola. ¡Sí lo tenemos! ¿Cuántos quieres?")).toBe("¡Sí lo tenemos!");
  });

  it("separa por saltos de línea", () => {
    expect(oracionQueAfirmaExistencia("Buenas tardes\nHay disponibles en negro\nTe espero")).toBe(
      "Hay disponibles en negro"
    );
  });

  it("devuelve la parte afirmativa, sin la pregunta que la sigue", () => {
    expect(oracionQueAfirmaExistencia("Sí lo tenemos, ¿para qué moto es?")).toBe("Sí lo tenemos");
  });

  it("devuelve null si nada afirma", () => {
    expect(oracionQueAfirmaExistencia("Dime la talla")).toBeNull();
  });
});

describe("niegaExistencia", () => {
  const negaciones = [
    "No tenemos ese casco",
    "No hay en este momento",
    "Está agotado",
    "Esa talla está agotada",
    "Ya no quedan",
    "No queda ninguno",
    "No está disponible",
    "No lo manejamos",
    "Sin existencia por ahora",
  ];
  for (const texto of negaciones) {
    it(`niega: ${texto}`, () => {
      expect(niegaExistencia(texto)).toBe(true);
    });
  }

  const noNiegan = ["Sí lo tenemos", "Tenemos varios", "¿No tenemos nada en azul?", "Dime la talla"];
  for (const texto of noNiegan) {
    it(`no niega: ${texto}`, () => {
      expect(niegaExistencia(texto)).toBe(false);
    });
  }
});
