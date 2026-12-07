import { LoginForm } from "@/components/auth/login-form";

/**
 * La pantalla de acceso. Ya NO redirige a quien trae sesión (T3, plan "El CRM
 * solo abre en las computadoras del negocio", 2/12/2026): antes, con sesión,
 * hacía `redirect("/")`; ahora quien decide a dónde va alguien que entra a
 * `/login` con sesión es el proxy (`lib/supabase/middleware.ts`), que mira el
 * estado de acceso de la base — al CRM, a `/equipo` o a `/seguridad` según
 * corresponda. Si el proxy dejó pasar a alguien con sesión hasta acá es porque
 * no pudo leer ese estado (D10: un corte no saca a nadie ni lo encierra), y en
 * ese caso lo correcto es MOSTRAR el login: `redirect("/")` desde acá armaba el
 * bucle `/` → `/login` → `/` (la raíz manda a `/login` cuando no puede leer al
 * agente).
 */
export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { motivo } = await searchParams;
  return <LoginForm porInactividad={motivo === "inactividad"} />;
}
