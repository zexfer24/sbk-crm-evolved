// ---------------------------------------------------------------------------
// PUNTO DE ENTRADA REAL de la autorrevisión de sombra (T7 de «Seba v2 entrena 48 h en
// la sombra», 29/11/2026). FUERA de la suite normal (`vitest.config.ts` lo excluye);
// el Claude del VPS lo corre cada 6 h durante el entrenamiento:
//
//   npm run sombra:autorrevision
//
// La lógica vive en `sombra-autorrevision.ts` (con sus pruebas en la suite normal);
// este archivo solo lee el entorno, arma los clientes, corre y reporta.
//
// Entorno (si falta cualquiera de las dos, FALLA con un mensaje claro: nunca se salta,
// un entrenamiento sin autorrevisión no puede parecer «verde»):
//   SOMBRA_SUPABASE_URL   URL de la API de la base (Kong)
//   SOMBRA_SUPABASE_KEY   service_role (lee los borradores; escribe SOLO la fila de resumen)
//   SOMBRA_DESDE          opcional, ISO: fuerza desde cuándo revisar. Sin él, el inicio del
//                         entrenamiento (`agent_settings.entrenamiento_inicio`).
//
// Solo lectura sobre la base: el cliente que lee es el espía del arnés (lanza ante cualquier
// escritura y se exige 0 intentos al final). La ÚNICA escritura es un INSERT en
// `seba_entrenamiento_corridas`, con un cliente service_role SEPARADO.
//
// Salida: el reporte `privado/seba-v2/autorrevision-<AAAA-MM-DD-HHmm>.md` (con texto de
// clientes, ignorado por git; la hora es la de Caracas) y UNA línea JSON con
// `{ estado, faltan, borradores, falla, dudoso, archivo }`. Vitest imprime su propio
// pie después de los tests, así que la config (`vitest.sombra-autorrevision.config.ts`)
// agrega un reporter que repite esa línea AL FINAL: es la última línea de stdout.
// ---------------------------------------------------------------------------
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database, Json } from "@/lib/supabase/database.types";
import { crearEspiaDeSoloLectura } from "./arnes-turnos-v2.espia";
import { correrAutorrevision, type FilaDeCorrida } from "./sombra-autorrevision";

/** La misma ruta que repite el reporter de `vitest.sombra-autorrevision.config.ts`. */
const ARCHIVO_DEL_RESULTADO = path.resolve(process.cwd(), "privado", "seba-v2", ".sombra-autorrevision-ultimo.json");

/** Directo al descriptor 1: vitest descarta la consola de un archivo en un entorno sin terminal. */
function imprimir(texto: string): void {
  fs.writeSync(1, `${texto}\n`);
}

describe("autorrevisión de borradores de sombra", () => {
  it("revisa los borradores del entrenamiento, escribe el reporte y deja la fila de resumen", async () => {
    // Una corrida anterior no puede dejar su línea pegada a esta (el reporter la repite al final).
    fs.rmSync(ARCHIVO_DEL_RESULTADO, { force: true });

    const faltan = ["SOMBRA_SUPABASE_URL", "SOMBRA_SUPABASE_KEY"].filter((nombre) => !process.env[nombre]);
    if (faltan.length > 0) {
      throw new Error(
        `Falta ${faltan.join(" y ")} en el entorno: la autorrevisión de sombra no puede correr sin ` +
          `la URL de la base y la llave service_role. Ver la cabecera de scripts/sombra-autorrevision.run.test.ts.`
      );
    }
    const url = process.env.SOMBRA_SUPABASE_URL as string;
    const llave = process.env.SOMBRA_SUPABASE_KEY as string;

    const desde = process.env.SOMBRA_DESDE || undefined;
    if (desde !== undefined && Number.isNaN(Date.parse(desde))) {
      throw new Error(`SOMBRA_DESDE no es una fecha ISO válida: «${desde}».`);
    }

    const opciones = { auth: { persistSession: false, autoRefreshToken: false } };
    // El que LEE, espiado: ninguna escritura ni RPC (`rpcPermitidas: []`).
    const espia = crearEspiaDeSoloLectura(createClient<Database>(url, llave, opciones), { rpcPermitidas: [] });
    // El que ESCRIBE la única fila: otro cliente, usado solo para esta tabla.
    const escritor = createClient<Database>(url, llave, opciones);

    const resultado = await correrAutorrevision({
      lector: espia.cliente as never,
      escritor: {
        insertarCorrida: async (fila: FilaDeCorrida) => {
          const { error } = await escritor
            .from("seba_entrenamiento_corridas")
            .insert({ tipo: fila.tipo, resumen: fila.resumen as unknown as Json, costo_usd: fila.costo_usd });
          if (error) throw new Error(`No se pudo guardar el resumen de la corrida: ${error.message}`);
        },
      },
      ahora: new Date(),
      desde,
      escribirArchivo: async (ruta, contenido) => {
        const destino = path.resolve(process.cwd(), ruta);
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        fs.writeFileSync(destino, contenido, "utf8");
      },
    });

    expect(espia.intentosDeEscritura(), `El lector intentó escribir: ${espia.detalleDeIntentos().join(", ")}`).toBe(0);

    const linea = JSON.stringify({
      estado: resultado.estado.estado,
      faltan: resultado.estado.faltan,
      borradores: resultado.resumen.borradores,
      falla: resultado.resumen.falla,
      dudoso: resultado.resumen.dudoso,
      archivo: resultado.archivo,
    });
    fs.mkdirSync(path.dirname(ARCHIVO_DEL_RESULTADO), { recursive: true });
    fs.writeFileSync(ARCHIVO_DEL_RESULTADO, `${linea}\n`, "utf8");
    imprimir(linea);
  });
});
