"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { iniciarGuardiaDeInactividad } from "@/lib/acceso/inactividad";
import { esRutaOSubruta } from "@/lib/acceso/navegacion";
import { createClient } from "@/lib/supabase/client";

export function GuardiaDeInactividad(): null {
  const ruta = usePathname();
  const vigilar = ruta !== null && !esRutaOSubruta(ruta, "/login");

  useEffect(() => {
    if (!vigilar) return;
    const supabase = createClient();
    return iniciarGuardiaDeInactividad({
      auth: supabase.auth,
      consultar: (actividad, senal) => supabase.rpc("acceso_inactividad", { p_actividad: actividad }).abortSignal(senal),
      reemplazar: (url) => window.location.replace(url),
    });
  }, [vigilar]);

  return null;
}
