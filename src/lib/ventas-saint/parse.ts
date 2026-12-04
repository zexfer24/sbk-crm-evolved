import type {
  AlertaPedidos,
  EstadoPedido,
  FacturadoOnline,
  FacturadoTienda,
  FacturadoTotales,
  ModuloVenta,
  Montos,
  PaginaPedidos,
  PedidoSaint,
  ProductoDelPedido,
  ProductoVendido,
  PuntoSerie,
  ResumenModulo,
  TipoAlerta,
  VentaPorNombre,
} from "./tipos";

/**
 * Lectura defensiva del jsonb que devuelven las siete funciones `facturado_*`
 * de «Ventas SAINT» (plan del 2/12/2026). `tipos.ts` es la ÚNICA fuente de las
 * formas; el jsonb usa las MISMAS claves pasadas a snake_case, y esta tabla es
 * lo que la migración `20261203010000_ventas_saint_facturado.sql` tiene que
 * respetar (cambiar una clave exige tocar `tipos.ts`, este archivo, la
 * migración y `fixtures.ts` en el mismo commit):
 *
 *   facturado_totales   → objeto { modulos{online,tienda,por_clasificar}, total,
 *                         grano, serie[], cuadre{diaria,detalle,diferencia},
 *                         por_clasificar_detalle[], origen_comparable,
 *                         ultimo_documento_en }
 *     resumen de módulo → { base, iva, total, divisa, facturas, devoluciones,
 *                         ticket_base, ticket_divisa }
 *     punto de la serie → { clave, online, tienda, por_clasificar,
 *                         divisa{online,tienda,por_clasificar} }
 *   facturado_online    → objeto { por_asesor[], crm_sin_asignar{facturas,base,
 *                         divisa}, directo_por_usuario[], crm, directo }
 *     persona o caja    → { id, nombre, facturas, base, divisa }
 *   facturado_tienda    → objeto { por_caja[], por_cajero[], por_hora[24] }
 *   facturado_productos → ARREGLO de { codigo, descripcion, cantidad, base }
 *   facturado_pedidos   → objeto { filas[], hay_mas, por_estado{en_espera,
 *                         por_confirmar, facturada, descartada, error,
 *                         con_diferencia} }
 *     pedido            → { borrador_id, creado_en, numero_espera, cliente,
 *                         asesor_id, asesor, estado, error_texto,
 *                         factura_numero, facturada_en, factura_monto,
 *                         facturado_por, productos_con_diferencia }
 *   facturado_pedido_productos → ARREGLO de { codigo, descripcion, pedido,
 *                         facturado }
 *   facturado_alertas   → ARREGLO de { tipo, cuenta, filas[] } (filas = pedidos)
 *
 * Reglas, las mismas de `paneles/parse.ts`:
 * - Un numérico puede llegar como texto (PostgREST da así los `numeric`).
 * - Un MONTO ausente o `null` es `null`: la pantalla pinta «—», nunca un 0
 *   inventado. Un CONTEO ausente (facturas, devoluciones, cuentas…) es forma
 *   inválida y lanza: un conteo que falta no se puede leer como cero.
 * - Un estado, módulo, tipo o grano desconocido LANZA; no se descarta en
 *   silencio. `por_hora` exige 24 posiciones, todas numéricas.
 * - Cada `parse*` lanza un `Error` en español con la ruta del campo roto; la
 *   capa de datos lo convierte en un bloque `error` sin tumbar la pantalla.
 *
 * Puro: sin React ni Supabase, y nada `server-only` (se importa desde el
 * navegador). Los ayudantes se repiten de `paneles/parse.ts` a propósito, para
 * no tocar ese archivo.
 */

type Json = Record<string, unknown>;

function objeto(valor: unknown, ruta: string): Json {
  if (typeof valor !== "object" || valor === null || Array.isArray(valor)) {
    throw new Error(`${ruta}: se esperaba un objeto`);
  }
  return valor as Json;
}

function lista(valor: unknown, ruta: string): unknown[] {
  if (!Array.isArray(valor)) throw new Error(`${ruta}: se esperaba una lista`);
  return valor;
}

function numero(valor: unknown, ruta: string): number {
  if (typeof valor === "number" && Number.isFinite(valor)) return valor;
  if (typeof valor === "string" && valor.trim() !== "") {
    const convertido = Number(valor);
    if (Number.isFinite(convertido)) return convertido;
  }
  throw new Error(`${ruta}: se esperaba un número`);
}

function numeroONull(valor: unknown, ruta: string): number | null {
  return valor === null || valor === undefined ? null : numero(valor, ruta);
}

function texto(valor: unknown, ruta: string): string {
  if (typeof valor !== "string") throw new Error(`${ruta}: se esperaba un texto`);
  return valor;
}

function textoONull(valor: unknown, ruta: string): string | null {
  return valor === null || valor === undefined ? null : texto(valor, ruta);
}

function booleano(valor: unknown, ruta: string): boolean {
  if (typeof valor !== "boolean") throw new Error(`${ruta}: se esperaba verdadero o falso`);
  return valor;
}

function uno<T extends string>(valor: unknown, permitidos: readonly T[], ruta: string): T {
  if (typeof valor === "string" && (permitidos as readonly string[]).includes(valor)) return valor as T;
  throw new Error(`${ruta}: valor no válido (${permitidos.join(", ")})`);
}

function filas<T>(valor: unknown, ruta: string, leer: (fila: Json, ruta: string) => T): T[] {
  return lista(valor, ruta).map((fila, i) => leer(objeto(fila, `${ruta}[${i}]`), `${ruta}[${i}]`));
}

const MODULOS: readonly ModuloVenta[] = ["online", "tienda", "por_clasificar"];
const ESTADOS: readonly EstadoPedido[] = ["en_espera", "por_confirmar", "facturada", "descartada", "error"];
const TIPOS_ALERTA: readonly TipoAlerta[] = ["en_espera_24h", "descartado_sin_factura", "productos_distintos", "error_al_crear"];
const GRANOS = ["hora", "dia", "mes"] as const;

// ---------------------------------------------------------------------------
// Piezas compartidas
// ---------------------------------------------------------------------------

function montos(j: Json, ruta: string): Montos {
  return {
    base: numeroONull(j.base, `${ruta}.base`),
    iva: numeroONull(j.iva, `${ruta}.iva`),
    total: numeroONull(j.total, `${ruta}.total`),
    divisa: numeroONull(j.divisa, `${ruta}.divisa`),
  };
}

function resumenModulo(valor: unknown, ruta: string): ResumenModulo {
  const j = objeto(valor, ruta);
  return {
    ...montos(j, ruta),
    facturas: numero(j.facturas, `${ruta}.facturas`),
    devoluciones: numero(j.devoluciones, `${ruta}.devoluciones`),
    ticketBase: numeroONull(j.ticket_base, `${ruta}.ticket_base`),
    ticketDivisa: numeroONull(j.ticket_divisa, `${ruta}.ticket_divisa`),
  };
}

/** `{online, tienda, por_clasificar}` con cada monto nullable: el objeto es obligatorio, sus montos no. */
function divisaPorModulo(valor: unknown, ruta: string): Record<ModuloVenta, number | null> {
  const j = objeto(valor, ruta);
  return {
    online: numeroONull(j.online, `${ruta}.online`),
    tienda: numeroONull(j.tienda, `${ruta}.tienda`),
    por_clasificar: numeroONull(j.por_clasificar, `${ruta}.por_clasificar`),
  };
}

function ventaPorNombre(j: Json, ruta: string): VentaPorNombre {
  return {
    id: texto(j.id, `${ruta}.id`),
    nombre: texto(j.nombre, `${ruta}.nombre`),
    facturas: numero(j.facturas, `${ruta}.facturas`),
    base: numero(j.base, `${ruta}.base`),
    divisa: numeroONull(j.divisa, `${ruta}.divisa`),
  };
}

function pedido(j: Json, ruta: string): PedidoSaint {
  return {
    borradorId: texto(j.borrador_id, `${ruta}.borrador_id`),
    creadoEn: texto(j.creado_en, `${ruta}.creado_en`),
    numeroEspera: textoONull(j.numero_espera, `${ruta}.numero_espera`),
    cliente: textoONull(j.cliente, `${ruta}.cliente`),
    asesorId: textoONull(j.asesor_id, `${ruta}.asesor_id`),
    asesor: textoONull(j.asesor, `${ruta}.asesor`),
    estado: uno(j.estado, ESTADOS, `${ruta}.estado`),
    errorTexto: textoONull(j.error_texto, `${ruta}.error_texto`),
    facturaNumero: textoONull(j.factura_numero, `${ruta}.factura_numero`),
    facturadaEn: textoONull(j.facturada_en, `${ruta}.facturada_en`),
    facturaMonto: numeroONull(j.factura_monto, `${ruta}.factura_monto`),
    facturadoPor: textoONull(j.facturado_por, `${ruta}.facturado_por`),
    productosConDiferencia: numero(j.productos_con_diferencia, `${ruta}.productos_con_diferencia`),
  };
}

// ---------------------------------------------------------------------------
// Las siete lecturas
// ---------------------------------------------------------------------------

export function parseTotales(json: unknown): FacturadoTotales {
  const j = objeto(json, "totales");
  const m = objeto(j.modulos, "modulos");
  const modulos = Object.fromEntries(MODULOS.map((id) => [id, resumenModulo(m[id], `modulos.${id}`)])) as Record<
    ModuloVenta,
    ResumenModulo
  >;
  const cuadre = objeto(j.cuadre, "cuadre");
  return {
    modulos,
    total: resumenModulo(j.total, "total"),
    grano: uno(j.grano, GRANOS, "grano"),
    serie: filas(j.serie, "serie", (f, ruta): PuntoSerie => ({
      clave: texto(f.clave, `${ruta}.clave`),
      online: numero(f.online, `${ruta}.online`),
      tienda: numero(f.tienda, `${ruta}.tienda`),
      porClasificar: numero(f.por_clasificar, `${ruta}.por_clasificar`),
      divisa: divisaPorModulo(f.divisa, `${ruta}.divisa`),
    })),
    cuadre: {
      diaria: numeroONull(cuadre.diaria, "cuadre.diaria"),
      detalle: numeroONull(cuadre.detalle, "cuadre.detalle"),
      diferencia: numeroONull(cuadre.diferencia, "cuadre.diferencia"),
    },
    porClasificarDetalle: filas(j.por_clasificar_detalle, "por_clasificar_detalle", (f, ruta) => ({
      estacion: textoONull(f.estacion, `${ruta}.estacion`),
      usuario: textoONull(f.usuario, `${ruta}.usuario`),
      facturas: numero(f.facturas, `${ruta}.facturas`),
      base: numero(f.base, `${ruta}.base`),
    })),
    origenComparable: booleano(j.origen_comparable, "origen_comparable"),
    ultimoDocumentoEn: textoONull(j.ultimo_documento_en, "ultimo_documento_en"),
  };
}

export function parseOnline(json: unknown): FacturadoOnline {
  const j = objeto(json, "online");
  const sinAsignar = objeto(j.crm_sin_asignar, "crm_sin_asignar");
  return {
    porAsesor: filas(j.por_asesor, "por_asesor", ventaPorNombre),
    crmSinAsignar: {
      facturas: numero(sinAsignar.facturas, "crm_sin_asignar.facturas"),
      base: numero(sinAsignar.base, "crm_sin_asignar.base"),
      divisa: numeroONull(sinAsignar.divisa, "crm_sin_asignar.divisa"),
    },
    directoPorUsuario: filas(j.directo_por_usuario, "directo_por_usuario", ventaPorNombre),
    crm: montos(objeto(j.crm, "crm"), "crm"),
    directo: montos(objeto(j.directo, "directo"), "directo"),
  };
}

export function parseTienda(json: unknown): FacturadoTienda {
  const j = objeto(json, "tienda");
  const horas = lista(j.por_hora, "por_hora");
  if (horas.length !== 24) throw new Error(`por_hora: se esperaban 24 valores y llegaron ${horas.length}`);
  return {
    porCaja: filas(j.por_caja, "por_caja", ventaPorNombre),
    porCajero: filas(j.por_cajero, "por_cajero", ventaPorNombre),
    porHora: horas.map((celda, i) => numero(celda, `por_hora[${i}]`)),
  };
}

export function parseProductos(json: unknown): ProductoVendido[] {
  return filas(json, "productos", (f, ruta) => ({
    codigo: texto(f.codigo, `${ruta}.codigo`),
    descripcion: texto(f.descripcion, `${ruta}.descripcion`),
    cantidad: numero(f.cantidad, `${ruta}.cantidad`),
    base: numero(f.base, `${ruta}.base`),
  }));
}

export function parsePedidos(json: unknown): PaginaPedidos {
  const j = objeto(json, "pedidos");
  const e = objeto(j.por_estado, "por_estado");
  return {
    filas: filas(j.filas, "filas", pedido),
    hayMas: booleano(j.hay_mas, "hay_mas"),
    porEstado: {
      en_espera: numero(e.en_espera, "por_estado.en_espera"),
      por_confirmar: numero(e.por_confirmar, "por_estado.por_confirmar"),
      facturada: numero(e.facturada, "por_estado.facturada"),
      descartada: numero(e.descartada, "por_estado.descartada"),
      error: numero(e.error, "por_estado.error"),
      conDiferencia: numero(e.con_diferencia, "por_estado.con_diferencia"),
    },
  };
}

export function parsePedidoProductos(json: unknown): ProductoDelPedido[] {
  return filas(json, "productos del pedido", (f, ruta) => ({
    codigo: texto(f.codigo, `${ruta}.codigo`),
    descripcion: texto(f.descripcion, `${ruta}.descripcion`),
    pedido: numero(f.pedido, `${ruta}.pedido`),
    // `null` explícito = la factura aún no trae renglones (C3); una clave AUSENTE sigue siendo
    // un contrato roto (`numero(undefined)` lanza).
    facturado: f.facturado === null ? null : numero(f.facturado, `${ruta}.facturado`),
  }));
}

export function parseAlertas(json: unknown): AlertaPedidos[] {
  return filas(json, "alertas", (f, ruta) => ({
    tipo: uno(f.tipo, TIPOS_ALERTA, `${ruta}.tipo`),
    cuenta: numero(f.cuenta, `${ruta}.cuenta`),
    filas: filas(f.filas, `${ruta}.filas`, pedido),
  }));
}
