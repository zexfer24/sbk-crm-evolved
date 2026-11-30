// ---------------------------------------------------------------------------
// PUNTO DE ENTRADA REAL del generador de casos desde el CRM (T6 de «Seba v2 entrena 48 h
// en la sombra», 29/11/2026). FUERA de la suite normal (`vitest.config.ts` lo excluye); el
// Claude del VPS lo corre antes de cada reproducción del arnés de turnos:
//
//   npm run sombra:casos
//
// La lógica vive en `sombra-casos-desde-crm.ts` (con sus pruebas en la suite normal); este
// archivo solo lee el entorno, arma el cliente, corre y reporta.
//
// Entorno (si falta cualquiera de las dos, FALLA con un mensaje claro: nunca se salta, un
// entrenamiento sin casos reales no puede parecer «verde»):
//   SOMBRA_SUPABASE_URL      URL de la API de la base (Kong)
//   SOMBRA_SUPABASE_KEY      llave con la que se LEE (service_role en el VPS: las tablas son de
//                            solo agentes); aun así el cliente es el espía de solo lectura
//   SOMBRA_DIAS              opcional (30): cuántos días atrás se buscan ventas
//   SOMBRA_MAX_CASOS         opcional (150): tope de casos `venta`
//   SOMBRA_MAX_SIN_ATENDER   opcional (50): tope de casos `sin_atender`
//
// Solo lectura sobre la base: el cliente es el espía del arnés (lanza ante cualquier
// escritura y se exige 0 intentos al final). La salida es el archivo
// `privado/seba-v2/crm-<AAAA-MM-DD-HHmm>.jsonl` (con texto de clientes: se queda en el VPS,
// ignorado por git; la hora es la de Caracas) y UNA línea JSON con
// `{ archivo, venta, sinAtender, ventasSinCorte, ventasSinChat }` como ÚLTIMA línea de stdout: vitest
// imprime su propio pie después de los tests, así que la config
// (`vitest.sombra-casos.config.ts`) agrega un reporter que repite esa línea AL FINAL.
// ---------------------------------------------------------------------------
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/supabase/database.types";
import { crearEspiaDeSoloLectura } from "./arnes-turnos-v2.espia";
import { generarCasos, leerEntornoDeCasos } from "./sombra-casos-desde-crm";

/** La misma ruta que repite el reporter de `vitest.sombra-casos.config.ts`. */
const ARCHIVO_DEL_RESULTADO = path.resolve(process.cwd(), "privado", "seba-v2", ".sombra-casos-ultimo.json");

/** Directo al descriptor 1: vitest descarta la consola de un archivo en un entorno sin terminal. */
function imprimir(texto: string): void {
  fs.writeSync(1, `${texto}\n`);
}

describe("casos del arnés desde el CRM", () => {
  it("lee las ventas y los chats sin atender y escribe el .jsonl de casos", async () => {
    // Una corrida anterior no puede dejar su línea pegada a esta (el reporter la repite al final).
    fs.rmSync(ARCHIVO_DEL_RESULTADO, { force: true });

    const entorno = leerEntornoDeCasos(process.env);
    // Ninguna escritura y una sola RPC, de solo lectura: las ventas son los borradores SAINT `creado`
    // (`ventas_saint_para_reproduccion`, migración 20261130010000; `orders` está vacía en producción).
    const espia = crearEspiaDeSoloLectura(
      createClient<Database>(entorno.url, entorno.llave, { auth: { persistSession: false, autoRefreshToken: false } }),
      { rpcPermitidas: ["ventas_saint_para_reproduccion"] }
    );

    const resultado = await generarCasos({
      lector: espia.cliente as never,
      ahora: new Date(),
      dias: entorno.dias,
      maxCasos: entorno.maxCasos,
      maxSinAtender: entorno.maxSinAtender,
      escribirArchivo: async (ruta, contenido) => {
        const destino = path.resolve(process.cwd(), ruta);
        fs.mkdirSync(path.dirname(destino), { recursive: true });
        fs.writeFileSync(destino, contenido, "utf8");
      },
    });

    expect(espia.intentosDeEscritura(), `El lector intentó escribir: ${espia.detalleDeIntentos().join(", ")}`).toBe(0);

    const linea = JSON.stringify({
      archivo: resultado.archivo,
      venta: resultado.venta,
      sinAtender: resultado.sinAtender,
      ventasSinCorte: resultado.ventasSinCorte,
      ventasSinChat: resultado.ventasSinChat,
    });
    fs.mkdirSync(path.dirname(ARCHIVO_DEL_RESULTADO), { recursive: true });
    fs.writeFileSync(ARCHIVO_DEL_RESULTADO, `${linea}\n`, "utf8");
    imprimir(linea);
  });
});
