"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { esRutaSinGuardia, iniciarGuardia } from "@/lib/acceso/guardia";
import { vincularEsteEquipo } from "@/lib/acceso/llave";

/**
 * La guardia de equipo, montada UNA vez en `app/layout.tsx` (T3, plan "El CRM
 * solo abre en las computadoras del negocio", 2/12/2026). Devuelve `null`: no es
 * un hijo más de ningún contenedor (un fragmento con un segundo hijo le robó una
 * columna al grid de `.crm` el 9/9/2026). Toda la lógica vive en
 * `lib/acceso/guardia.ts`; esto solo la arranca y la detiene.
 *
 * El efecto depende de si la ruta es una de las que no vigila, no de la ruta
 * misma: navegar entre páginas del CRM no la reinicia (y pasar de `/login` al CRM
 * sí la arranca, porque `/login` → `router.push("/")` no recarga el layout).
 */
export function GuardiaDeEquipo(): null {
  const pathname = usePathname();
  const sinGuardia = esRutaSinGuardia(pathname);

  useEffect(() => {
    if (sinGuardia) return;
    return iniciarGuardia({
      supabase: createClient(),
      vincular: vincularEsteEquipo,
      reemplazar: (url) => window.location.replace(url),
      rutaActual: () => `${window.location.pathname}${window.location.search}`,
    });
  }, [sinGuardia]);

  return null;
}
