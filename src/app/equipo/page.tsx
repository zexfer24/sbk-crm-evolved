import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { PantallaDeEquipo } from "@/components/acceso/pantalla-de-equipo";
import { claimsDelToken } from "@/lib/supabase/claims-del-token";
import { volverSeguro } from "@/lib/acceso/volver";
import { BUSINESS_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: `Computadora no autorizada · ${BUSINESS_NAME}`,
  robots: { index: false, follow: false },
};

/**
 * La pantalla de quien no puede entrar desde esta computadora (T3, plan "El CRM
 * solo abre en las computadoras del negocio", 2/12/2026). Página de servidor
 * mínima: valida `volver` (una ruta interna o la raíz, nunca otro sitio) y le
 * pasa a la pantalla el correo de la sesión, leído de las claims del
 * `access_token` —no de `session.user`, que es JSON de la cookie y se puede
 * editar—. El correo es solo para mostrarlo: no decide nada. Quien guarda los
 * datos es la base, y esta página se muestra aunque el equipo no esté aprobado
 * (el proxy la deja pasar a propósito).
 */
export default async function EquipoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { volver } = await searchParams;
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const email = claimsDelToken(session?.access_token)?.email;

  return (
    <PantallaDeEquipo
      volver={volverSeguro(Array.isArray(volver) ? volver[0] : volver)}
      cuenta={typeof email === "string" && email !== "" ? email : null}
    />
  );
}
