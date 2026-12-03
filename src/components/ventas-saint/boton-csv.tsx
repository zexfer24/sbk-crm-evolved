"use client";

import { Download } from "lucide-react";
import { useState } from "react";

export interface BotonCsvProps {
  /** Sale de `nombreArchivoCsv`. */
  archivo: string;
  /** El texto de `aCsv`; puede pedir más datos antes. Si lanza, se avisa y no se descarga nada. */
  generar: () => string | Promise<string>;
  etiqueta?: string;
}

/** Descarga un CSV armado en el navegador: lo que ya se ve en pantalla, sin otra función en la base. */
export function BotonCsv({ archivo, generar, etiqueta = "CSV" }: BotonCsvProps) {
  const [estado, setEstado] = useState<"listo" | "ocupado" | "error">("listo");

  async function descargar() {
    setEstado("ocupado");
    try {
      const url = URL.createObjectURL(new Blob([await generar()], { type: "text/csv;charset=utf-8" }));
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.download = archivo;
      enlace.click();
      // En el mismo instante algunos navegadores cancelan la descarga.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setEstado("listo");
    } catch {
      setEstado("error");
    }
  }

  return (
    <span className="vs-csv">
      <button type="button" className="vs-boton" onClick={descargar} disabled={estado === "ocupado"}>
        <Download size={14} aria-hidden="true" /> {etiqueta}
      </button>
      {estado === "error" && <span role="alert">No se pudo armar el archivo. Reintenta.</span>}
    </span>
  );
}
