import { z } from "zod";

// ---------------------------------------------------------------------------
// Edición del nombre visible y la contraseña de una cuenta (T6, "Ronda del
// cliente", 30/9/2026; movida a `/seguridad` por T7, "El CRM solo abre en las
// computadoras del negocio", 2/12/2026).
//
// Hasta el 30/9 esto solo se podía hacer desde Supabase Studio, y los
// administradores del negocio no tienen acceso ahí; desde el 30/9 vivió en la
// pestaña «Equipo» de Control IA, solo para admin. Desde el 2/12 esa pestaña y
// la ruta vieja `PATCH` de agentes ya no existen (D14): la cuenta `seguridad` es la única que
// cambia credenciales, y lo hace en «Cuentas» de `/seguridad`. Este módulo es
// puro y lo comparten los dos lados: la ruta `PATCH /api/acceso/cuentas/[id]`
// valida el cuerpo con `agentAccountPatchSchema` y el modal de `/seguridad`
// (`cuentas-panel.tsx`) valida campo por campo con `validateAgentAccountDraft`,
// con los MISMOS mensajes — un tope distinto en cada lado haría que el modal
// deje pasar algo que la ruta después rechaza.
//
// La contraseña se valida sin recortar (un espacio es un carácter legítimo)
// y ningún mensaje la repite: los mensajes son textos fijos, nunca el valor.
// ---------------------------------------------------------------------------

const DISPLAY_NAME_MAX = 60;
const PASSWORD_MIN = 8;
// 72 es el límite de bcrypt, el hash de GoTrue: lo que pase de ahí se ignora
// en silencio al comparar, así que se rechaza antes de guardarlo.
const PASSWORD_MAX = 72;

/**
 * La clave de una cuenta `seguridad` que se la cambia a sí misma exige más
 * largo (12) que la de cualquier otra (8): es la única que abre desde cualquier
 * sitio (D3). Es el mismo mínimo que el script del servidor al crearla
 * (`LARGO_MINIMO_PASSWORD`, T5); acá se repite a propósito, sin importar el
 * script, que no es código de la app (T7, 2/12/2026).
 */
export const PASSWORD_MIN_SEGURIDAD = 12;
export const MSG_PASSWORD_SHORT_SEGURIDAD = `La contraseña de la cuenta de seguridad debe tener al menos ${PASSWORD_MIN_SEGURIDAD} caracteres.`;

const MSG_NAME_EMPTY = "El nombre visible no puede quedar vacío.";
const MSG_NAME_LONG = `El nombre visible admite hasta ${DISPLAY_NAME_MAX} caracteres.`;
const MSG_PASSWORD_SHORT = `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
const MSG_PASSWORD_LONG = `La contraseña admite hasta ${PASSWORD_MAX} caracteres.`;
const MSG_NOTHING = "Nada que cambiar.";
const MSG_MISMATCH = "Las contraseñas no coinciden.";

const displayNameSchema = z
  .string({ error: "El nombre visible debe ser texto." })
  .trim()
  .min(1, MSG_NAME_EMPTY)
  .max(DISPLAY_NAME_MAX, MSG_NAME_LONG);

const passwordSchema = z
  .string({ error: "La contraseña debe ser texto." })
  .min(PASSWORD_MIN, MSG_PASSWORD_SHORT)
  .max(PASSWORD_MAX, MSG_PASSWORD_LONG);

/**
 * Cuerpo de `PATCH /api/acceso/cuentas/[id]`. Estricto a propósito: un `role` o
 * un `email` en el cuerpo se rechaza en vez de ignorarse, para que nadie crea
 * que cambió algo que esta ruta no toca (correo y rol siguen fuera del CRM).
 */
export const agentAccountPatchSchema = z
  .strictObject(
    {
      displayName: displayNameSchema.optional(),
      password: passwordSchema.optional(),
    },
    {
      error: (issue) =>
        issue.code === "unrecognized_keys"
          ? "Solo se puede cambiar el nombre visible y la contraseña."
          : "El cuerpo de la petición no es válido.",
    }
  )
  .refine((body) => body.displayName !== undefined || body.password !== undefined, { error: MSG_NOTHING });

export type AgentAccountPatch = z.infer<typeof agentAccountPatchSchema>;

/** El primer mensaje de un error de zod, que es el que se le muestra al usuario. */
export function firstIssueMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? "El cuerpo de la petición no es válido.";
}

/**
 * Respuesta de la ruta. `ok: false` con alguno de los dos en `true` es una
 * edición a medias (HTTP 207): el modal dice qué quedó y qué no, nunca un
 * «guardado» en silencio.
 */
export interface AgentAccountPatchResponse {
  ok: boolean;
  nameUpdated?: boolean;
  passwordUpdated?: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// Validación del modal
// ---------------------------------------------------------------------------

export interface AgentAccountDraft {
  /** Mínimo de la clave nueva: 8 por defecto, 12 para la clave PROPIA de seguridad. */
  passwordMinLength?: number;
  /** El nombre que tenía el asesor al abrir el modal: sin cambio, no se manda. */
  originalDisplayName: string;
  displayName: string;
  /** Vacía = no se cambia la contraseña. */
  password: string;
  confirmPassword: string;
}

export type AgentAccountField = "displayName" | "password" | "confirmPassword";

export interface AgentAccountDraftResult {
  errors: Partial<Record<AgentAccountField, string>>;
  /** Solo lo que cambió: es exactamente el cuerpo que se manda a la ruta. */
  patch: { displayName?: string; password?: string };
  /** Sin cambios, el botón Guardar queda deshabilitado. */
  hasChanges: boolean;
  isValid: boolean;
}

export function validateAgentAccountDraft(draft: AgentAccountDraft): AgentAccountDraftResult {
  const errors: AgentAccountDraftResult["errors"] = {};
  const patch: AgentAccountDraftResult["patch"] = {};

  const trimmedName = draft.displayName.trim();
  if (trimmedName !== draft.originalDisplayName.trim()) {
    const parsed = displayNameSchema.safeParse(draft.displayName);
    if (parsed.success) patch.displayName = parsed.data;
    else errors.displayName = firstIssueMessage(parsed.error);
  }

  if (draft.password !== "") {
    const parsed = passwordSchema.safeParse(draft.password);
    if (!parsed.success) errors.password = firstIssueMessage(parsed.error);
    else if (draft.passwordMinLength !== undefined && parsed.data.length < draft.passwordMinLength) {
      errors.password = MSG_PASSWORD_SHORT_SEGURIDAD;
    } else patch.password = parsed.data;
  }

  if (draft.password !== draft.confirmPassword) {
    errors.confirmPassword = MSG_MISMATCH;
  }

  const hasChanges = trimmedName !== draft.originalDisplayName.trim() || draft.password !== "";
  // Sin cambios no se valida como error: el botón ya queda deshabilitado.
  // Una confirmación escrita sin contraseña sí es un error (el asesor creyó
  // estar cambiándola), aunque no haya nada que mandar.
  return { errors, patch, hasChanges, isValid: Object.keys(errors).length === 0 && hasChanges };
}
