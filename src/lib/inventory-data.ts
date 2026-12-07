import type { SupabaseClient } from "@supabase/supabase-js";
import type { MotoCatalogSummary, Product, ProductCurrency } from "@/lib/types";
import { productSearchFilter } from "@/lib/inventory-search";
import { inventoryPageRange, LOW_STOCK_THRESHOLD, type InventoryParams } from "@/lib/inventory";
import { ordenarFotos, productPhotoUrl } from "@/lib/product-photos";
import { bsConRecargo, usdConRecargo } from "@/lib/recargo-precio";

/**
 * Consultas de la sección Inventario.
 *
 * Leen la misma tabla `products` que la herramienta de catálogo del agente
 * (`buildCatalogTool`). No hay copia ni caché en el medio: lo que se ve acá
 * es exactamente lo que la IA cotiza en el siguiente mensaje del cliente.
 *
 * Desde la migración 20260925010000 (T1, plan "El inventario llega de Saint
 * y no se toca a mano", 25/9/2026) `products` es de solo lectura para la
 * app salvo `weight_kg`: nombre, precio, existencia e `is_active` los
 * escribe `saint.sync_products()` cada minuto. Guardar acá NO cambia nada de
 * lo que la IA cotiza — salvo el peso, que la IA ni siquiera lee.
 */

/**
 * Filtro de PostgREST para "Sin peso" (filtro de la lista y contador de la
 * cabecera), 12/10/2026: null O 0, la misma regla que `sinPeso`
 * (`inventory.ts`). Hasta esa fecha solo contaba null, y un peso guardado en
 * 0 quedaba sin badge ni contador aunque no tuviera precio estándar. Va en
 * `.or()`: si además hay búsqueda, PostgREST combina los dos `or` con AND
 * (verificado contra la base local).
 */
export const SIN_PESO_FILTRO = "weight_kg.is.null,weight_kg.eq.0";

export const PRODUCT_SELECT = `
  id, name, brand, price, currency, stock_quantity, description,
  is_active, updated_at, weight_kg, tarifa_envio_usd, precio_divisa_usd, saint_code, saint_added_at, saint_removed_at,
  product_compatibility(id, moto_brand, moto_model),
  product_photos(id, storage_path, is_primary, position)
`;

/**
 * Alias del anti-join de «Sin foto» (30/10/2026, plan «Cada repuesto con su
 * foto», T2): un embed `!left` de las fotos bajo otro nombre, que solo se suma
 * al select cuando el filtro es `sin-foto`. Con `.is("sin_foto", null)` deja
 * los repuestos cuyo embed quedó vacío (ninguna foto). Va aparte del embed
 * `product_photos(...)` de `PRODUCT_SELECT` porque ese trae las fotos y este
 * solo sirve para filtrar. ADVERTENCIA: la forma del anti-join (alias + `!left`
 * + `is.null`) es la documentada por PostgREST, pero hay que comprobarla contra
 * un PostgREST real con la tabla de T1 antes de fusionar — los tests solo
 * prueban que la consulta se arma así, no que el servidor la entienda.
 */
const SIN_FOTO_SELECT = "sin_foto:product_photos!left(id)";

export interface RawProduct {
  id: string;
  name: string;
  brand: string | null;
  price: number;
  currency: ProductCurrency;
  stock_quantity: number;
  description: string | null;
  is_active: boolean;
  updated_at: string;
  weight_kg: number | null;
  /**
   * Campo calculado de PostgREST (12/10/2026, plan "Precio promoción y precio
   * estándar (envío MRW)"): no es columna de `products` ni está en
   * `database.types.ts`, por eso se tipa a mano acá. `numeric` puede llegar
   * como texto.
   */
  tarifa_envio_usd: number | string | null;
  /**
   * Campo calculado de PostgREST (30/10/2026, plan "Precio divisa desde SAINT",
   * migración 20261030010000, corregida a `PrecioI3` en 20261031020000): el
   * `PrecioI3` de SAINT en USD (no `Precio1`, que vale 0 en SAINT), ya redondeado
   * a 2 decimales. No es columna de `products` ni está en `database.types.ts`, por
   * eso se tipa a mano. `numeric` puede llegar como texto.
   */
  precio_divisa_usd: number | string | null;
  saint_code: string | null;
  saint_added_at: string | null;
  saint_removed_at: string | null;
  product_compatibility: { id: string; moto_brand: string; moto_model: string }[] | null;
  /**
   * Embed de `product_photos` (30/10/2026, plan «Cada repuesto con su foto»).
   * Va tipado a mano porque la tabla todavía no está en `database.types.ts`.
   */
  product_photos: { id: string; storage_path: string; is_primary: boolean; position: number }[] | null;
}

/**
 * Pasa una fila cruda de PostgREST a `Product`. Recibe el cliente de Supabase
 * (30/10/2026, plan «Cada repuesto con su foto», T2) solo para armar la URL
 * pública de cada foto con `getPublicUrl`, que es texto puro y no hace red;
 * se pasó el cliente y no el host del bucket para que la URL salga siempre de
 * la misma función (`productPhotoUrl`) y no haya dos formas de armarla.
 */
export function mapProduct(row: RawProduct, supabase: SupabaseClient): Product {
  return {
    id: row.id,
    name: row.name,
    brand: row.brand,
    // 6/11/2026 (hotfix del recargo, pedido del cliente): el precio crudo de
    // Saint se recarga acá, en la entrada, para que todo lo que se deriva
    // (dólares, estándar, carrito, presupuestos, cierre de venta) parta del
    // número que de verdad se cobra. Ver `recargo-precio.ts`.
    price: row.currency === "USD" ? usdConRecargo(Number(row.price)) : bsConRecargo(Number(row.price)),
    currency: row.currency,
    stockQuantity: row.stock_quantity,
    description: row.description,
    isActive: row.is_active,
    updatedAt: row.updated_at,
    weightKg: row.weight_kg === null ? null : Number(row.weight_kg),
    shippingFeeUsd: row.tarifa_envio_usd == null ? null : Number(row.tarifa_envio_usd),
    // También lleva el recargo (6/11/2026); null sigue null y <= 0 sigue siendo
    // «Sin precio en SAINT».
    precioDivisaUsd: row.precio_divisa_usd == null ? null : usdConRecargo(Number(row.precio_divisa_usd)),
    saintCode: row.saint_code,
    saintAddedAt: row.saint_added_at,
    saintRemovedAt: row.saint_removed_at,
    compatibility: (row.product_compatibility ?? []).map((c) => ({
      id: c.id,
      motoBrand: c.moto_brand,
      motoModel: c.moto_model,
    })),
    fotos: ordenarFotos(
      (row.product_photos ?? []).map((f) => ({
        id: f.id,
        storagePath: f.storage_path,
        url: productPhotoUrl(supabase, f.storage_path),
        isPrimary: f.is_primary,
        position: f.position,
      }))
    ),
  };
}

export interface ProductsPage {
  products: Product[];
  total: number;
}

/**
 * Aplica búsqueda y filtro de estado a una consulta de `products`. Una sola
 * fuente para la página y para el reconteo de una página fuera de rango: si
 * cada una armara sus filtros por su cuenta, el total del reconteo podría no
 * ser el de la lista (13/10/2026).
 */
/** Los cinco métodos de filtro que usa `aplicarFiltros`; el tipo completo del builder de PostgREST es demasiado profundo para inferirlo genérico (TS2589). */
interface Filtrable {
  or(filters: string): Filtrable;
  eq(column: string, value: boolean): Filtrable;
  lte(column: string, value: number): Filtrable;
  gt(column: string, value: number): Filtrable;
  is(column: string, value: null): Filtrable;
}

function aplicarFiltros<T>(consulta: T, { query, filter }: InventoryParams): T {
  let request = consulta as unknown as Filtrable;
  // UN solo `.or()` con la expresión completa (`inventory-search.ts`, T3,
  // 27/9/2026; corregido para el hallazgo 2 del `code-review high` del
  // 27/9/2026 — antes era un `.or()` por palabra encadenado, y `ai/pgrst.ts`
  // ya documenta que PostgREST no combina de forma fiable varios `.or()` en
  // la misma consulta): "tubo cg" exige "tubo" Y "cg", cada uno en cualquiera
  // de las tres columnas (search_text/saint_code/description) — antes de T3
  // era una sola frase completa contra name/brand/description, y "tubo cg"
  // no calzaba con "TUBO ESCAPE CG 150".
  const searchFilter = productSearchFilter(query);
  if (searchFilter) request = request.or(searchFilter);

  // Los cortes de disponibilidad solo tienen sentido sobre lo que la IA ve:
  // un repuesto desactivado no es un agotado por reponer, es uno retirado.
  if (filter === "agotados") {
    request = request.eq("is_active", true).lte("stock_quantity", 0);
  } else if (filter === "con-stock") {
    request = request.eq("is_active", true).gt("stock_quantity", 0);
  } else if (filter === "bajo-stock") {
    request = request.eq("is_active", true).gt("stock_quantity", 0).lte("stock_quantity", LOW_STOCK_THRESHOLD);
  } else if (filter === "inactivos") {
    request = request.eq("is_active", false);
  } else if (filter === "sin-peso") {
    request = request.eq("is_active", true).or(SIN_PESO_FILTRO);
  } else if (filter === "sin-foto") {
    // Anti-join (30/10/2026, T2): el alias `sin_foto` lo suma `fetchProductsPage`
    // al select SOLO con este filtro; aquí se queda con los repuestos cuyo embed
    // vino vacío. Solo activos, igual que «Sin peso» (corrección del orquestador,
    // 30/10/2026): sirve para saber a qué repuesto le falta foto, y uno que Saint
    // dio de baja no importa. El total `conFoto` NO lleva este corte. Ver `SIN_FOTO_SELECT`.
    request = request.eq("is_active", true).is("sin_foto", null);
  }
  return request as unknown as T;
}

/**
 * PostgREST contesta 416 (`PGRST103`, "Requested range not satisfiable")
 * cuando el `range` empieza más allá de la última fila. No es una falla: es una
 * página que no existe.
 */
function esRangoFueraDeLimite(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, status } = error as { code?: unknown; status?: unknown };
  return code === "PGRST103" || status === 416;
}

export async function fetchProductsPage(
  supabase: SupabaseClient,
  params: InventoryParams,
  tasaBcv?: number,
): Promise<ProductsPage> {
  const { sort, page } = params;
  const select = params.filter === "sin-foto" ? `${PRODUCT_SELECT}, ${SIN_FOTO_SELECT}` : PRODUCT_SELECT;
  let request = aplicarFiltros(supabase.from("products").select(select, { count: "exact" }), params);

  if (sort === "stock") request = request.order("stock_quantity", { ascending: true });
  else if (sort === "precio") request = request.order("price", { ascending: false });
  else if (sort === "precio-asc") {
    // El campo calculado recibe la misma tasa que la vista para comparar monedas antes de paginar.
    if (tasaBcv !== undefined && Number.isFinite(tasaBcv) && tasaBcv > 0) {
      request = request.setHeader("x-sbk-inventario-tasa-bcv", String(tasaBcv));
    } else {
      request = request.order("currency", { ascending: true });
    }
    request = request
      .order("inventario_precio_promocion", { ascending: true, nullsFirst: false })
      .order("name", { ascending: true })
      .order("id", { ascending: true });
  } else if (sort === "existencia") {
    // Orden por defecto de «Sin peso» (13/10/2026): lo que más hay primero.
    // Con muchos repuestos en la misma existencia, `name` no alcanza como
    // desempate (no es único) y la paginación repetiría o saltaría filas entre
    // páginas: `id` cierra el orden total.
    request = request
      .order("stock_quantity", { ascending: false })
      .order("name", { ascending: true })
      .order("id", { ascending: true });
  } else request = request.order("name", { ascending: true });

  const { from, to } = inventoryPageRange(page);
  const { data, error, count } = await request.range(from, to);

  // Página fuera de rango (13/10/2026): un enlace viejo, o un filtro que
  // acorta la lista, dejaba `?page=` más allá de la última y la pantalla
  // reventaba con el 416. Se vuelve a contar con los mismos filtros para que
  // la página pueda redirigir a la última página real.
  if (error && esRangoFueraDeLimite(error)) {
    const recuento = await aplicarFiltros(
      supabase
        .from("products")
        .select(params.filter === "sin-foto" ? `id, ${SIN_FOTO_SELECT}` : "id", { count: "exact", head: true }),
      params
    );
    if (recuento.error) throw recuento.error;
    return { products: [], total: recuento.count ?? 0 };
  }
  if (error) throw error;

  const products = ((data ?? []) as unknown as RawProduct[]).map((row) => mapProduct(row, supabase));
  return { products, total: count ?? products.length };
}

export async function fetchProduct(supabase: SupabaseClient, productId: string): Promise<Product | null> {
  const { data, error } = await supabase.from("products").select(PRODUCT_SELECT).eq("id", productId).maybeSingle();
  if (error) throw error;
  return data ? mapProduct(data as unknown as RawProduct, supabase) : null;
}

/**
 * Productos por id, para restaurar el carrito del Inventario. Sin ids no consulta. El orden no está garantizado: lo decide quien llama.
 *
 * Nace el 12/10/2026 (plan "Carrito de cotización en el Inventario, con
 * Cashea"): el carrito del Inventario se guarda en el navegador como ids y
 * al volver a abrir la página hay que releer esos productos en una sola
 * consulta, no uno por uno. Los ids repetidos se quitan antes de consultar
 * para no pedir la misma fila dos veces.
 */
export async function fetchProductsByIds(supabase: SupabaseClient, ids: string[]): Promise<Product[]> {
  const unicos = Array.from(new Set(ids));
  if (unicos.length === 0) return [];

  const { data, error } = await supabase.from("products").select(PRODUCT_SELECT).in("id", unicos);
  if (error) throw error;
  return ((data ?? []) as unknown as RawProduct[]).map((row) => mapProduct(row, supabase));
}

/**
 * Contadores globales del inventario, calculados en la base.
 *
 * Se piden con `head: true`: PostgREST devuelve solo el conteo, sin traer
 * una sola fila. Son cifras del catálogo entero, no de la página visible.
 */
export interface InventoryTotals {
  productos: number;
  activos: number;
  agotados: number;
  bajos: number;
  /** Activos sin peso cargado — el conteo que Cashea obliga a bajar a cero (T4, 8/9/2026). */
  withoutWeight: number;
  /**
   * Repuestos con foto principal (30/10/2026, plan «Cada repuesto con su
   * foto»): cuenta las filas `is_primary = true` de `product_photos`, que son
   * una por repuesto (índice único parcial), así que es "repuestos con foto".
   */
  conFoto: number;
  /**
   * El `updated_at` más reciente de todo el catálogo, o null si no hay
   * ninguno. Desde el 25/9/2026 `updated_at` significa "última vez
   * confirmado contra Saint" (ver `inventory-freshness.ts`): si el más
   * nuevo tiene varios días, el job `saint.sync_products()` o la réplica
   * dejaron de correr — ya no es que "nadie tocó el stock a mano".
   */
  updatedAt: string | null;
}

export async function fetchInventoryTotals(supabase: SupabaseClient): Promise<InventoryTotals> {
  const countOnly = () => supabase.from("products").select("id", { count: "exact", head: true });

  const [productos, activos, agotados, bajos, sinPeso, conFoto, ultimo] = await Promise.all([
    countOnly(),
    countOnly().eq("is_active", true),
    countOnly().eq("is_active", true).lte("stock_quantity", 0),
    countOnly().eq("is_active", true).gt("stock_quantity", 0).lte("stock_quantity", LOW_STOCK_THRESHOLD),
    countOnly().eq("is_active", true).or(SIN_PESO_FILTRO),
    supabase.from("product_photos").select("id", { count: "exact", head: true }).eq("is_primary", true),
    supabase.from("products").select("updated_at").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  for (const result of [productos, activos, agotados, bajos, sinPeso, conFoto]) {
    if (result.error) throw result.error;
  }

  return {
    productos: productos.count ?? 0,
    activos: activos.count ?? 0,
    agotados: agotados.count ?? 0,
    bajos: bajos.count ?? 0,
    withoutWeight: sinPeso.count ?? 0,
    conFoto: conFoto.count ?? 0,
    // La antigüedad es un dato de apoyo: si esta consulta falla, la sección
    // tiene que abrir igual y decir que no se sabe de cuándo son los datos.
    updatedAt: (ultimo.data as { updated_at: string } | null)?.updated_at ?? null,
  };
}

/**
 * Tamaño del catálogo clon de motos.
 *
 * Estas tablas se importan del ERP y no se editan desde el CRM. Se muestran
 * para que se vea de un vistazo con cuánto cuenta la IA para resolver
 * compatibilidades y jerga venezolana ("el pañal", "la corona").
 */
export async function fetchMotoCatalogSummary(supabase: SupabaseClient): Promise<MotoCatalogSummary> {
  async function count(table: string): Promise<number> {
    const { count: rows, error } = await supabase.from(table).select("*", { count: "exact", head: true });
    // Si el catálogo clon todavía no está cargado en este entorno, la
    // sección debe abrir igual mostrando ceros, no reventar.
    if (error) return 0;
    return rows ?? 0;
  }

  const [engineFamilies, commercialModels, modelEngineLinks, motorRules, modelRules, searchSynonyms] =
    await Promise.all([
      count("familias_motor"),
      count("modelos_comerciales"),
      count("modelo_motor_nexo"),
      count("repuesto_compatibilidad_motor"),
      count("repuesto_compatibilidad_modelo"),
      count("sinonimos_busqueda"),
    ]);

  return {
    engineFamilies,
    commercialModels,
    modelEngineLinks,
    compatibilityRules: motorRules + modelRules,
    searchSynonyms,
  };
}

/**
 * Repuestos activos que coinciden con lo que teclea el asesor.
 *
 * Lo usa el buscador del cierre de venta. Solo trae activos porque son los
 * que la empresa está vendiendo hoy: un repuesto retirado del catálogo no
 * debería poder colarse en una venta nueva.
 *
 * Búsqueda por palabras desde el 27/9/2026 (T3): antes era una frase
 * completa contra `name`/`brand`; ahora, misma regla de `inventory-search.ts`
 * que `fetchProductsPage` — cada palabra en `search_text`, `saint_code` o
 * `description` — así que un código Saint también encuentra su producto acá.
 *
 * Paginada y con lo que hay primero (26/10/2026): el modal mostraba 8 en
 * orden alfabético, así que los agotados tapaban a los que sí había. Ahora
 * ordena por existencia (mayor a menor, sin cargar al final), luego `name` y
 * por último `id` —orden total, para que `range()` pagine estable aunque dos
 * repuestos se llamen igual— y pide `limit` renglones desde `offset`. No usa
 * `searchProductsForLookup` porque esa incluye inactivos y un producto
 * retirado no se factura.
 */
export async function searchActiveProducts(
  supabase: SupabaseClient,
  query: string,
  limit = 30,
  offset = 0
): Promise<Product[]> {
  const filter = productSearchFilter(query);
  if (!filter) return [];

  const { data, error } = await supabase
    .from("products")
    .select(PRODUCT_SELECT)
    .eq("is_active", true)
    .or(filter)
    .order("stock_quantity", { ascending: false, nullsFirst: false })
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) throw error;
  return ((data ?? []) as unknown as RawProduct[]).map((row) => mapProduct(row, supabase));
}

/**
 * Búsqueda de repuestos para el panel del buzón (T3, plan "El mostrador
 * busca sin salir del chat", 27/9/2026 — pensada para que T6 la conecte al
 * panel derecho del chat).
 *
 * A diferencia de `searchActiveProducts`, NO filtra por `is_active`: D5 del
 * plan pide que un repuesto retirado también aparezca, marcado como tal en
 * pantalla, para que el asesor no lo ofrezca sin saber que ya no se vende —
 * el corte de disponibilidad es visual (T6), no de esta consulta. Por eso
 * ordena los activos primero y recién después por existencia (mayor a menor,
 * T3 del 30/9/2026) y por nombre, en vez del orden alfabético liso de
 * `searchActiveProducts`.
 *
 * Paginada desde el 29/9/2026 (T9, plan "Seba encuentra, no insiste, y el
 * mostrador no deja a nadie esperando"): `limit` es el tamaño de la página y
 * `offset` cuántos renglones saltar (`range(offset, offset + limit - 1)`).
 * Hasta esa fecha el panel pedía 8 con `.limit(8)` y el resto de las
 * coincidencias no se podía ver nunca. El desempate final por `id` es lo que
 * hace estable la paginación: `name` no es único, y sin un orden total dos
 * repuestos con el mismo nombre podían saltar de una página a otra o
 * repetirse entre ellas.
 */
export async function searchProductsForLookup(
  supabase: SupabaseClient,
  query: string,
  limit = 20,
  offset = 0
): Promise<Product[]> {
  const filter = productSearchFilter(query);
  if (!filter) return [];

  const { data, error } = await supabase
    .from("products")
    .select(PRODUCT_SELECT)
    .or(filter)
    .order("is_active", { ascending: false })
    // T3 (30/9/2026, plan "Ronda del cliente"): el asesor quiere ver primero lo
    // que más hay. Va en SQL y no en memoria porque `range()` pagina: un orden
    // en memoria solo reordenaría cada página de 20 por su cuenta. Postgres
    // pone los NULL primero en un descendente; `nullsFirst: false` manda al
    // final lo que no tiene existencia cargada.
    .order("stock_quantity", { ascending: false, nullsFirst: false })
    .order("name", { ascending: true })
    .order("id", { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) throw error;
  return ((data ?? []) as unknown as RawProduct[]).map((row) => mapProduct(row, supabase));
}
