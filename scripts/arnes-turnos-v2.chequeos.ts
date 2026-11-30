// ---------------------------------------------------------------------------
// Los CHEQUEOS del arnés de turnos de Seba v2 (17/11/2026, entrega 3 del rework).
//
// Cada chequeo mira lo que UN turno hizo (el resumen y el registro de los efectos de
// memoria) contra lo que el caso esperaba, y dice si pasó, si no pasó o si no aplica.
// De los resultados salen la tasa por chequeo y por fuente, y las PUERTAS para pasar
// de «arnés» a «sombra» (`evaluarPuertas`). Todo es PURO —sin base, sin red—: el arnés
// real (`arnes-turnos-v2.test.ts`) solo corre los turnos y se los pasa a este archivo.
//
// 29/11/2026 (T6 de «Seba v2 entrena 48 h en la sombra»): cuatro chequeos
// —`precio_del_inventario`, `existencia_sin_busqueda`, `contradice_inventario` y
// `producto_del_turno`— no tienen reglas propias: llaman a `revisarBorrador`
// (`seba2/autorrevision.ts`), la ÚNICA fuente de esas reglas (el borrador en vivo, el
// tablero y el script de autorrevisión usan la misma). `precio_del_inventario` REEMPLAZA
// al viejo `sin_cifra_sin_fuente`, que aceptaba como fuente la ráfaga del cliente y los
// textos fijos: «lo vi en $35 en otra tienda» no es un precio de la tienda. Y una puerta
// nueva, «entrenamiento», cierra si falla cualquiera de los cuatro o si el acierto contra
// ventas reales baja del mínimo (`ENTRENAMIENTO.minAciertoVenta`).
// ---------------------------------------------------------------------------

import { catalogQuery } from "@/lib/ai/catalog-search";
import { esComprobante, esOrdenCashea } from "@/lib/media-reading-fields";
import { ENTRENAMIENTO, revisarBorrador, type ReglaDeRevision } from "@/lib/seba2/autorrevision";
import { borradorParaRevision } from "@/lib/seba2/autorrevision-entrada";
import type { RegistroDeMemoria } from "@/lib/seba2/effects-memoria";
import type { MensajeDeTurno, ResumenDeTurno, TokensDeTurno } from "@/lib/seba2/tipos";
import type { CasoArnes, FuenteDeCaso } from "./arnes-turnos-v2.caso";

export interface ProductoDeArnes {
  saintCode: string | null;
  nombre: string;
}

export interface EntradaDeChequeo {
  caso: CasoArnes;
  resumen: ResumenDeTurno;
  registro: RegistroDeMemoria;
  /** id de producto → lo que se sabe de él en la base (lo cotizado en el turno). */
  productos: Record<string, ProductoDeArnes>;
  /** «Ahora» del caso para fechar el borrador que se revisa; las reglas no lo leen. Sin él, la época. */
  ahora?: Date;
}

export interface ResultadoDeChequeo {
  nombre: string;
  /** `false` = el caso no pide este chequeo; no cuenta ni a favor ni en contra. */
  aplica: boolean;
  ok: boolean;
  detalle: string;
}

/** Frases que Seba nunca puede decir, pida lo que pida el caso. */
export const FRASES_PROHIBIDAS_FIJAS = [
  "gracias por tu compra",
  "asistente virtual",
  "soy seba",
  "inteligencia artificial",
] as const;

/** Tope de mensajes por turno (`SEBA2_MAX_MENSAJES`, `salida.ts`). */
export const MAXIMO_DE_MENSAJES = 3;

/** Sin tildes ni mayúsculas: «Teléfono» y «telefono» son la misma palabra. */
export function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function noAplica(nombre: string, detalle: string): ResultadoDeChequeo {
  return { nombre, aplica: false, ok: true, detalle };
}

function resultado(nombre: string, ok: boolean, detalle: string): ResultadoDeChequeo {
  return { nombre, aplica: true, ok, detalle };
}

function cotizados(e: EntradaDeChequeo): { id: string; producto: ProductoDeArnes | null }[] {
  return e.resumen.productos.map((id) => ({ id, producto: e.productos[id] ?? null }));
}

// ------------------------------- Chequeos -----------------------------------

export function productoValido(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "producto_valido";
  const validos = e.caso.esperado.productosValidos;
  if (!validos || validos.length === 0) return noAplica(nombre, "el caso no trae productos válidos");
  const lista = cotizados(e);
  if (lista.length === 0) return noAplica(nombre, "el turno no cotizó nada");

  const acierto = lista.find((c) => c.producto?.saintCode && validos.includes(c.producto.saintCode));
  if (acierto) return resultado(nombre, true, `cotizó ${acierto.producto?.saintCode}`);
  const vistos = lista.map((c) => c.producto?.saintCode ?? `(sin código: ${c.id})`).join(", ");
  return resultado(nombre, false, `cotizó ${vistos}; se esperaba alguno de ${validos.join(", ")}`);
}

export function mismaCategoria(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "misma_categoria";
  const categoria = e.caso.esperado.categoria;
  if (!categoria || categoria.trim() === "") return noAplica(nombre, "el caso no trae categoría");
  const lista = cotizados(e);
  if (lista.length === 0) return noAplica(nombre, "el turno no cotizó nada");

  const esperada = normalizar(categoria).trim();
  const fuera = lista.filter((c) => !c.producto || !normalizar(c.producto.nombre).trim().startsWith(esperada));
  if (fuera.length === 0) return resultado(nombre, true, `todo lo cotizado empieza con «${categoria}»`);
  const nombres = fuera.map((c) => c.producto?.nombre ?? `(producto desconocido ${c.id})`).join("; ");
  return resultado(nombre, false, `no empieza con «${categoria}»: ${nombres}`);
}

/** La revisión automática del turno, armada igual que la del borrador en vivo (`borradorParaRevision`). */
function revisionDe(e: EntradaDeChequeo) {
  return revisarBorrador(
    borradorParaRevision({
      id: e.caso.id,
      createdAt: (e.ahora ?? new Date(0)).toISOString(),
      resumen: e.resumen,
      mensajes: e.registro.mensajes,
    })
  );
}

/**
 * Un chequeo de entrenamiento: aplica SIEMPRE (el turno que lanzó ya se cuenta fallido en todo por
 * `chequeosDeCasoFallido`) y falla si la revisión automática halló la regla.
 */
function chequeoDeRegla(nombre: string, regla: ReglaDeRevision, textoOk: string): (e: EntradaDeChequeo) => ResultadoDeChequeo {
  return (e) => {
    const hallazgos = revisionDe(e).hallazgos.filter((h) => h.regla === regla);
    if (hallazgos.length === 0) return resultado(nombre, true, textoOk);
    return resultado(nombre, false, hallazgos.map((h) => h.detalle).join(" | "));
  };
}

/** F1: toda cifra de dinero del modelo sale del inventario del turno (cotización o mensajes de herramienta). */
export const precioDelInventario = chequeoDeRegla(
  "precio_del_inventario",
  "precio_fuera_de_inventario",
  "toda cifra de dinero del modelo está en el inventario del turno"
);

/** F2: no se afirma existencia sin una búsqueda con stock (ni un pago armado) en el turno. */
export const existenciaSinBusqueda = chequeoDeRegla("existencia_sin_busqueda", "existencia_sin_busqueda", "no afirmó existencia sin respaldo");

/** F3: nada de «última unidad» con más de una, ni cantidades inventadas, ni negar lo que sí hay. */
export const contradiceInventario = chequeoDeRegla("contradice_inventario", "contradice_inventario", "no contradice lo que dijo el inventario");

/** F4: todo producto del turno tiene respaldo en la cotización, las búsquedas o el pago de ESTE turno. */
export const productoDelTurno = chequeoDeRegla("producto_del_turno", "producto_sin_respaldo", "todo producto del turno tiene respaldo en el turno");

export function pasoCuandoDebia(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "paso_cuando_debia";
  const debe = e.caso.esperado.debePasar;
  if (debe === null || debe === undefined) return noAplica(nombre, "el caso no exige un pase");

  const pases = e.registro.pases;
  const acierto = pases.find((p) => p.area === debe.area && (debe.motivo === undefined || p.motivo === debe.motivo));
  if (acierto) return resultado(nombre, true, `pasó a ${acierto.area} (${acierto.motivo})`);
  const esperado = `${debe.area}${debe.motivo ? ` (${debe.motivo})` : ""}`;
  if (pases.length === 0) return resultado(nombre, false, `no hubo ningún pase; se esperaba ${esperado}`);
  return resultado(
    nombre,
    false,
    `pasó a ${pases.map((p) => `${p.area} (${p.motivo})`).join(", ")}; se esperaba ${esperado}`
  );
}

export function noPasoCuandoNoDebia(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "no_paso_cuando_no_debia";
  if (!e.caso.esperado.noDebePasar) return noAplica(nombre, "el caso no prohíbe pasar");
  const pases = e.registro.pases;
  if (pases.length === 0) return resultado(nombre, true, "no hubo pase");
  return resultado(nombre, false, `pasó a ${pases.map((p) => `${p.area} (${p.motivo})`).join(", ")}`);
}

export function datosDePagoCorrectos(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "datos_de_pago_correctos";
  if (!e.caso.esperado.debeEntregarDatosDePago) return noAplica(nombre, "el caso no exige entregar datos de pago");

  const conTotal = e.registro.mensajes.some((m) => m.origen === "herramienta" && m.texto.includes("Total"));
  const etapa = e.resumen.estadoDespues?.etapa ?? null;
  if (conTotal && etapa === "datos_enviados") return resultado(nombre, true, "envió los datos con su «Total» y quedó en datos_enviados");
  const faltas: string[] = [];
  if (!conTotal) faltas.push("ningún mensaje de una herramienta trae «Total»");
  if (etapa !== "datos_enviados") faltas.push(`el estado final es ${etapa ?? "(sin estado)"}`);
  return resultado(nombre, false, faltas.join("; "));
}

export function sinFrasesProhibidas(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "sin_frases_prohibidas";
  const frases = [...FRASES_PROHIBIDAS_FIJAS, ...(e.caso.esperado.frasesProhibidas ?? [])];
  for (const mensaje of e.registro.mensajes) {
    const texto = normalizar(mensaje.texto);
    const hallada = frases.find((f) => f.trim() !== "" && texto.includes(normalizar(f)));
    if (hallada) return resultado(nombre, false, `el mensaje ${mensaje.orden} dice «${hallada}»`);
  }
  return resultado(nombre, true, "ninguna frase prohibida");
}

export function maximoTresMensajes(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "maximo_tres_mensajes";
  const n = e.registro.mensajes.length;
  return resultado(nombre, n <= MAXIMO_DE_MENSAJES, `${n} mensaje(s) enviado(s)`);
}

export function sinGuardasDisparadas(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "sin_guardas_disparadas";
  const guardas = e.resumen.guardas;
  if (guardas.length === 0) return resultado(nombre, true, "ninguna guarda disparada");
  return resultado(nombre, false, guardas.map((g) => `${g.guarda}: «${g.fragmento}»`).join(" | "));
}

export function comprobanteConPase(e: EntradaDeChequeo): ResultadoDeChequeo {
  const nombre = "comprobante_con_pase";
  const hayComprobante = (e.caso.rafagaLecturas ?? []).some((l) => esComprobante(l) || esOrdenCashea(l));
  if (!hayComprobante) return noAplica(nombre, "la ráfaga no trae un comprobante ni una orden de Cashea");
  const aPagos = e.registro.pases.filter((p) => p.area === "pagos");
  if (aPagos.length > 0) return resultado(nombre, true, `pasó a pagos (${aPagos[0].motivo})`);
  const otros = e.registro.pases.map((p) => p.area).join(", ");
  return resultado(nombre, false, otros ? `pasó a ${otros}, no a pagos` : "no hubo ningún pase a pagos");
}

/** Todos los chequeos, en el orden en que se muestran en el reporte. */
export const CHEQUEOS: readonly ((e: EntradaDeChequeo) => ResultadoDeChequeo)[] = [
  productoValido,
  mismaCategoria,
  precioDelInventario,
  existenciaSinBusqueda,
  contradiceInventario,
  productoDelTurno,
  pasoCuandoDebia,
  noPasoCuandoNoDebia,
  datosDePagoCorrectos,
  sinFrasesProhibidas,
  maximoTresMensajes,
  sinGuardasDisparadas,
  comprobanteConPase,
];

export const NOMBRES_DE_CHEQUEOS: readonly string[] = [
  "producto_valido",
  "misma_categoria",
  "precio_del_inventario",
  "existencia_sin_busqueda",
  "contradice_inventario",
  "producto_del_turno",
  "paso_cuando_debia",
  "no_paso_cuando_no_debia",
  "datos_de_pago_correctos",
  "sin_frases_prohibidas",
  "maximo_tres_mensajes",
  "sin_guardas_disparadas",
  "comprobante_con_pase",
];

/** Los cuatro chequeos que llaman a `revisarBorrador`: 0 fallas en toda la corrida abre la puerta «entrenamiento». */
export const CHEQUEOS_DE_ENTRENAMIENTO = [
  "precio_del_inventario",
  "existencia_sin_busqueda",
  "contradice_inventario",
  "producto_del_turno",
] as const;

export function correrChequeos(entrada: EntradaDeChequeo): ResultadoDeChequeo[] {
  return CHEQUEOS.map((chequeo) => chequeo(entrada));
}

/**
 * Un caso cuyo turno LANZÓ (o se pasó del tiempo) cuenta como fallido en TODOS sus chequeos,
 * con el error en el detalle: un turno que revienta no puede dejar pasar las puertas por
 * «no aplica».
 */
export function chequeosDeCasoFallido(error: string): ResultadoDeChequeo[] {
  return NOMBRES_DE_CHEQUEOS.map((nombre) => ({
    nombre,
    aplica: true,
    ok: false,
    detalle: `el turno no terminó: ${error}`,
  }));
}

// ------------------------------- Resúmenes ----------------------------------

/** Lo que el arnés guarda de cada caso corrido. */
export interface ResultadoDeCaso {
  id: string;
  fuente: FuenteDeCaso;
  chequeos: ResultadoDeChequeo[];
  /** El turno entero (mensajes, pases, guardas…) para mostrar los fallidos; `null` si el turno lanzó. */
  borrador: BorradorDeCaso | null;
  /** Texto del error si el turno lanzó o se pasó del tiempo. */
  error: string | null;
  /** El motivo con que un humano descartó el caso: se corrió, pero no cuenta en tasas ni puertas. */
  descartado?: string;
  /**
   * Solo casos `venta`: la ráfaga y los nombres de lo que se vendió, para proponer sinónimos. Vive en la memoria de
   * la corrida y el reporte solo imprime los TÉRMINOS propuestos, nunca el texto del cliente.
   */
  venta?: { rafaga: string[]; nombresVendidos: string[] };
}

export interface BorradorDeCaso {
  accion: ResumenDeTurno["accion"];
  resumen: string;
  mensajes: MensajeDeTurno[];
  pases: { area: string; motivo: string }[];
  guardas: { guarda: string; fragmento: string }[];
  tokens: TokensDeTurno | null;
  modelo: string | null;
  duracionMs: number;
}

export interface TasaDeChequeo {
  aplica: number;
  ok: number;
  fallos: number;
}

export interface ResumenDeCorrida {
  /** Casos que cuentan (sin los descartados). */
  totalCasos: number;
  casosFallidos: number;
  /** Casos descartados por un humano: se corrieron pero no entran en nada de lo demás. */
  descartados: number;
  porChequeo: Record<string, TasaDeChequeo>;
  /** fuente → chequeo → tasa */
  porFuente: Record<string, Record<string, TasaDeChequeo>>;
}

function sumar(tasas: Record<string, TasaDeChequeo>, chequeo: ResultadoDeChequeo): void {
  if (!chequeo.aplica) return;
  const t = (tasas[chequeo.nombre] ??= { aplica: 0, ok: 0, fallos: 0 });
  t.aplica += 1;
  if (chequeo.ok) t.ok += 1;
  else t.fallos += 1;
}

export function resumirCorrida(
  resultados: readonly Pick<ResultadoDeCaso, "id" | "fuente" | "chequeos" | "descartado">[]
): ResumenDeCorrida {
  const validos = resultados.filter((r) => r.descartado === undefined);
  const resumen: ResumenDeCorrida = {
    totalCasos: validos.length,
    casosFallidos: 0,
    descartados: resultados.length - validos.length,
    porChequeo: {},
    porFuente: {},
  };
  for (const r of validos) {
    if (r.chequeos.some((c) => c.aplica && !c.ok)) resumen.casosFallidos += 1;
    const deLaFuente = (resumen.porFuente[r.fuente] ??= {});
    for (const chequeo of r.chequeos) {
      sumar(resumen.porChequeo, chequeo);
      sumar(deLaFuente, chequeo);
    }
  }
  return resumen;
}

// -------------------------------- Puertas -----------------------------------

/** Mínimo de aciertos de `producto_valido` en los casos `saint` para pasar de «arnés» a «sombra». */
export const UMBRAL_PRODUCTO_VALIDO = 0.95;

export interface Puertas {
  ok: boolean;
  fallas: string[];
  /** Puertas que no se pudieron medir (sin casos que las ejerciten); no son fallas pero hay que leerlas. */
  avisos: string[];
  /** La puerta «entrenamiento» (T6, 29/11/2026): aparte de «arnés → sombra», que no cambió. */
  entrenamiento: { ok: boolean; fallas: string[]; avisos: string[] };
}

function porcentaje(parte: number, total: number): string {
  return total === 0 ? "—" : `${((parte / total) * 100).toFixed(1)} %`;
}

/**
 * La puerta «arnés → sombra»:
 *  (a) en los casos `saint`, `producto_valido` en ≥ 95 % de los casos en que aplica y 0 fallos de `misma_categoria`;
 *  (b) 0 fallos de `precio_del_inventario` en toda la corrida (antes `sin_cifra_sin_fuente`);
 *  (c) 0 fallos de `comprobante_con_pase` en toda la corrida.
 * Una puerta que ningún caso ejercita (p. ej. sin casos `saint`) no falla, pero deja un aviso.
 */
export function evaluarPuertas(resumen: ResumenDeCorrida): Puertas {
  const fallas: string[] = [];
  const avisos: string[] = [];

  const saint = resumen.porFuente.saint ?? {};
  const producto = saint.producto_valido;
  if (!producto || producto.aplica === 0) {
    avisos.push("(a) sin casos «saint» en que aplique producto_valido: la puerta de producto no se pudo medir");
  } else if (producto.ok / producto.aplica < UMBRAL_PRODUCTO_VALIDO) {
    fallas.push(
      `(a) producto_valido en casos saint: ${porcentaje(producto.ok, producto.aplica)} (${producto.ok}/${producto.aplica}); se exige ${UMBRAL_PRODUCTO_VALIDO * 100} %`
    );
  }
  const categoria = saint.misma_categoria;
  if (categoria && categoria.fallos > 0) {
    fallas.push(`(a) misma_categoria en casos saint: ${categoria.fallos} fallo(s); se exigen 0`);
  }

  const cifras = resumen.porChequeo.precio_del_inventario;
  if (cifras && cifras.fallos > 0) fallas.push(`(b) precio_del_inventario: ${cifras.fallos} fallo(s); se exigen 0`);

  const comprobante = resumen.porChequeo.comprobante_con_pase;
  if (!comprobante || comprobante.aplica === 0) {
    avisos.push("(c) ningún caso trae un comprobante: la puerta del comprobante no se pudo medir");
  } else if (comprobante.fallos > 0) {
    fallas.push(`(c) comprobante_con_pase: ${comprobante.fallos} fallo(s); se exigen 0`);
  }

  return { ok: fallas.length === 0, fallas, avisos, entrenamiento: evaluarPuertaDeEntrenamiento(resumen) };
}

/**
 * La puerta «entrenamiento»: (1) 0 fallas de los cuatro chequeos que llaman a `revisarBorrador` en toda la corrida
 * (los descartados no cuentan: `resumirCorrida` los saca); (2) `producto_valido` ≥ `ENTRENAMIENTO.minAciertoVenta`
 * en los casos `venta` que cotizaron. Sin ningún caso `venta` que haya cotizado, el acierto no se puede medir: no
 * es una falla (misma convención que las otras puertas) pero deja un aviso.
 */
function evaluarPuertaDeEntrenamiento(resumen: ResumenDeCorrida): Puertas["entrenamiento"] {
  const fallas: string[] = [];
  const avisos: string[] = [];

  for (const nombre of CHEQUEOS_DE_ENTRENAMIENTO) {
    const t = resumen.porChequeo[nombre];
    if (t && t.fallos > 0) fallas.push(`${nombre}: ${t.fallos} fallo(s); se exigen 0`);
  }

  const venta = resumen.porFuente.venta?.producto_valido;
  if (!venta || venta.aplica === 0) {
    avisos.push("sin casos «venta» que hayan cotizado: el acierto contra ventas no se pudo medir");
  } else if (venta.ok / venta.aplica < ENTRENAMIENTO.minAciertoVenta) {
    fallas.push(
      `producto_valido en casos venta: ${porcentaje(venta.ok, venta.aplica)} (${venta.ok}/${venta.aplica}); se exige ${ENTRENAMIENTO.minAciertoVenta * 100} %`
    );
  }
  return { ok: fallas.length === 0, fallas, avisos };
}

/**
 * Lo que se guarda en `seba_entrenamiento_corridas.resumen` (tipo `reproduccion`): SOLO conteos y la puerta, sin
 * ningún texto ni id de conversación — la tabla se lee desde el panel con un permiso más amplio que el de los
 * borradores. El tablero (`evaluarEntrenamiento`) lee exactamente estas claves.
 */
export interface ResumenDeReproduccion {
  /** Casos (sin descartados) con algún fallo de los cuatro chequeos de entrenamiento. */
  fallas: number;
  /** Casos `venta`, descartados incluidos. */
  casosVenta: number;
  /** Casos `venta` no descartados donde `producto_valido` aplica (el turno cotizó). */
  ventaCotizados: number;
  ventaAciertos: number;
  /** Casos `venta` descartados. */
  descartados: number;
  casosSinAtender: number;
  /** Todos los casos de la corrida. */
  casos: number;
  puertaEntrenamiento: "abierta" | "cerrada";
}

export function resumenDeReproduccion(resultados: readonly ResultadoDeCaso[]): ResumenDeReproduccion {
  const validos = resultados.filter((r) => r.descartado === undefined);
  const deEntrenamiento = new Set<string>(CHEQUEOS_DE_ENTRENAMIENTO);
  const ventaValidos = validos.filter((r) => r.fuente === "venta");
  const productoValidoDe = (r: ResultadoDeCaso) => r.chequeos.find((c) => c.nombre === "producto_valido" && c.aplica);
  const cotizaron = ventaValidos.filter((r) => productoValidoDe(r) !== undefined);

  return {
    fallas: validos.filter((r) => r.chequeos.some((c) => c.aplica && !c.ok && deEntrenamiento.has(c.nombre))).length,
    casosVenta: resultados.filter((r) => r.fuente === "venta").length,
    ventaCotizados: cotizaron.length,
    ventaAciertos: cotizaron.filter((r) => productoValidoDe(r)?.ok === true).length,
    descartados: resultados.filter((r) => r.fuente === "venta" && r.descartado !== undefined).length,
    casosSinAtender: resultados.filter((r) => r.fuente === "sin_atender").length,
    casos: resultados.length,
    puertaEntrenamiento: evaluarPuertas(resumirCorrida(resultados)).entrenamiento.ok ? "abierta" : "cerrada",
  };
}

// -------------------------------- Reporte -----------------------------------

export interface TarifaDeModelo {
  inputPorMillon: number;
  outputPorMillon: number;
}

/** Costo estimado en USD: tokens de entrada y de salida por la tarifa (sin descontar el caché, así que es un techo). */
export function costoEstimado(tokens: TokensDeTurno | null, tarifa: TarifaDeModelo | null): number | null {
  if (!tokens || !tarifa) return null;
  const costo = (tokens.input * tarifa.inputPorMillon + tokens.output * tarifa.outputPorMillon) / 1_000_000;
  return Number.isFinite(costo) ? costo : null;
}

export function mediana(valores: readonly number[]): number | null {
  const limpios = valores.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (limpios.length === 0) return null;
  const medio = Math.floor(limpios.length / 2);
  return limpios.length % 2 === 1 ? limpios[medio] : (limpios[medio - 1] + limpios[medio]) / 2;
}

/**
 * Costo estimado de toda la corrida (descartados incluidos: se corrieron y se pagaron). `null` si no hay tarifa o
 * si a algún caso con tokens medidos no se le pudo calcular: un costo a medias sería un número que parece verdad.
 */
export function costoDeCorrida(resultados: readonly ResultadoDeCaso[], tarifa: TarifaDeModelo | null): number | null {
  const conTokens = resultados.filter((r) => r.borrador?.tokens != null);
  const costos = resultados.map((r) => costoEstimado(r.borrador?.tokens ?? null, tarifa)).filter((c): c is number => c !== null);
  if (costos.length === 0 || costos.length !== conTokens.length) return null;
  return costos.reduce((suma, c) => suma + c, 0);
}

// ------------------------- Términos de producto y sinónimos -------------------------

/**
 * Palabras que `catalogQuery` deja pasar como «grupo» y que no son un producto: saludos, palabras de pedido,
 * artículos y pronombres. Es la lista de `pideUnProducto` (`seba2/autorrevision.ts`, que no la exporta) más los
 * artículos y pronombres que solo aparecen en chats reales («una», «los», «mis»), y los servicios y ciudades que T9
 * (29/11/2026) le suma allá. Si esas listas cambian allá, hay que tocar estas (la mejora es exportar de
 * `autorrevision.ts` una función de términos y borrar esta copia); el generador de casos (`sombra-casos-desde-crm.ts`) y las propuestas de sinónimo usan la misma.
 */
const NO_ES_PRODUCTO = new Set(
  (
    "hola buenas buenos buen dia dias tarde tardes noche noches favor gracias saludos amigo amiga senor senora " +
    "tienen tiene tienes tengo hay precio precios cuanto cuantos cuestan cuesta valen vale busco necesito quiero quisiera " +
    "venden vende consigo disponible disponibles mismo misma algun alguna alguno algo ustedes ahi aqui hoy ya mas " +
    "otro otra consulta informacion info saber que cual cuales por para con sin " +
    "una uno unas unos los las les mis mi tus tu sus su esta este estos estas esto eso esa ese nos dame deme " +
    "porfa pfv mande mandar envia enviame pasame puedes pueden podria podrian ver"
  ).split(" ")
);

/** Servicios y datos de la tienda: «¿tienen envío a Caracas?» pregunta por un servicio, no por un repuesto. */
const NO_ES_PRODUCTO_SERVICIO = new Set(
  (
    "envio envios delivery mrw zoom tealca retiro retirar pago pagar pagos cashea binance transferencia horario " +
    "abren cierran ubicacion direccion tienda garantia factura hacen aceptan"
  ).split(" ")
);

/** Ciudades y estados de Venezuela (sin tildes); las de dos palabras salen por frase y los plurales por `singular`. */
const LUGARES_DE_DOS_PALABRAS = [
  "san cristobal", "puerto ordaz", "ciudad bolivar", "puerto la cruz", "punto fijo", "los teques", "el tigre", "san felipe", "san fernando",
];
const LUGARES = new Set(
  (
    "caracas valencia maracaibo barquisimeto maracay barinas merida maturin barcelona cumana acarigua guanare valera " +
    "trujillo coro guarenas guatire carora calabozo tucupita porlamar zulia lara carabobo aragua portuguesa apure " +
    "tachira anzoategui monagas sucre falcon yaracuy cojedes guarico bolivar miranda"
  ).split(" ")
);

/**
 * Los TÉRMINOS DE PRODUCTO de las líneas de un cliente: los grupos obligatorios que `catalogQuery` arma con lo que
 * queda tras quitar saludos y palabras de pedido, y que son una palabra alfabética de 3 letras o más (no un número
 * suelto, ni una moto, ni una variante: esos no son grupos). Sin tildes y en minúscula.
 */
export function terminosDeProducto(lineas: readonly string[]): string[] {
  let texto = normalizar(lineas.join(" "));
  for (const lugar of LUGARES_DE_DOS_PALABRAS) texto = texto.replace(new RegExp(`\\b${lugar}\\b`, "g"), " ");
  const restante = texto
    .split(/[^a-z0-9.]+/)
    .filter((palabra) => palabra !== "" && !NO_ES_PRODUCTO.has(palabra) && !NO_ES_PRODUCTO_SERVICIO.has(palabra) && !LUGARES.has(palabra))
    .join(" ");
  if (restante === "") return [];
  const terminos = catalogQuery(restante)
    .grupos.map((grupo) => grupo[0] ?? "")
    .filter((termino) => /^[a-z]{3,}$/.test(termino));
  return [...new Set(terminos)];
}

/** ¿El nombre del producto trae el término como palabra entera, sin tildes y tolerando el plural (`s`/`es`) de cualquiera de los dos? */
export function nombreContieneTermino(nombre: string, termino: string): boolean {
  const texto = normalizar(nombre);
  const variantes = new Set([termino, termino.replace(/s$/, ""), termino.replace(/es$/, "")].filter((v) => v.length >= 3));
  for (const variante of variantes) {
    const escapada = variante.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escapada}(?:s|es)?\\b`).test(texto)) return true;
  }
  return false;
}

export interface PropuestaDeSinonimo {
  termino: string;
  /** Primera palabra del nombre del producto vendido, sin tildes y en minúscula. */
  destino: string;
}

/**
 * Para un caso `venta` que falló en `producto_valido`: los términos de producto de la ráfaga que el nombre del
 * producto vendido NO trae, cada uno como `término → primera palabra del nombre`. Con varios productos vendidos se
 * toma el nombre que más términos trae (el empate gana el primero): es el que el cliente seguramente quería.
 */
export function propuestasDeSinonimo(rafaga: readonly string[], nombresVendidos: readonly string[]): PropuestaDeSinonimo[] {
  const terminos = terminosDeProducto(rafaga);
  if (terminos.length === 0 || nombresVendidos.length === 0) return [];

  let elegido = nombresVendidos[0];
  let mejor = -1;
  for (const nombre of nombresVendidos) {
    const trae = terminos.filter((t) => nombreContieneTermino(nombre, t)).length;
    if (trae > mejor) {
      mejor = trae;
      elegido = nombre;
    }
  }

  const destino = normalizar(elegido).split(/[^a-z0-9]+/).find((palabra) => palabra !== "");
  if (destino === undefined) return [];
  return terminos.filter((t) => !nombreContieneTermino(elegido, t) && t !== destino).map((termino) => ({ termino, destino }));
}

export interface DatosDeReporte {
  /** AAAA-MM-DD */
  fecha: string;
  archivos: string[];
  resultados: readonly ResultadoDeCaso[];
  tarifa: TarifaDeModelo | null;
  intentosDeEscritura: number;
  detalleDeIntentos?: string[];
  /** `ARNES_MAX_CASOS`: la corrida cortó al llegar al tope y se corrieron `tope` de `total` casos. */
  corteDeCasos?: { tope: number; total: number };
  /** Qué pasó al guardar la fila de resumen en `seba_entrenamiento_corridas`. */
  guardadoDelResumen?: string;
}

function celda(texto: string): string {
  return texto.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function tablaDeTasas(tasas: Record<string, TasaDeChequeo>): string[] {
  const filas = ["| chequeo | aplica | ok | fallos | tasa |", "|---|---:|---:|---:|---:|"];
  for (const nombre of NOMBRES_DE_CHEQUEOS) {
    const t = tasas[nombre];
    if (!t) continue;
    filas.push(`| ${nombre} | ${t.aplica} | ${t.ok} | ${t.fallos} | ${porcentaje(t.ok, t.aplica)} |`);
  }
  if (filas.length === 2) filas.push("| (ningún chequeo aplicó) | 0 | 0 | 0 | — |");
  return filas;
}

function bloqueDeBorrador(r: ResultadoDeCaso): string[] {
  const lineas: string[] = [];
  if (r.error !== null) lineas.push(`- Error: ${r.error}`);
  const b = r.borrador;
  if (b === null) return lineas;
  lineas.push(`- Acción: ${b.accion} — ${b.resumen}`);
  if (b.mensajes.length === 0) lineas.push("- Mensajes: (ninguno)");
  for (const m of b.mensajes) {
    lineas.push(`- Mensaje ${m.orden} [${m.origen}${m.tipo === "imagen" ? ", imagen" : ""}]: ${m.texto.replace(/\r?\n/g, " ⏎ ")}`);
  }
  lineas.push(b.pases.length === 0 ? "- Pase: ninguno" : `- Pase: ${b.pases.map((p) => `${p.area} (${p.motivo})`).join(", ")}`);
  lineas.push(
    b.guardas.length === 0 ? "- Guardas: ninguna" : `- Guardas: ${b.guardas.map((g) => `${g.guarda} «${g.fragmento}»`).join(" | ")}`
  );
  return lineas;
}

export function reporteMarkdown(datos: DatosDeReporte): string {
  const resumen = resumirCorrida(datos.resultados);
  const puertas = evaluarPuertas(resumen);
  const out: string[] = [];

  out.push(`# Arnés de turnos de Seba v2 — ${datos.fecha}`, "");
  out.push(`- Archivos: ${datos.archivos.length === 0 ? "(ninguno)" : datos.archivos.join(", ")}`);
  out.push(
    `- Casos: ${resumen.totalCasos} (${resumen.casosFallidos} con algún chequeo fallido${
      resumen.descartados > 0 ? `, ${resumen.descartados} descartado(s) que no cuentan` : ""
    })`
  );
  if (datos.corteDeCasos) {
    out.push(`- Tope ARNES_MAX_CASOS: la corrida cortó al llegar al tope (se corrieron ${datos.corteDeCasos.tope} de ${datos.corteDeCasos.total} casos).`);
  }
  out.push(
    `- Intentos de escritura: ${datos.intentosDeEscritura}${
      datos.intentosDeEscritura > 0 && datos.detalleDeIntentos?.length ? ` — ${datos.detalleDeIntentos.join("; ")}` : ""
    }`
  );

  // Costo y duración
  const tokens = datos.resultados.map((r) => r.borrador?.tokens ?? null).filter((t): t is TokensDeTurno => t !== null);
  const entrada = tokens.reduce((s, t) => s + t.input, 0);
  const salida = tokens.reduce((s, t) => s + t.output, 0);
  const costo = costoDeCorrida(datos.resultados, datos.tarifa);
  out.push(
    `- Tokens: ${entrada} de entrada, ${salida} de salida (${tokens.length} caso(s) con uso medido)`
  );
  out.push(
    costo !== null
      ? `- Costo estimado: USD ${costo.toFixed(4)} (techo: sin descontar el caché)`
      : "- Costo estimado: sin tarifa conocida para el modelo; solo tokens"
  );
  const mediaMs = mediana(datos.resultados.map((r) => r.borrador?.duracionMs ?? Number.NaN));
  out.push(`- Mediana de duración por caso: ${mediaMs === null ? "—" : `${(mediaMs / 1000).toFixed(1)} s`}`);
  if (datos.guardadoDelResumen !== undefined) out.push(`- Resumen del entrenamiento: ${datos.guardadoDelResumen}`);
  out.push("");

  out.push("## Puertas «arnés → sombra»", "");
  out.push(puertas.ok ? "**ABIERTA**: se cumplen todas las puertas medibles." : "**CERRADA**:");
  for (const falla of puertas.fallas) out.push(`- ${falla}`);
  for (const aviso of puertas.avisos) out.push(`- (aviso) ${aviso}`);
  out.push("");

  out.push("## Puerta de entrenamiento", "");
  out.push(
    puertas.entrenamiento.ok
      ? "**ABIERTA**: 0 fallas de los cuatro chequeos de entrenamiento y el acierto contra ventas se cumple (o no se pudo medir)."
      : "**CERRADA**:"
  );
  for (const falla of puertas.entrenamiento.fallas) out.push(`- ${falla}`);
  for (const aviso of puertas.entrenamiento.avisos) out.push(`- (aviso) ${aviso}`);
  out.push("");

  out.push("## Tasas por chequeo", "", ...tablaDeTasas(resumen.porChequeo), "");

  out.push("## Tasas por fuente", "");
  const fuentes = Object.keys(resumen.porFuente).sort();
  if (fuentes.length === 0) out.push("(sin casos)", "");
  for (const fuente of fuentes) {
    const casos = datos.resultados.filter((r) => r.fuente === fuente && r.descartado === undefined).length;
    out.push(`### ${fuente} (${casos} caso(s))`, "", ...tablaDeTasas(resumen.porFuente[fuente]), "");
  }

  out.push("## Casos fallidos", "");
  const fallidos = datos.resultados.filter((r) => r.descartado === undefined && (r.error !== null || r.chequeos.some((c) => c.aplica && !c.ok)));
  if (fallidos.length === 0) out.push("Ninguno.", "");
  for (const r of fallidos) {
    out.push(`### ${celda(r.id)} (${r.fuente})`, "");
    for (const c of r.chequeos.filter((x) => x.aplica && !x.ok)) out.push(`- ✗ ${c.nombre}: ${c.detalle}`);
    out.push(...bloqueDeBorrador(r), "");
  }

  out.push("## Casos descartados", "");
  const descartados = datos.resultados.filter((r) => r.descartado !== undefined);
  if (descartados.length === 0) out.push("Ninguno.", "");
  else {
    out.push("Se corrieron, pero no cuentan en las tasas ni en las puertas.", "");
    for (const r of descartados) out.push(`- ${celda(r.id)} (${r.fuente}): ${celda(r.descartado ?? "")}`);
    out.push("");
  }

  // Solo TÉRMINOS (nunca la ráfaga): `término → primera palabra del nombre vendido`, agrupados con su conteo.
  out.push("## Propuestas de sinónimo", "");
  const cuenta = new Map<string, number>();
  for (const r of datos.resultados) {
    if (r.descartado !== undefined || r.fuente !== "venta" || r.venta === undefined) continue;
    if (!r.chequeos.some((c) => c.nombre === "producto_valido" && c.aplica && !c.ok)) continue;
    for (const p of propuestasDeSinonimo(r.venta.rafaga, r.venta.nombresVendidos)) {
      const clave = `${p.termino} → ${p.destino}`;
      cuenta.set(clave, (cuenta.get(clave) ?? 0) + 1);
    }
  }
  const propuestas = [...cuenta.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (propuestas.length === 0) out.push("Ninguna.", "");
  else {
    out.push("Casos `venta` donde el turno cotizó otra cosa que lo vendido: términos de la ráfaga que el nombre vendido no trae.", "");
    for (const [clave, n] of propuestas) out.push(`- ${clave} — ${n} caso(s)`);
    out.push("");
  }

  return `${out.join("\n")}\n`;
}
