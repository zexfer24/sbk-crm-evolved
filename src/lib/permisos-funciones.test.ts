import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// ============================================================================
// Guardián estático de permisos sobre funciones `security definer`
//
// Por qué existe además del script de aserciones contra la base real
// (supabase/tests/permisos_funciones.sql): esa suite corre con Postgres vivo
// y solo se ejecuta en el job `migraciones` de CI — en Windows local Docker
// suele estar apagado y nadie la ve pasar antes del commit. Este archivo no
// necesita base: lee los `.sql` de supabase/migrations como texto y atrapa
// el mismo agujero de origen (auditoría del 30/8/2026: `agent_metrics` le
// devolvía métricas de ventas a la anon key, sin sesión) en el momento en
// que sale más barato: al escribir la migración, no seis meses después en
// una auditoría.
//
// EL PRIVILEGIO LLEGA POR DOS VÍAS INDEPENDIENTES, Y HAY QUE CORTAR LAS DOS
// (la razón de que este archivo exija DOS revokes, no uno):
//   1. Postgres — no Supabase — concede EXECUTE de fábrica al pseudo-rol
//      PUBLIC en toda función nueva (`pg_proc.proacl` trae una entrada
//      `=X/postgres`, sin nombre de rol antes del `=`). Mientras esa entrada
//      siga ahí, `has_function_privilege('anon', ...)` da `true` aunque no
//      exista ningún grant a `anon`, porque `anon` hereda de PUBLIC. Se
//      corta con `revoke execute ... from public`.
//   2. Supabase deja un `alter default privileges ... grant execute on
//      functions to anon, authenticated, service_role` en `public`, que
//      agrega grants EXPLÍCITOS a esos roles (visibles en pg_default_acl).
//      Se corta con `revoke execute ... from anon, authenticated`.
//
// El dato que obliga a exigir las dos y no una: la migración del
// 30/8/2026 (20260830010000_security_definer_revoke_roles.sql), en su
// primera versión, solo traía el revoke de la vía 2 (`from anon,
// authenticated`) para las 17 funciones. Se aplicó contra una base real y,
// al medir después con `has_function_privilege` contra `pg_proc.proacl`,
// 14 de las 17 funciones seguían siendo ejecutables por `anon` — solo las
// tres del lock (`ai_turn_lock_acquire/renew/release`) habían quedado
// cerradas, y de pura casualidad: su migración original
// (20260829020000_conversations_turn_lock_lease.sql:113-115) ya traía el
// `revoke ... from public` (vía 1) que a la nueva migración le faltaba. Un
// test que solo pidiera "algún revoke que mencione anon" habría aprobado
// esa migración rota sin chistar: por eso la regla de acá exige que, para
// cada función, existan AMBOS revokes en algún lugar del historial de
// migraciones — no necesariamente en el mismo archivo ni en la misma
// sentencia, porque las tres del lock reciben uno en 20260829020000 y el
// otro en 20260830010000, y ese patrón (revoke repartido entre migraciones)
// es legítimo y va a repetirse.
//
// La trampa que hay que dejar escrita acá también: `is_agent()` e
// `is_supervisor_or_admin()` están en la lista blanca A PROPÓSITO, no por
// descuido. 49 políticas de RLS vivas las invocan y 48 no llevan cláusula
// `TO`, o sea que corren `TO public` — para todos los roles, `anon`
// incluido. Una política se evalúa con los privilegios del rol que consulta:
// revocarle EXECUTE a `anon` sobre `is_agent()` convierte una consulta
// anónima a `contacts` (hoy 0 filas, sin reventar) en un `42501 permission
// denied for function is_agent`; revocárselo a `authenticated` apaga el CRM
// para todo el equipo. Ninguna de las dos filtra nada por sí sola — son un
// booleano sobre quién pregunta, el filtro lo pone la política que las usa.
// Que nadie las saque de la lista blanca "por consistencia" con las demás.
// ============================================================================

const LISTA_BLANCA = new Set(["is_agent", "is_supervisor_or_admin"]);

// Las 69 funciones `security definer` conocidas incluyen las dos RPC de
// cierre por inactividad de 20261207020000. Las 67 anteriores (43 + las 17 de 20261202010000,
// 2/12/2026, «El CRM solo abre en las computadoras del negocio»: acceso_ok,
// acceso_rol, acceso_bloqueada_no_reparto (trigger sobre agents: nadie lo ejecuta),
// es_seguridad, estado_de_acceso, acceso_estado_de, vincular_equipo,
// acceso_panel, acceso_aprobar_equipo, acceso_renombrar_equipo,
// acceso_revocar_equipo, acceso_exigir, acceso_bloquear_cuenta,
// acceso_autorizar_cuenta, acceso_guardia_clave y, por T8, acceso_token_cerrado y
// acceso_registrar_clave_cambiada; todas con los dos revokes y su
// grant explícito. `acceso_ok` y `acceso_rol` SÍ quedan ejecutable por anon, como is_agent():
// la llaman desde políticas TO public. A diferencia de ellas NO entra a
// LISTA_BLANCA de este guardián —que mira los revokes escritos— porque sí los
// escribe y luego le concede el grant; la lista blanca del SQL
// `supabase/tests/permisos_funciones.sql` sí la nombra; + las siete `facturado_*` de
// «Ventas SAINT», 20261203010000, 3/12/2026: leen las vistas del replicador con
// el rol comprobado UNA vez en `facturado_alcance()`, los dos revokes y grant a
// authenticated/service_role; sus ocho auxiliares son `security invoker` y no
// cuentan). Las 43 anteriores: 42 + ventas_saint_para_reproduccion,
// 20261130010000, 30/11/2026: lee `liminal.saint_borradores` `creado` para el
// generador de casos de reproducción; solo service_role, los dos revokes). Las
// 42 anteriores: 41 + sombra_entrenamiento,
// 20261129010000, 29/11/2026: el tablero «Entrenamiento» de Control IA agrega
// los borradores de sombra por su revisión automática, con
// is_supervisor_or_admin() UNA vez y los dos revokes). Las 41 anteriores: 40 + sombra_resumen,
// 20261117020000, 17/11/2026: el consumo de la sombra y los conteos de
// preparación para desplegar de la pestaña «Sombra», con
// is_supervisor_or_admin() UNA vez y los dos revokes; ver su entrada más
// abajo). Las 40 anteriores: 38 + shadow_spend_today y shadow_can_run,
// 20261117010000, 17/11/2026: el gasto de la sombra de Seba v2 y su
// interruptor, con los dos revokes. Las 38 anteriores: 33 + las cinco RPC de lectura
// de los paneles, 20261113040000, 13/11/2026: panel_ventas, panel_conversaciones,
// panel_asesores, panel_cola y panel_ventas_activas, ver su entrada más abajo).
// Las 33 anteriores: 32 + ventas_saint_foto,
// 20261113010000, 13/11/2026: ver su entrada más abajo). Las 32 anteriores: 31 + precio_divisa_usd,
// 20261030010000, 30/10/2026: campo calculado de PostgREST sobre `products`
// que lee la réplica de SAINT (`saprod`) para que el CRM no necesite ningún
// permiso directo sobre ella; acceso chequeado UNA vez con
// `can_read_inventory()` [la caja SÍ ve el precio divisa], los dos revokes y
// grant a authenticated/service_role, nunca a LISTA_BLANCA. Lo que lee era
// `precio1`, pero SAINT lo deja en 0: 20261031020000 (31/10/2026) la reemplaza
// leyendo `precioi3`, con los dos revokes de nuevo). Las 31
// anteriores: 30 + quick_replies_mas_usados,
// 20261021020000, 21/10/2026: el ranking «Más usados» de los mensajes rápidos
// lee `quick_reply_uses`, tabla con RLS sin política de select, con
// `is_agent()` chequeado UNA vez; los dos revokes y grant a
// authenticated/service_role, nunca a LISTA_BLANCA). Las 30 anteriores: 29 + can_read_inventory,
// 20261013010000, 13/10/2026: la barrera de SOLO LECTURA del Inventario para
// el rol `caja`, con los dos revokes y grant a authenticated/service_role;
// is_agent() ya no deja pasar a la caja y esta función sí). Las 29
// anteriores: 28 + tarifa_mrw_usd, sumada en 20261012010000 (12/10/2026).
// Las 28 de fecha 30/9/2026 (26 + resumen_busquedas/terminos_de_busquedas, sumadas en
// 20260930060000_resumen_busquedas.sql — T9 del plan "Seba no cotiza lo que
// no es", la pestaña «Búsquedas» de Control IA: agregan `agent_turns.
// catalog_queries` en SQL con `is_agent()` chequeado UNA vez, porque la
// política por fila de `agent_turns` es la misma trampa que tumbó la
// búsqueda de /inbox [20260921030000]; llevan los dos revokes y el grant a
// `authenticated`, nunca a LISTA_BLANCA. Las 26 anteriores, a 25/9/2026:
// 25 + log_product_weight_change, sumada en
// 20260925010000_inventario_desde_saint.sql — T1 del plan "El inventario
// llega de Saint y no se toca a mano". Ese mismo archivo también crea
// saint.sync_products(), TAMBIÉN security definer, pero en el esquema
// `saint` — este guardián solo mira `create function public.*` a
// propósito [ver el comentario de extraerCreaciones], así que
// sync_products() queda fuera de su alcance; sus dos revokes y su
// autoverificación viven dentro de la propia migración, y
// supabase/tests/saint_sync_products.sql [caso 10] los mide contra la base
// real con has_function_privilege. Las 25 anteriores: 22 +
// agent_turn_calls_by_phase/agent_turn_calls_purge [nuevas] +
// agent_token_usage [convertida de security invoker], sumadas en
// 20260921040000_telemetria_del_turno.sql — T3 del plan "Nada se pierde en
// un corte ni en un deploy". Las 22 anteriores: 21 +
// search_conversations_by_message, sumada en
// 20260921030000_busqueda_de_mensajes_sin_rls_por_fila.sql — T3 del plan "La
// escalada se hace una vez y la búsqueda responde". Las 21 anteriores: 20 +
// handle_agent_message_silences_ai, sumada en
// 20260917010000_seba_y_escalada_viva.sql — T0 del plan "Seba atiende el
// mostrador". Las 20 anteriores: 19 + handle_conversation_ownership_change,
// sumada en 20260916010000_devolucion_a_la_ia.sql — T1 de la corrida "La IA
// no vuelve a pedir lo que ya pidió"). Sirve para comprobar que el parser de
// abajo no se está quedando corto: si algún día detecta menos de estas, el
// guardián dejó de proteger algo y hay que enterarse antes de confiar en el
// resultado.
//
// handle_conversation_ownership_change es security definer porque corre
// como `authenticated` (mutations.ts, RLS normal de conversations) y tiene
// que dejar rastro en conversation_handoffs, que solo admite INSERT de
// service_role (20260830040000) — necesita saltarse esa RLS para escribir
// su fila, igual que handle_new_message/handle_message_status_change.
//
// handle_agent_message_silences_ai (18/9/2026) apaga conversations.ai_enabled
// desde un trigger AFTER INSERT ON messages (requisito 6 del cliente: la IA
// se calla en cuanto el asesor manda su primer mensaje real) — mismo
// criterio que las de trigger de arriba: nadie más que el propio disparador
// necesita invocarla.
//
// search_conversations_by_message (21/9/2026) pasó de `security invoker` a
// `security definer` para poder chequear `is_agent()` UNA sola vez al entrar
// en vez de una vez por fila vía la política `messages_all` — el filtro
// `LIKE ALL` sobre un arreglo constante recién puede empujarse al índice GIN
// trigram de `messages.search_text` sin la evaluación correlacionada por
// fila que RLS le imponía (ver la migración 20260921030000: 156 búsquedas de
// /inbox en 48 h dieron 500 por `statement timeout`, ~1-1,5 s como
// `authenticated` contra ~1-1,5 s, 20-140 ms con la función nueva).
//
// Tampoco entran a LISTA_BLANCA agent_turn_calls_by_phase/
// agent_turn_calls_purge/agent_token_usage (21/9/2026, migración
// 20260921040000, T3 del plan "Nada se pierde en un corte ni en un
// deploy"): agent_turn_calls_by_phase e is_agent() UNA vez son el mismo
// patrón que search_conversations_by_message (la tabla agent_turn_calls
// nace con RLS habilitada SIN ninguna política -- objeción 1 de la revisión
// del VPS del 21/9/2026: 3-7 filas por turno, 400-900 mil filas/año, más
// volumen que `messages`, y una policy `using (is_agent())` es EXACTAMENTE
// la que tumbó la búsqueda 48 h). agent_turn_calls_purge es un DELETE
// masivo, SOLO service_role. agent_token_usage se recreó (DROP + CREATE, el
// tipo de retorno cambia) pasando de security invoker a security definer
// por el mismo motivo que search_conversations_by_message: pagaba
// is_agent() por fila vía agent_turns_all.
//
// log_product_weight_change (25/9/2026, migración 20260925010000, T1 del
// plan "El inventario llega de Saint y no se toca a mano") tampoco entra a
// LISTA_BLANCA: dispara desde un trigger `after update of weight_kg on
// public.products` para escribir en `product_weight_audit` -- una tabla
// que nace sin ningún grant a la API (RLS habilitada sin política, revoke
// all explícito de anon/authenticated/service_role) -- así que necesita
// `security definer` para poder escribir ahí sin que el rol que disparó el
// UPDATE (típicamente `authenticated`, un asesor cambiando el peso) tenga
// ningún privilegio propio sobre esa tabla. Mismo criterio que el resto de
// los triggers de esta lista: nadie más que el propio disparador necesita
// invocarla, de ahí los dos revokes.
//
// Ninguna de las siete (agent_turn_calls_by_phase/agent_turn_calls_purge/
// agent_token_usage, handle_conversation_ownership_change/
// handle_agent_message_silences_ai/search_conversations_by_message, y
// log_product_weight_change) entra a LISTA_BLANCA: a diferencia de
// is_agent()/is_supervisor_or_admin() (que
// sostienen políticas RLS vivas y por eso no se les puede tocar el
// EXECUTE), estas funciones traen los dos revokes de siempre (`from
// public` y `from anon, authenticated`, en la misma migración que las
// crea/convierte).
const FUNCIONES_SECURITY_DEFINER_CONOCIDAS = [
  "is_agent",
  "agent_day_summary",
  "is_supervisor_or_admin",
  "handle_new_agent",
  "handle_new_message",
  "handle_conversation_assigned",
  "handle_conversation_ownership_change",
  "handle_agent_message_silences_ai",
  "handle_message_status_change",
  "enforce_sale_role_guard",
  "agent_spend_today",
  "agent_can_run",
  "rate_limit_allow",
  "enqueue_agent_turn",
  "claim_agent_turn",
  "finish_agent_turn",
  "agent_metrics",
  "ai_turn_lock_acquire",
  "ai_turn_lock_renew",
  "ai_turn_lock_release",
  "record_handoff",
  "search_conversations_by_message",
  "agent_token_usage",
  "agent_turn_calls_by_phase",
  "agent_turn_calls_purge",
  "log_product_weight_change",
  "resumen_busquedas",
  "terminos_de_busquedas",
  // 12/10/2026 (20261012010000_precio_estandar_mrw.sql): definer para leer
  // shipping_rates sin pagar su RLS por tramo en cada producto; acceso
  // chequeado una vez por llamada, con los dos revokes.
  "tarifa_mrw_usd",
  // 13/10/2026 (20261013010000_rol_caja.sql): "¿tiene fila en agents, con
  // cualquier rol?". Las políticas de SELECT del inventario la invocan como
  // `authenticated`, de ahí que lleve los dos revokes y luego el grant.
  "can_read_inventory",
  // 21/10/2026 (20261021020000_mensajes_rapidos_usos.sql): ranking «Más
  // usados» de los mensajes rápidos; definer para no pagar una política por
  // fila sobre `quick_reply_uses` (crece cientos de filas por día).
  "quick_replies_mas_usados",
  // 30/10/2026 (20261030010000_precio_divisa_saint.sql): precio divisa =
  // SAPROD.PrecioI3 de la réplica de SAINT (corregido el 31/10/2026: era
  // Precio1, que SAINT deja en 0), leído en vivo; definer para que
  // `authenticated` no necesite permiso sobre `saprod` (que esa misma
  // migración le cierra), con los dos revokes. 20261031020000 la reemplaza
  // leyendo `precioi3`, con los dos revokes de nuevo.
  "precio_divisa_usd",
  // 13/11/2026 (20261113010000_ventas_saint.sql, plan "Paneles", M1): la
  // función del trigger AFTER INSERT sobre liminal.saint_borradores que deja la
  // foto de cada envío en `ventas_saint`. Definer porque escribe en una tabla
  // sin ningún grant a la API (RLS sin políticas, revoke all a todos) y lee
  // shipping_rates/agents saltándose su RLS (la caja no recibe tarifa_mrw_usd y
  // la foto igual tiene que llevar el estándar completo). Los dos revokes y
  // ningún grant: nadie la invoca por RPC. `precio_venta_usd` y su base son
  // security invoker y no cuentan acá.
  "ventas_saint_foto",
  // 13/11/2026 (20261113040000_paneles_lectura.sql, plan "Paneles", M4): las
  // cinco RPC de lectura de Dashboard de ventas, Analíticas y Asesores. Definer
  // para comprobar `is_supervisor_or_admin()` UNA vez en vez de pagar una
  // política por fila sobre `messages` (la trampa de
  // search_conversations_by_message, 21/9/2026) y leer `ventas_saint`, que no
  // tiene ningún grant a la API. Los dos revokes y grant a
  // authenticated/service_role; ninguna entra a LISTA_BLANCA. Quien no es
  // supervisor/admin recibe 42501.
  "panel_ventas",
  "panel_conversaciones",
  "panel_asesores",
  "panel_cola",
  "panel_ventas_activas",
  // 17/11/2026 (20261117010000_seba_v2_sombra.sql, S1, entrega 3 del rework de
  // Seba): el gasto de la sombra/copiloto de Seba v2, calculado desde
  // `agent_shadow_drafts` (separado del gasto en vivo), y el interruptor que dice
  // si la sombra puede correr. Definer porque el panel (authenticated) lee el
  // gasto sin tener acceso a la tabla de borradores de sombra; los dos revokes.
  // `shadow_spend_today` se abre a authenticated/service_role; `shadow_can_run`
  // solo a service_role.
  "shadow_spend_today",
  "shadow_can_run",
  // 17/11/2026 (20261117020000_sombra_consumo_y_preparacion.sql, P1): la pestaña
  // «Sombra» de Control IA pide consumo por día y conteos de preparación. Definer
  // porque `agent_shadow_drafts` y `shadow_reviews` pagarían
  // `is_supervisor_or_admin()` POR FILA (la trampa de 20260921030000); el rol se
  // comprueba UNA vez y quien no es supervisor/admin recibe 42501. Los dos
  // revokes y grant a authenticated/service_role; nunca a LISTA_BLANCA.
  "sombra_resumen",
  // 29/11/2026 (20261129010000_seba_v2_entrenamiento.sql, T4 de «Seba v2 entrena
  // 48 h en la sombra»): el tablero «Entrenamiento» de Control IA. Definer por la
  // misma razón que `sombra_resumen` (la política por fila de
  // `agent_shadow_drafts`/`shadow_reviews` pagaría `is_supervisor_or_admin()`
  // POR FILA): el rol se comprueba UNA vez y quien no es supervisor/admin recibe
  // 42501. Los dos revokes y grant a authenticated/service_role; nunca a
  // LISTA_BLANCA.
  "sombra_entrenamiento",
  // 30/11/2026 (20261130010000_ventas_saint_para_reproduccion.sql, T6b de «Seba
  // v2 entrena 48 h en la sombra»): las ventas reales (borradores SAINT en
  // estado creado) para el generador de casos de reproducción. Definer porque
  // PostgREST no expone el esquema `liminal` y service_role no tiene permiso
  // sobre él. Los dos revokes y grant SOLO a service_role (jamás a
  // authenticated: expondría ventas y chats de clientes); nunca a LISTA_BLANCA.
  "ventas_saint_para_reproduccion",
  // 2/12/2026 (20261202010000_acceso_por_equipo.sql, T1 de «El CRM solo abre en
  // las computadoras del negocio»): el acceso por equipo. Cada una con los dos
  // revokes y grant explícito; `acceso_ok` a anon/authenticated/service_role (la
  // evalúan las políticas), `vincular_equipo`/`acceso_estado_de` solo a
  // service_role, las RPC del panel a authenticated/service_role con la comprobación
  // de `es_seguridad()` adentro, y `acceso_guardia_clave` (trigger sobre
  // auth.users) a nadie.
  "acceso_ok",
  "acceso_rol",
  "acceso_bloqueada_no_reparto",
  "es_seguridad",
  "estado_de_acceso",
  "acceso_estado_de",
  "vincular_equipo",
  "acceso_panel",
  "acceso_aprobar_equipo",
  "acceso_renombrar_equipo",
  "acceso_revocar_equipo",
  "acceso_exigir",
  "acceso_inactividad",
  "acceso_cambiar_inactividad",
  "acceso_bloquear_cuenta",
  "acceso_autorizar_cuenta",
  "acceso_guardia_clave",
  // T8 (2/12/2026, misma migración editada in situ): un token emitido antes de
  // un cambio de contraseña deja de valer. `acceso_token_cerrado` la llaman
  // `acceso_ok`/`es_seguridad`/`estado_de_acceso` y la política de `agents`
  // (authenticated y service_role); `acceso_registrar_clave_cambiada` es trigger
  // sobre auth.users y no la ejecuta nadie.
  "acceso_token_cerrado",
  "acceso_registrar_clave_cambiada",
  // 3/12/2026 (20261203010000_ventas_saint_facturado.sql, V-T3 de «Ventas
  // SAINT»): lo FACTURADO en SAINT, no lo enviado. Definer porque las vistas de
  // LiminalReplicant no se abren a `authenticated` (el rol se comprueba UNA vez
  // y quien no puede recibe 42501; sin las vistas, SV001). Los dos revokes y
  // grant a authenticated/service_role; nunca a LISTA_BLANCA.
  "facturado_totales",
  "facturado_online",
  "facturado_tienda",
  "facturado_productos",
  "facturado_pedidos",
  "facturado_pedido_productos",
  "facturado_alertas",
].sort();

const DIR_MIGRACIONES = path.resolve(__dirname, "../../supabase/migrations");

interface CreacionFuncion {
  nombre: string;
  archivo: string;
  esSecurityDefiner: boolean;
}

/**
 * Recorre un archivo de migración y devuelve cada `create function` /
 * `create or replace function public.<nombre>` que encuentre, junto con si
 * esa creación puntual llevaba `security definer`.
 *
 * Una función puede crearse en un archivo y reemplazarse (`create or
 * replace`) en otro más adelante — por eso esto devuelve TODAS las
 * creaciones, no solo la primera, y quien llama se queda con la última en
 * orden cronológico para saber el estado final.
 *
 * El truco del parseo: entre `create function` y el cuerpo hay firma,
 * `returns`, `language`, volatilidad y `security definer` — todo eso puede
 * partirse en varias líneas y `security definer` puede aparecer bastante más
 * abajo del `create` (agent_metrics lo tiene 17 líneas después, por el
 * `returns table (...)` de varias columnas). Pero nada de eso contiene `$$`:
 * el cuerpo dollar-quoted (siempre con `$$` en este repo, se verificó que no
 * se usa otra etiqueta) es lo primero que aparece con `$$` tras el `create`.
 * Así que cortar el texto entre el `create function` y el primer `$$`
 * siguiente da exactamente la cabecera de la función, sin arrastrar nada del
 * cuerpo (que sí podría contener la palabra "definer" en un comentario y dar
 * un falso positivo).
 */
function extraerCreaciones(contenido: string, archivo: string): CreacionFuncion[] {
  const creaciones: CreacionFuncion[] = [];
  const regexCreate = /create\s+(?:or\s+replace\s+)?function\s+public\.([a-z_][a-z0-9_]*)\s*\(/gi;

  let coincidencia: RegExpExecArray | null;
  while ((coincidencia = regexCreate.exec(contenido)) !== null) {
    const nombre = coincidencia[1].toLowerCase();
    const inicioCabecera = coincidencia.index;
    const indiceDolar = contenido.indexOf("$$", coincidencia.index);
    const finCabecera = indiceDolar === -1 ? contenido.length : indiceDolar;
    const cabecera = contenido.slice(inicioCabecera, finCabecera);

    creaciones.push({
      nombre,
      archivo,
      esSecurityDefiner: /security\s+definer/i.test(cabecera),
    });
  }

  return creaciones;
}

/**
 * Devuelve, para cada `revoke execute on function public.<nombre>(...)`
 * encontrado en el contenido (acumulado de todas las migraciones, no de un
 * solo archivo), la lista de roles que sigue al `from` — la parte que
 * importa es SOLO lo que va después del `from` y antes del `;`: el propio
 * nombre calificado de la función ya trae un `public.` como prefijo de
 * esquema (`public.claim_agent_turn(...)`) que no tiene nada que ver con el
 * rol PUBLIC, así que hay que cortarlo antes de mirar roles. El grupo
 * capturado por la regex ya excluye ese prefijo — arranca después del
 * `from` — así que buscar `\bpublic\b` ahí adentro no puede confundirse con
 * el prefijo de esquema.
 *
 * No exige que la firma (tipos de parámetros) coincida con la del `create`:
 * acá solo importa el nombre, porque lo que se audita es "¿existe algún
 * revoke real para esta función en algún lado del historial?", no
 * reconstruir sobrecargas.
 *
 * Distintas sentencias `revoke` sobre la misma función (una a `public`, otra
 * a `anon, authenticated`, en el mismo archivo o en archivos distintos) son
 * coincidencias separadas de esta regex global — por diseño: el revoke a
 * PUBLIC y el revoke a anon/authenticated son dos vías de privilegio
 * independientes (ver comentario de cabecera) y pueden llegar en momentos
 * distintos, como pasa hoy con las tres funciones del lock.
 */
function listasDeRolesEnRevokes(contenido: string, nombre: string): string[] {
  const regexRevoke = new RegExp(
    `revoke\\s+execute\\s+on\\s+function\\s+public\\.${nombre}\\s*\\([^;]*?from\\s+([^;]+);`,
    "gi",
  );

  const listas: string[] = [];
  let coincidencia: RegExpExecArray | null;
  while ((coincidencia = regexRevoke.exec(contenido)) !== null) {
    listas.push(coincidencia[1]);
  }

  return listas;
}

/** ¿Alguna sentencia `revoke` de esta función le quita EXECUTE al rol que matchea `rol`? */
function tieneRevokeDeRol(contenido: string, nombre: string, rol: RegExp): boolean {
  return listasDeRolesEnRevokes(contenido, nombre).some((listaRoles) => rol.test(listaRoles));
}

function leerMigraciones(): { archivo: string; contenido: string }[] {
  return readdirSync(DIR_MIGRACIONES)
    .filter((f) => f.endsWith(".sql"))
    .sort() // los nombres llevan timestamp: el orden alfabético es el cronológico
    .map((archivo) => ({
      archivo,
      contenido: readFileSync(path.join(DIR_MIGRACIONES, archivo), "utf8"),
    }));
}

describe("permisos de funciones security definer (guardián estático)", () => {
  const migraciones = leerMigraciones();

  // Estado final por función: la última creación en orden cronológico manda,
  // porque un `create or replace` puede quitarle o ponerle `security
  // definer` a una función que ya existía (no pasa hoy en este repo, pero el
  // detector tiene que seguir siendo correcto si pasara).
  const estadoFinal = new Map<string, { esSecurityDefiner: boolean; archivos: string[] }>();

  for (const { archivo, contenido } of migraciones) {
    for (const creacion of extraerCreaciones(contenido, archivo)) {
      const previo = estadoFinal.get(creacion.nombre);
      const archivos = previo ? [...previo.archivos, archivo] : [archivo];
      estadoFinal.set(creacion.nombre, {
        esSecurityDefiner: creacion.esSecurityDefiner,
        archivos,
      });
    }
  }

  const funcionesSecurityDefiner = [...estadoFinal.entries()]
    .filter(([, info]) => info.esSecurityDefiner)
    .map(([nombre]) => nombre)
    .sort();

  it("detecta exactamente las 69 funciones security definer conocidas", () => {
    // Si esto falla con MENOS de las 69, el parser se está comiendo alguna
    // (regex de cabecera roto, `$$` no encontrado, etc.) y el resto de este
    // archivo no protege nada aunque pase en verde. Si falla con MÁS,
    // apareció una función security definer nueva: hay que sumarla a esta
    // lista a propósito (y decidir si entra a la lista blanca o necesita su
    // revoke), no ajustar el test para que calle.
    expect(funcionesSecurityDefiner).toEqual(FUNCIONES_SECURITY_DEFINER_CONOCIDAS);
  });

  it("toda función security definer fuera de la lista blanca tiene los dos revokes: a public y a anon", () => {
    const contenidoCompleto = migraciones.map((m) => m.contenido).join("\n");

    const infractoras: string[] = [];

    for (const nombre of funcionesSecurityDefiner) {
      if (LISTA_BLANCA.has(nombre)) continue;

      const tienePublic = tieneRevokeDeRol(contenidoCompleto, nombre, /\bpublic\b/i);
      const tieneAnon = tieneRevokeDeRol(contenidoCompleto, nombre, /\banon\b/i);
      if (tienePublic && tieneAnon) continue;

      const archivos = estadoFinal.get(nombre)?.archivos ?? [];
      const explicaciones: string[] = [];

      if (!tienePublic) {
        explicaciones.push(
          '    · falta el revoke a `public`: sin "revoke execute ... from public", Postgres le' +
            " sigue concediendo EXECUTE de fábrica al pseudo-rol PUBLIC, y `anon` hereda de" +
            " PUBLIC — has_function_privilege('anon', ...) da true igual, aunque no exista" +
            " ningún grant explícito a anon.",
        );
      }
      if (!tieneAnon) {
        explicaciones.push(
          '    · falta el revoke a `anon` (típicamente "from anon, authenticated"): sin él,' +
            " el `alter default privileges ... grant execute on functions to anon," +
            " authenticated` que Supabase deja de fábrica en public le sigue dando EXECUTE" +
            " explícito a anon, más allá de lo que diga (o no diga) el revoke a PUBLIC.",
        );
      }

      infractoras.push(
        [`  - ${nombre}() — creada en: ${archivos.join(", ")}`, ...explicaciones].join("\n"),
      );
    }

    if (infractoras.length > 0) {
      throw new Error(
        [
          "Funciones security definer con algún revoke de EXECUTE faltante:",
          ...infractoras,
          "",
          "El privilegio llega por dos vías independientes y hace falta cortar las dos",
          "(ver cabecera de este archivo y de",
          "supabase/migrations/20260830010000_security_definer_revoke_roles.sql): un",
          "`revoke ... from public` sin el `revoke ... from anon[, authenticated]` — o al",
          "revés — deja la función tan abierta como si no tuviera ningún revoke. Los dos",
          "pueden estar en la misma sentencia, en sentencias distintas, o incluso en",
          "migraciones distintas (como las tres del lock, que reciben uno en",
          "20260829020000 y el otro en 20260830010000): lo único que importa es que ambos",
          "existan en algún lugar del historial.",
        ].join("\n"),
      );
    }
  });

  it("la lista blanca sigue teniendo exactamente las dos funciones que sostienen RLS", () => {
    // Con una tercera adentro esta prueba no dice nada por sí sola (haría
    // falta leer el diff para saber si se coló una de más), así que se deja
    // explícito el tamaño esperado.
    expect([...LISTA_BLANCA].sort()).toEqual(["is_agent", "is_supervisor_or_admin"]);
  });
});
