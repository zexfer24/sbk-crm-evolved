import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { leerEstadoDeSesion } from "@/lib/acceso/estado-de-sesion";
import { urlDeLoginPorInactividad } from "@/lib/acceso/volver";
import { SeguridadVista } from "@/components/seguridad/seguridad-vista";

export const metadata: Metadata = { title: "Accesos del CRM" };

/**
 * `/seguridad` (T4, plan "El CRM solo abre en las computadoras del negocio",
 * 2/12/2026): puerta de servidor. Comprueba sesión y rol con
 * `estado_de_acceso()` —el rol sale de la base, nunca de la cookie sin
 * verificar (D13)— y le dice al panel en qué nivel de verificación está la
 * sesión. NUNCA lee `acceso_panel()` aquí: esa llamada la hace el navegador y
 * solo con `aal2`; el candado definitivo está en cada RPC (`es_seguridad()`).
 *
 * Esta cuenta no puede leer nada más del CRM, así que no se usa
 * `fetchCurrentAgent` (devuelve `null` para ella) ni `AppRail`.
 */
export default async function SeguridadPage() {
  const supabase = await createClient();
  const lectura = await leerEstadoDeSesion(supabase);

  if (!lectura.ok) {
    if (lectura.status === 401) redirect("/login");
    // Un fallo de la base no se disfraza de "sin permiso": lo atrapa `error.tsx`.
    throw new Error(lectura.error);
  }
  if (lectura.estado.rol !== "seguridad") redirect("/");
  // T8 (2/12/2026): la contraseña cambió después de emitirse este token. El proxy
  // ya lo manda a /login (y /login se muestra sin devolverlo aquí); esto es la
  // red de seguridad de la página, sin riesgo de bucle.
  if (lectura.estado.motivo === "sesion_cerrada") redirect("/login");
  if (lectura.estado.motivo === "sesion_inactiva") redirect(urlDeLoginPorInactividad);

  // Ante la duda sobre el nivel se pide el código: falla cerrado.
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const nivel = !error && data?.currentLevel === "aal2" ? "aal2" : "aal1";

  return <SeguridadVista nivelInicial={nivel} agenteActualId={lectura.estado.agent_id} />;
}
