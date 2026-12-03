"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { PanelHoja } from "@/components/paneles/panel-hoja";
import type { Bloque } from "@/lib/paneles-data";
import { createClient } from "@/lib/supabase/client";
import { fetchPedidoProductos } from "@/lib/ventas-saint/datos";
import type { PedidoSaint, ProductoDelPedido } from "@/lib/ventas-saint/tipos";
import { cantidadTexto, diferenciaProducto, etiquetaEstado, fechaHoraCaracas, marcaCambios } from "./estado-pedido";
import "./pedidos.css";

const SIN_DATO = "—";

export interface PedidoHojaProps {
  /** El pedido a mostrar; `null` deja la hoja cerrada. */
  pedido: PedidoSaint | null;
  /** Solo gerencia ve quién lo envió: la base ya limita al asesor a lo suyo. */
  esGerencia: boolean;
  onCerrar: () => void;
}

const LECTURA_FALLIDA: Bloque<ProductoDelPedido[]> = {
  ok: false,
  motivo: "error",
  detalle: "No se pudieron leer los productos del pedido. Reintenta.",
};

function Dato({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return (
    <div className="pe-dato">
      <dt>{etiqueta}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function ChipEstado({ pedido }: { pedido: PedidoSaint }) {
  const { texto, tono } = etiquetaEstado(pedido.estado);
  const cambios = marcaCambios(pedido.productosConDiferencia);
  return (
    <span className="pe-estado">
      <span className={`pn-chip pn-chip--${tono}`}>{texto}</span>
      {cambios && <span className="pn-chip pn-chip--alerta">{cambios}</span>}
    </span>
  );
}

function TablaProductos({ productos, conFactura }: { productos: ProductoDelPedido[]; conFactura: boolean }) {
  return (
    <div className="pn-tabla-wrap">
      <table className="pn-tabla pe-productos">
        <thead>
          <tr>
            <th scope="col">Producto</th>
            <th scope="col" className="pn-der">
              Pedido
            </th>
            {conFactura && (
              <th scope="col" className="pn-der">
                Facturado
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {productos.map((p) => {
            const diferencia = conFactura ? diferenciaProducto(p) : null;
            return (
              <tr key={p.codigo}>
                <td>
                  <span className="pe-producto">{p.descripcion}</span>
                  <small className="pe-codigo">{p.codigo}</small>
                </td>
                <td className="pn-der">{cantidadTexto(p.pedido)}</td>
                {conFactura && (
                  <td className="pn-der">
                    {p.facturado === null ? SIN_DATO : cantidadTexto(p.facturado)}
                    {diferencia && <span className={`pn-chip pn-chip--${diferencia.tono} pe-diferencia`}>{diferencia.texto}</span>}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** La lectura guarda a qué «versión» del pedido corresponde: una lectura de otra versión no se pinta. */
interface LecturaConClave {
  clave: string;
  bloque: Bloque<ProductoDelPedido[]>;
}

function ContenidoPedido({ pedido, esGerencia }: { pedido: PedidoSaint; esGerencia: boolean }) {
  const [lectura, setLectura] = useState<LecturaConClave | null>(null);
  const [intento, setIntento] = useState(0);

  // Qué se leyó y con qué estado del pedido: lo leído cuando aún no había factura compara
  // contra «0 facturado», y el refresco de 60 s puede pasar el pedido abierto a `facturada`
  // (3/12/2026, revisión visual: la tabla habría dicho «no se facturó» en falso). Por eso el
  // estado y el número de factura entran en la clave de la lectura y en las dependencias.
  const clave = `${pedido.borradorId}|${pedido.estado}|${pedido.facturaNumero ?? ""}|${intento}`;

  // Pide los productos al montar (la hoja se monta con `key` por pedido, así que otro pedido
  // es otro componente), otra vez con Reintentar y otra vez si el pedido cambia de estado.
  // `cancelado` descarta una respuesta que llega cuando ya se cerró la hoja, se abrió otro
  // pedido o hay una lectura más nueva: una respuesta vieja nunca pisa a la nueva.
  useEffect(() => {
    let cancelado = false;
    fetchPedidoProductos(createClient(), pedido.borradorId).then(
      (bloque) => {
        if (!cancelado) setLectura({ clave, bloque });
      },
      () => {
        if (!cancelado) setLectura({ clave, bloque: LECTURA_FALLIDA });
      }
    );
    return () => {
      cancelado = true;
    };
  }, [pedido.borradorId, clave]);

  function reintentar() {
    setLectura(null);
    setIntento((n) => n + 1);
  }

  // Una lectura de otra clave (el pedido cambió de estado) es «todavía leyendo»: no se pinta.
  const vigente = lectura !== null && lectura.clave === clave ? lectura.bloque : null;

  const facturado = pedido.estado === "facturada";

  return (
    <div className="pe-hoja">
      <dl className="pe-datos">
        <Dato etiqueta="Estado">
          <ChipEstado pedido={pedido} />
        </Dato>
        <Dato etiqueta="Cliente">{pedido.cliente ?? "Sin cliente"}</Dato>
        {esGerencia && <Dato etiqueta="Lo envió">{pedido.asesor ?? "Sin asignar"}</Dato>}
        <Dato etiqueta="Enviado">{fechaHoraCaracas(pedido.creadoEn)}</Dato>
        {pedido.facturaNumero !== null && (
          <>
            <Dato etiqueta="Factura">{pedido.facturaNumero}</Dato>
            <Dato etiqueta="Facturada">{pedido.facturadaEn ? fechaHoraCaracas(pedido.facturadaEn) : SIN_DATO}</Dato>
            <Dato etiqueta="Lo facturó">{pedido.facturadoPor ?? SIN_DATO}</Dato>
          </>
        )}
      </dl>

      {pedido.errorTexto && (
        <p className="pe-error">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{pedido.errorTexto}</span>
        </p>
      )}

      {!facturado && <p className="pe-nota">Todavía no tiene factura</p>}

      {vigente === null ? (
        <p className="pe-nota" role="status">
          Leyendo los productos…
        </p>
      ) : !vigente.ok ? (
        <div className="pn-degradado" role="alert" aria-label="Productos del pedido">
          <AlertTriangle size={18} aria-hidden="true" />
          <p className="pn-degradado__txt">
            <b>No disponible:</b> {vigente.detalle}
          </p>
          <button type="button" className="pn-boton" onClick={reintentar}>
            <RefreshCw size={13} aria-hidden="true" />
            Reintentar
          </button>
        </div>
      ) : vigente.dato.length === 0 ? (
        <p className="pe-nota">Este pedido no tiene productos registrados.</p>
      ) : (
        <>
          <TablaProductos productos={vigente.dato} conFactura={facturado} />
          {facturado && vigente.dato.some((p) => p.facturado === null) && (
            <p className="pe-nota">SAINT todavía no envió los productos de esta factura.</p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Detalle de un pedido enviado a SAINT (plan del 2/12/2026, V-T7): lo pedido frente a lo
 * facturado, con cada diferencia dicha en texto además de color. Sin precios ni costos: la
 * pregunta de esta hoja es «¿salió lo que se pidió?», no «¿a cuánto?».
 */
export function PedidoHoja({ pedido, esGerencia, onCerrar }: PedidoHojaProps) {
  return (
    <PanelHoja
      abierta={pedido !== null}
      titulo={pedido ? `Pedido ${pedido.numeroEspera ?? "sin número"}` : "Pedido"}
      onCerrar={onCerrar}
    >
      {pedido && <ContenidoPedido key={pedido.borradorId} pedido={pedido} esGerencia={esGerencia} />}
    </PanelHoja>
  );
}
