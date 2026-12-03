"use client";

import { useState, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { SlidingPills } from "@/components/sliding-pills";
import { BotonCsv } from "@/components/ventas-saint/boton-csv";
import { createClient } from "@/lib/supabase/client";
import { aCsv, nombreArchivoCsv, type ColumnaCsv } from "@/lib/ventas-saint/csv";
import { fetchPedidos } from "@/lib/ventas-saint/datos";
import { formatoBs } from "@/lib/ventas-saint/moneda";
import type { PeriodoResuelto, RangoDias } from "@/lib/ventas-saint/periodos";
import type { PaginaPedidos, PedidoSaint } from "@/lib/ventas-saint/tipos";
import {
  actualizarEnSitio,
  conteoDeFiltro,
  cursorDe,
  etiquetaEstado,
  fechaHoraCaracas,
  FILTROS_PEDIDOS,
  marcaCambios,
  parametrosDeFiltro,
  unirFilas,
  type FiltroPedidosId,
} from "./estado-pedido";
import { PedidoHoja } from "./pedido-hoja";
import { sinCorte } from "./variacion";
import "./pedidos.css";

export interface ListaPedidosProps {
  periodo: PeriodoResuelto;
  /** La primera página, sin filtros, leída en el servidor. Cada refresco del marco trae una nueva. */
  pagina: PaginaPedidos;
  esGerencia: boolean;
}

/** Filas por petición al armar el CSV (la lista en pantalla usa el tamaño de página de la base). */
const LIMITE_CSV = 200;
/** Tope del CSV: pasado esto el archivo dice que quedó corto. */
export const MAX_FILAS_CSV = 2000;

const SIN_DATO = "—";

// ---------------------------------------------------------------------------
// Estado de la lista
// ---------------------------------------------------------------------------

interface Reintento {
  modo: "filtrar" | "mas";
  filtro: FiltroPedidosId;
}

interface Estado {
  /** La píldora marcada. Mientras carga ya es la nueva; si falla vuelve a `filtroDeFilas`. */
  filtro: FiltroPedidosId;
  /** El filtro al que pertenecen las filas que se ven. */
  filtroDeFilas: FiltroPedidosId;
  filas: PedidoSaint[];
  hayMas: boolean;
  porEstado: PaginaPedidos["porEstado"];
  /** Ya se cargó al menos una página más allá de la primera. */
  extra: boolean;
  cargando: "filtrar" | "mas" | null;
  error: { detalle: string; reintento: Reintento } | null;
  /**
   * Número de la última petición lanzada (o de un reinicio por cambio de período). Una
   * respuesta solo se aplica si el suyo sigue siendo el vigente: una respuesta vieja nunca
   * pisa a la nueva. Vive en el estado y no en un ref porque se compara DENTRO de
   * `setEstado(e => …)`, que siempre ve el valor al día.
   */
  peticion: number;
}

function estadoInicial(pagina: PaginaPedidos): Estado {
  return {
    filtro: "todos",
    filtroDeFilas: "todos",
    filas: unirFilas([], pagina.filas),
    hayMas: pagina.hayMas,
    porEstado: pagina.porEstado,
    extra: false,
    cargando: null,
    error: null,
    peticion: 0,
  };
}

/**
 * Llega una página nueva de la lectura del servidor (el marco refresca cada 60 s). Con
 * «Todos» y sin páginas extra se reemplaza todo, así aparecen los pedidos nuevos. Con un
 * filtro, con páginas extra o con una carga en curso se CONSERVAN las filas (cambiarlas
 * le quitaría al asesor lo que estaba mirando, o abriría un hueco bajo el cursor): se
 * actualizan los conteos y las filas que ya se veían y vuelven en la página nueva.
 */
function conPaginaNueva(e: Estado, pagina: PaginaPedidos): Estado {
  const reemplaza = e.filtroDeFilas === "todos" && !e.extra && e.cargando !== "mas";
  return reemplaza
    ? { ...e, filas: unirFilas([], pagina.filas), hayMas: pagina.hayMas, porEstado: pagina.porEstado }
    : { ...e, filas: actualizarEnSitio(e.filas, pagina.filas), porEstado: pagina.porEstado };
}

function aplicar(e: Estado, pagina: PaginaPedidos, reintento: Reintento): Estado {
  const alAgregar = reintento.modo === "mas";
  return {
    ...e,
    filtro: reintento.filtro,
    filtroDeFilas: reintento.filtro,
    filas: alAgregar ? unirFilas(e.filas, pagina.filas) : unirFilas([], pagina.filas),
    hayMas: pagina.hayMas,
    porEstado: pagina.porEstado,
    extra: alAgregar,
    cargando: null,
    error: null,
  };
}

function fallar(e: Estado, detalle: string, reintento: Reintento): Estado {
  // Se conserva lo que había y la píldora vuelve al filtro de esas filas: nada engaña.
  return { ...e, filtro: e.filtroDeFilas, cargando: null, error: { detalle, reintento } };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

type FilaCsv = PedidoSaint | { aviso: string };

function columnasCsv(esGerencia: boolean): ColumnaCsv<FilaCsv>[] {
  const de = (leer: (p: PedidoSaint) => string | number | null): ((f: FilaCsv) => string | number | null) => {
    return (f) => ("aviso" in f ? null : leer(f));
  };
  return [
    { titulo: "N.º de espera", valor: (f) => ("aviso" in f ? f.aviso : f.numeroEspera) },
    { titulo: "Cliente", valor: de((p) => p.cliente) },
    ...(esGerencia ? [{ titulo: "Lo envió", valor: de((p) => p.asesor ?? "Sin asignar") }] : []),
    { titulo: "Fecha", valor: de((p) => fechaHoraCaracas(p.creadoEn)) },
    { titulo: "Estado", valor: de((p) => etiquetaEstado(p.estado).texto) },
    { titulo: "Productos con cambios", valor: de((p) => p.productosConDiferencia) },
    { titulo: "Factura", valor: de((p) => p.facturaNumero) },
    { titulo: "Monto (Bs)", valor: de((p) => p.facturaMonto) },
    { titulo: "Lo facturó", valor: de((p) => p.facturadoPor) },
    { titulo: "Error", valor: de((p) => p.errorTexto) },
  ];
}

/**
 * Recorre el cursor del filtro actual hasta que no haya más páginas o se llegue a
 * `MAX_FILAS_CSV`. Si una página falla LANZA: un archivo a medias que parezca completo
 * es peor que ningún archivo. Si quedó corto, la última fila del archivo lo dice.
 */
async function armarCsv(rango: RangoDias, filtro: FiltroPedidosId, esGerencia: boolean): Promise<string> {
  const sb = createClient();
  let filas: PedidoSaint[] = [];
  let hayMas = false;
  let cursor = undefined as ReturnType<typeof cursorDe>;
  for (;;) {
    const bloque = await fetchPedidos(sb, rango, {
      ...parametrosDeFiltro(filtro),
      limite: LIMITE_CSV,
      ...(cursor ? { cursor } : {}),
    });
    if (!bloque.ok) throw new Error(bloque.detalle);
    filas = unirFilas(filas, bloque.dato.filas);
    hayMas = bloque.dato.hayMas;
    const siguiente = cursorDe(bloque.dato.filas);
    if (!hayMas || filas.length >= MAX_FILAS_CSV || !siguiente) break;
    cursor = siguiente;
  }

  const corto = hayMas || filas.length > MAX_FILAS_CSV;
  const filasCsv: FilaCsv[] = filas.slice(0, MAX_FILAS_CSV);
  if (corto) {
    filasCsv.push({
      aviso: `Archivo incompleto: solo las primeras ${MAX_FILAS_CSV.toLocaleString("es-VE")} filas. Acorta el período o elige un filtro.`,
    });
  }
  return aCsv(columnasCsv(esGerencia), filasCsv);
}

// ---------------------------------------------------------------------------
// Fila
// ---------------------------------------------------------------------------

function Celda({
  etiqueta,
  clase = "",
  children,
}: {
  /** El rótulo que la tarjeta del teléfono pinta encima del dato (`::before`). */
  etiqueta?: string;
  clase?: string;
  children: ReactNode;
}) {
  // El espacio al final separa los datos en el nombre accesible del botón de la fila.
  return (
    <>
      <span className={`pe-celda ${clase}`.trim()} data-label={etiqueta}>
        {children}
      </span>{" "}
    </>
  );
}

/** Un pedido: toda la fila es un botón, así que se abre con clic, Enter o espacio. */
export function FilaPedido({
  pedido,
  esGerencia,
  onAbrir,
}: {
  pedido: PedidoSaint;
  esGerencia: boolean;
  onAbrir: (pedido: PedidoSaint) => void;
}) {
  const { texto, tono } = etiquetaEstado(pedido.estado);
  const cambios = marcaCambios(pedido.productosConDiferencia);
  return (
    <li>
      <button type="button" className="pe-fila" onClick={() => onAbrir(pedido)}>
        <Celda clase="pe-celda--primera pe-numero">{pedido.numeroEspera ?? SIN_DATO}</Celda>
        <Celda etiqueta="Cliente">{pedido.cliente ?? "Sin cliente"}</Celda>
        {esGerencia && <Celda etiqueta="Lo envió">{pedido.asesor ?? "Sin asignar"}</Celda>}
        <Celda etiqueta="Fecha">
          <time dateTime={pedido.creadoEn}>{fechaHoraCaracas(pedido.creadoEn)}</time>
        </Celda>
        <Celda etiqueta="Estado" clase="pe-celda--estado">
          <span className={`pn-chip pn-chip--${tono}`}>{texto}</span>
          {cambios && <span className="pn-chip pn-chip--alerta">{cambios}</span>}
        </Celda>
        <Celda etiqueta="Factura">{pedido.facturaNumero ?? SIN_DATO}</Celda>
        <Celda etiqueta="Monto" clase="pn-der">
          {sinCorte(formatoBs(pedido.facturaMonto))}
        </Celda>
        <Celda etiqueta="Lo facturó">{pedido.facturadoPor ?? SIN_DATO}</Celda>
      </button>
    </li>
  );
}

function CabeceraPedidos({ esGerencia }: { esGerencia: boolean }) {
  return (
    <div className="pe-cab" aria-hidden="true">
      <span>N.º espera</span>
      <span>Cliente</span>
      {esGerencia && <span>Lo envió</span>}
      <span>Fecha</span>
      <span>Estado</span>
      <span>Factura</span>
      <span className="pn-der">Monto</span>
      <span>Lo facturó</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lista
// ---------------------------------------------------------------------------

/**
 * Pedidos del CRM enviados a SAINT (plan del 2/12/2026, V-T7): filtros por estado,
 * «Cargar más» y el detalle de cada uno en una hoja. Filtrar y paginar piden al
 * NAVEGADOR (`fetchPedidos`, que la base vuelve a limitar a lo que ese usuario puede ver);
 * la primera página y cada refresco de 60 s llegan por `pagina`.
 */
export function ListaPedidos({ periodo, pagina, esGerencia }: ListaPedidosProps) {
  const [estado, setEstado] = useState<Estado>(() => estadoInicial(pagina));
  const [seleccionado, setSeleccionado] = useState<PedidoSaint | null>(null);
  const [previo, setPrevio] = useState({ pagina, desde: periodo.desde, hasta: periodo.hasta });

  // Patrón de React «ajustar el estado cuando cambia una prop» (sin efecto): un período
  // nuevo reinicia TODO y descarta lo que viniera en vuelo; una página nueva con el mismo
  // período es el refresco de 60 s.
  if (previo.desde !== periodo.desde || previo.hasta !== periodo.hasta) {
    setPrevio({ pagina, desde: periodo.desde, hasta: periodo.hasta });
    setEstado((e) => ({ ...estadoInicial(pagina), peticion: e.peticion + 1 }));
    setSeleccionado(null);
  } else if (previo.pagina !== pagina) {
    setPrevio({ ...previo, pagina });
    setEstado((e) => conPaginaNueva(e, pagina));
  }

  const rango: RangoDias = { desde: periodo.desde, hasta: periodo.hasta };

  function pedir(reintento: Reintento) {
    const numero = estado.peticion + 1;
    const cursor = reintento.modo === "mas" ? cursorDe(estado.filas) : undefined;
    setEstado({ ...estado, filtro: reintento.filtro, cargando: reintento.modo, error: null, peticion: numero });
    fetchPedidos(createClient(), rango, { ...parametrosDeFiltro(reintento.filtro), ...(cursor ? { cursor } : {}) }).then(
      (bloque) => {
        setEstado((e) => {
          if (e.peticion !== numero) return e;
          return bloque.ok ? aplicar(e, bloque.dato, reintento) : fallar(e, bloque.detalle, reintento);
        });
      },
      () => {
        setEstado((e) => (e.peticion !== numero ? e : fallar(e, "Hubo un corte al leer la lista. Reintenta.", reintento)));
      }
    );
  }

  function elegirFiltro(nuevo: FiltroPedidosId) {
    if (nuevo !== estado.filtro) pedir({ modo: "filtrar", filtro: nuevo });
  }

  // La hoja muestra la versión más nueva del pedido si el refresco lo actualizó.
  const abierto = seleccionado
    ? (estado.filas.find((f) => f.borradorId === seleccionado.borradorId) ?? seleccionado)
    : null;
  const n = estado.filas.length;

  return (
    <section className="pe-lista-pedidos" aria-label={esGerencia ? "Pedidos enviados a SAINT" : "Mis pedidos"}>
      {esGerencia && <p className="pe-titulo">Pedidos enviados a SAINT</p>}

      <div className="pe-barra">
        <div className="pn-scroll">
          <SlidingPills
            ariaLabel="Filtrar pedidos"
            tone="segmented"
            value={estado.filtro}
            onChange={elegirFiltro}
            items={FILTROS_PEDIDOS.map((f) => ({
              value: f.id,
              label: f.etiqueta,
              count: conteoDeFiltro(estado.porEstado, f.id),
            }))}
          />
        </div>
        <BotonCsv
          archivo={nombreArchivoCsv("pedidos", periodo.desde, periodo.hasta)}
          generar={() => armarCsv(rango, estado.filtroDeFilas, esGerencia)}
        />
      </div>

      {estado.error && (
        <div className="pe-aviso" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <p className="pe-aviso__txt">
            <b>No se pudieron cargar los pedidos:</b> {estado.error.detalle}
          </p>
          <button
            type="button"
            className="pn-boton"
            onClick={() => estado.error && pedir(estado.error.reintento)}
          >
            <RefreshCw size={13} aria-hidden="true" />
            Reintentar
          </button>
        </div>
      )}

      {n === 0 ? (
        <p className="pe-vacio">
          {estado.filtroDeFilas === "todos" ? "No hay pedidos en este período." : "No hay pedidos con este filtro en el período."}
        </p>
      ) : (
        <div className={`pe-tabla${esGerencia ? "" : " pe-tabla--sin-envio"}`}>
          <CabeceraPedidos esGerencia={esGerencia} />
          <ul className="pe-lista" aria-busy={estado.cargando !== null}>
            {estado.filas.map((pedido) => (
              <FilaPedido key={pedido.borradorId} pedido={pedido} esGerencia={esGerencia} onAbrir={setSeleccionado} />
            ))}
          </ul>
        </div>
      )}

      <p className="pe-resumen">
        {n} {n === 1 ? "pedido" : "pedidos"} en la lista
      </p>

      {/* 3/12/2026: SAINT no deja saber si se facturó un pedido enviado antes del 2/12/2026 (263 en
          producción), así que caen en «Por confirmar». Se dice a TODOS los roles, con el conteo del
          período (no el del filtro): sin esta nota, ese número parecería un atraso de la tienda. */}
      {estado.porEstado.por_confirmar > 0 && (
        <p className="pe-resumen" data-testid="nota-por-confirmar">
          Los pedidos enviados antes del 2/12/2026 quedan «Por confirmar»: no hay forma de saber si se facturaron.
        </p>
      )}

      {estado.hayMas && (
        <div className="pe-mas">
          <button
            type="button"
            className="pn-boton"
            disabled={estado.cargando !== null}
            onClick={() => pedir({ modo: "mas", filtro: estado.filtroDeFilas })}
          >
            {estado.cargando === "mas" ? "Cargando…" : "Cargar más"}
          </button>
        </div>
      )}

      <PedidoHoja pedido={abierto} esGerencia={esGerencia} onCerrar={() => setSeleccionado(null)} />
    </section>
  );
}
