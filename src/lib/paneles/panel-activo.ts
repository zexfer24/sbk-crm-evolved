/**
 * Qué panel es el de una ruta (15/11/2026, plan "Paneles"). `error.tsx` de
 * `/panel` es UNA pantalla compartida por las tres rutas y, al ser un boundary
 * de cliente, no recibe cuál falló: lo deduce del `pathname` para marcar su
 * propia entrada en el rail y en la barra superior (antes marcaba siempre la
 * «Paneles» única). Una ruta desconocida cae en el Dashboard, que es la raíz de
 * `/panel`.
 */
export type PanelActivo = "dashboard" | "analiticas" | "asesores" | "ventas-saint";

export function panelActivoDeRuta(pathname: string | null | undefined): PanelActivo {
  const ruta = (pathname ?? "").split("?")[0].replace(/\/+$/, "");
  if (ruta === "/panel/analiticas" || ruta.startsWith("/panel/analiticas/")) return "analiticas";
  if (ruta === "/panel/asesores" || ruta.startsWith("/panel/asesores/")) return "asesores";
  // «Ventas SAINT» (2/12/2026, plan «Ventas SAINT», V-T5) vive FUERA de `/panel`
  // pero comparte el marco de los paneles (`PanelMarco`), así que su ruta también
  // marca su propia entrada. Un asesor la abre; por eso NO cuelga de `/panel`.
  if (ruta === "/ventas-saint" || ruta.startsWith("/ventas-saint/")) return "ventas-saint";
  return "dashboard";
}
