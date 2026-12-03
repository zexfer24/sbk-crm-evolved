# Piezas de interfaz reutilizables

> Anexo del plan «Ventas SAINT» (2/12/2026). Reporte de un subagente de solo lectura sobre main `5150838`: es insumo, no decisión. Si algo choca con el plan, manda el plan.

# Inventario para «Ventas SAINT» (main 5150838, solo lectura, nada modificado)

Raíz `C:\Users\WinterOS\Documents\SBK CRM-ventas-saint\`. Abreviaturas: `P/` = raíz + `src\components\paneles\`; `L/` = raíz + `src\lib\paneles\`. El resto de las rutas cuelga de la raíz.

## 1. Componentes
**Marco y controles**
- `PanelMarco({panel: PanelId, titulo, ahora: Date, controles?, children})` `P/panel-marco.tsx:73`. Parametrizar: `PanelId = "dashboard"|"analiticas"|"asesores"` (:39). Monta rail, barra superior, «Actualizado a las…» y Refrescar. `.dash-frame` = exactamente 2 hijos. Test `panel-marco.test.tsx:53`.
- `PanelBarraSuperior({activo: PanelActivo})` `P/panel-barra-superior.tsx:19`. Va dentro de `main`. Sin test propio (lo cubren marco y error).
- `PanelBloque<T>({bloque: Bloque<T>, nombre, children:(dato)=>ReactNode})` `panel-marco.tsx:182`. Sirve tal cual: «No disponible: <detalle>» + Reintentar. Con test.
- `ControlPeriodo({periodo: PeriodoId})` `panel-marco.tsx:143` → `?periodo=`, `router.replace(…, {scroll:false})`. Opciones fijas en `L/periodos.ts:17`: Hoy, 7 días, 30 días, Este mes, Este año. **No existen «Ayer» ni rango libre**, ni prop de opciones. Variante `ControlPeriodoAsesores` `P/asesores/control-periodo.tsx:18` (hoy/7d/30d).
- Único `input type="date"` del repo: `src/components/sales/sales-view.tsx:258` (un solo día, flechas y «Hoy», estado local, no URL).
- `ControlVista({vista: Vista})` `panel-marco.tsx:158` → `?vista=`. Opciones `VISTAS` `L/canal.ts:50`.
  - Con `CANAL_TIENDA_VISIBLE=false` (`L/canal-config.ts:8`) son SOLO Resumen y Online; `?vista=tienda` cae en resumen (`vistaDesdeParam` :58).
  - «Tienda» aquí = flujo Inventario/caja del CRM (`ventas_saint.canal`), **no** las ventas de mostrador de SAINT. La constante es global: cambiarla abre tienda en todos los paneles.
  - Tests: `canal.test.ts`, `tienda-oculta.test.tsx`; para verla se usa `vi.mock("@/lib/paneles/canal-config")`.
- `SlidingPills<T>({items:{value,label,icon?,count?}[], value, onChange, ariaLabel, variant?:"group"|"tablist", tone?:"solid"|"segmented", className?})` `src/components/sliding-pills.tsx:54`. Genérico, con test. En paneles siempre dentro de `<div className="pn-scroll">`.
- `PanelHoja({abierta, titulo, onCerrar, children?})` `P/panel-hoja.tsx:32`. `<dialog>` de 480 px; hoja inferior en ≤560 px. Sirve tal cual. Con test.

**Gráficos** (`P/panel-graficos.tsx`, SVG propio, con test, genéricos). `SerieGrafico {id,nombre,color}` :37
- `Sparkline({valores, color?, ariaLabel, alto?})` :199 · `Anillo({porcentaje|null, color?, ariaLabel, tam?})` :545
- `BarrasVerticales({categorias:{etiqueta,valores[]}[], series, apiladas?, formato?, ariaLabel, alto?})` :278. Sirve para apiladas por hora o día. **Trunca negativos a 0** (:298): importa en días con devoluciones > ventas.
- `LineaArea({puntos, series, previa?:{nombre,valores}, formato?, ariaLabel, alto?})` :395. Negativos a la base; no admite huecos (`null`).
- `BarraApilada100({segmentos:{id,etiqueta,valor,color}[], ariaLabel})` :590. La leyenda pinta `valor` crudo, sin prop `formato`.
- `GraficoRitmo({real, meta, desdeHora, hastaHora, horaActual, ariaLabel})` `P/dashboard/grafico-ritmo.tsx:29`. Acumulado por hora contra meta, con huecos futuros; clases `pd-` de tarjeta oscura. Con test.
- `MapaDeCalor({valores:number[][] 7×24, horario})` `P/analiticas/calor.tsx:26`, casi genérico. `useAnchoMedido()` `P/use-ancho-medido.ts:29`, sin test propio.

**KPI y piezas**
- `TarjetaKpi` (`P/dashboard/kpis.tsx:36`) y `Kpi` (`P/analiticas/kpis.tsx:21`): **privadas, no exportadas**. Lo reutilizable son las clases `pn-card`, `pn-kpi__*`, `pn-chip--*`, `pn-bento`, `pn-c3..c12` de `P/paneles.css`.
- `Cifra`: 3 copias (`P/dashboard/cifra.tsx:17 ({valor,formato,className})`, `P/analiticas/piezas.tsx:19`, `P/asesores/cifra.tsx:14`). `ChipVariacion`: 2 (`P/dashboard/cifra.tsx:48 ({variacion,contra})`, `P/analiticas/piezas.tsx:52 ({actual,previo,sinPrevio?})`). `ChipPuntos` piezas.tsx:73; `Seccion({id,indice,children})` :97.
- `formatoUsd(number|null)` `panel-marco.tsx:42` (null → «—»); `formatoBs(usd,tasa)` `P/analiticas/formato.ts:24` (convierte desde USD, no formatea Bs nativos); `usdGrafico` :34; `useNumeroAnimado` (test); `useReloj(inicial, activo?)` `P/asesores/use-reloj.ts:20` (test).

**Atados a `PanelVentas`/`PanelConversaciones`/`PanelVentasActivas`** (no sirven sin adaptar)
- `P/dashboard/`: KPI en `kpis.tsx:138,224,320,384`; hojas en `hojas.tsx:147,269,358,422`; `TarjetaRendimiento` :78; `TableroMensual` :48; `ConversionPorPersona`/`EnviosPorPersona` `por-persona.tsx:26,108` (la segunda fija canal tienda).
- `P/analiticas/`: `IngresosEnElTiempo` `ingresos.tsx:39`; `UnidadesYPrecio` `unidades.tsx:149` (`TopRepuestos` privado :76); `IngresosMensuales` `mensual.tsx:43`; `RendimientoDeMetas` `rendimiento.tsx:162`; `VentasActivasAnaliticas` `ventas-activas.tsx:218`; `NavSecciones` `navegacion.tsx:99`.
- `TablaPersonas` `P/asesores/tabla-personas.tsx:104`.
- **No existe** un ranking genérico exportado. Patrones: `.pd-personas/.pd-persona-fila/.pd-pista` o tabla `pn-tabla`.

**Refresco y estados**
- `useRefrescoDelPanel(intervaloMs=60_000): {refrescar, refrescando}` `P/use-refresco-del-panel.ts:39`: `router.refresh()` con pestaña visible; al volver, si pasaron >30 s. Ya lo monta `PanelMarco` (:89). Con test.
- Vacío `<p className="pn-vacio">`. Carga `SectionSkeleton({active: RailSection, rows?, verPaneles?})` `src/components/section-skeleton.tsx:17` desde cada `loading.tsx`. Error: uno para todo `/panel`, `src/app/panel/error.tsx`.
- Vistas de ejemplo: `P/dashboard-view.tsx:66`, `AnaliticasView` :65, `AsesoresView` :51. Fixtures: `P/dashboard/dashboard-fixtures.ts`.

## 2. Capa de datos
- `src/lib/paneles-data.ts` (test): `Bloque<T> = {ok:true,dato}|{ok:false,motivo:"no_disponible"|"error",detalle}` :41; `BloqueConTope` :46. `aBloque(etiqueta, inexistentes, leer, parsear)` :85 y `rpcConRango(sb, funcion, etiqueta, desde, hasta, parsear)` :125 (`p_desde/p_hasta` ISO): **ambas privadas**.
- Errores: PGRST202/42883 y 42P01/PGRST205 → `no_disponible` («Falta aplicar la migración…»); **42501 se relanza** (:103) a error.tsx; red, otro código o jsonb raro → `error`.
- Funciones: `fetchPanelVentas/Conversaciones/Asesores(sb,desde,hasta)`, `fetchPanelCola(sb)`, `fetchPanelVentasActivas(sb)`, `fetchMetasVenta(sb)` :188, `bloqueAntesDelInicio()`.
- `L/parse.ts` (test): `PanelVentas` :98, `sumaCanales` :261, `PanelConversaciones` :287, `PanelAsesores` :388, `PanelCola` :443, `PanelVentasActivas` :544, `MetaVenta` :672. Ayudantes `objeto/lista/numero/texto/uno` privados. Contrato: `docs/paneles-contrato.md`.
- `L/periodos.ts` (test): `rangoDe(id, ahora, piso=INICIO_PANELES)` :117; `rangoPrevio(...)` → `RangoPanel|null` :143 (hoy vs. mismo día de la semana pasada a la misma hora; 7d/30d corridos; mes/año con la misma duración transcurrida); `topeMensajes` 92 d :191; `periodoDesdeParam` :203.
- **Piso** `INICIO_PANELES = 2026-11-16T04:00Z` :45, atado a `public.paneles_inicio()` por `paneles-inicio-paridad.test.ts`. Es de los datos del CRM; pasar `null` = sin piso.
- `L/rangos.ts` (`rangosDelDashboard` :53, `rangosDeAnaliticas` :87), `L/meses.ts`, `L/rendimiento.ts` (`metaDelDia(metas, canal|"resumen", dia, horario)` :46, `curvaHoraria`, `proyeccion`, `racha`, `faltante`, `porcentaje`, `diaAbierto`): puros, con tests.
- Páginas server (`src/app/panel/{,analiticas/,asesores/}page.tsx`): `exigirAccesoPaneles()` → `searchParams` (Promise; `primero()` de `params.ts`) → `Promise.all` → vista.
- RPC vigentes en `supabase/migrations/`: `20261121020000_paneles_inicio.sql` (ventas :74, conversaciones :394, asesores :614), `20261122010000` (ventas_activas :75), `20261113040000` (cola :821). Plantilla: `security definer`, `search_path=public`, `timezone='America/Caracas'`, `plan_cache_mode=force_custom_plan`, `is_supervisor_or_admin()` o 42501. Última migración del repo: `20261130010000_ventas_saint_para_reproduccion.sql`.

## 3. Permisos y menú
- `exigirAccesoPaneles` `src/app/panel/acceso-servidor.ts:28` (`cache`) → `{supabase, agente}`; sin sesión `/login`, otro rol `/recorrido`. La llaman `layout.tsx:18` Y cada page. `puedeVerPaneles(role)` `L/acceso.ts:11` (supervisor/admin).
- Caja: `rutaPermitidaParaCaja` `src/lib/supabase/middleware.ts:59` (uso :137): solo /inventario.
- `src/components/app-rail.tsx`: `SECTIONS` :59, **10 entradas** (supervisor/admin 10, agente 7, caja 1). Ya existe «Ventas» (`/ventas`, Receipt) = ventas cerradas del CRM: posible confusión de nombre.
- Una entrada nueva de panel toca: `RailSection` :38, `IDS_PANELES` :57, `SECTIONS` :59, `hrefDe` :124-126, `conPaneles` :159, separador `id === "asesores"` :190; `L/hrefs.ts:17,19,30`; `L/panel-activo.ts:9,11`; `PanelId` `panel-marco.tsx:39`; `loading.tsx` propio.
- Bajo `/panel/…` hereda layout, error y `esRutaDePanel` (`L/hrefs.ts:25`); fuera de `/panel` no hereda nada.
- **Tests que se rompen** si la entrada nueva es de panel:
  - `app-rail.test.tsx` (:73-78, :205-225, :277-297, :309-317, :414-432; si la ven agentes, también :59-69, :88-96, :167-182, :440-448).
  - `L/hrefs.test.ts`: varios `toEqual` de objeto completo (:23, :31, :39, :47, :55, :63).
  - `src/components/dashboard/dashboard-view.test.tsx:212` (primeras 4 entradas del supervisor), si va entre los paneles y Bandeja; y :193 (lista exacta) si la ven agentes.
- **Tests a ampliar**: `panel-activo.test.ts`, `src/app/panel/error.test.tsx:54`, `paginas.test.ts:391` (`PAGINAS`), `panel-marco.test.tsx:91`, `src/app/loading.test.tsx:82`.
- RPC `security definer` nueva → rompe `src/lib/permisos-funciones.test.ts:186,427` (lista exacta de 43; exige sus revokes).
- Rail: `max-height: calc(100vh - 144px)` con scroll interno (`src/components/dashboard/dashboard.css:161`, test `rail-capsula-css.test.ts`). Cálculo mío, no medido en navegador: 10 entradas ≈578 px, +46 px por entrada.

## 4. Metas
- `public.metas_venta` (`supabase/migrations/20261113020000_metas_venta.sql:36`): `canal` check online|tienda, `vigente_desde date`, `monto_usd numeric(12,2) >0`, `created_by`; PK (canal, vigente_desde). **USD, DIARIA por canal, con historia.** Semilla :69: online 2600, tienda 1800 desde 2026-11-01.
- RLS select/insert/update `is_supervisor_or_admin()`, sin delete. **Sin RPC**: lectura directa `fetchMetasVenta`.
- Escritura `guardarMetaVenta(supabase, canal, montoUsd, dia)` `src/lib/mutations.ts:1140` (upsert + `assertRowsAffected`). Tests `mutations-config-write.test.ts:245,313`, `supabase/tests/metas_venta.sql`.
- Editor ÚNICO: lápiz embebido en `P/dashboard/tarjeta-rendimiento.tsx:151-260`, no exportado; guarda con `vigente_desde = hoy`. Edita `canalesVisibles()`: hoy solo online, así que la meta de tienda no tiene editor visible. `RendimientoDeMetas` solo lee y enlaza a /panel. Día cerrado = sin meta.
- **No existe**: meta mensual, por asesor, en Bs, ni editor en Control de IA. Hoy se compara con lo ENVIADO a SAINT, no con lo facturado.

## 5. Pedidos enviados a SAINT
- `useBorradoresSaint(origen:"presupuesto"|"carrito", origenIds): {porOrigen: Map, ahora, recargar}` `src/components/saint/use-borradores-saint.ts:53`. Último envío POR ORIGEN (RPC `borradores_saint(uuid[])`, tope 500, `distinct on`, sin `items`) + Realtime de `liminal.saint_borradores`. Con test. **No sirve para historial.**
- `EnviarASaint({origen, origenId, productos, inicial, ultimo, ahora, onEnviado, soloEstado?, variante?, prepararOrigen?})` `src/components/saint/enviar-a-saint.tsx:71`; `soloEstado` pinta solo la línea de estado. Con test.
- Reglas puras en `src/lib/saint-borradores.ts` (test): `BorradorSaint` :20, `borradorDesdeFila` :59, `estaSinRespuesta` :136 (2 min), `decidirEnvio` :150, `etiquetaEstado(b, ahora): {texto,detalle,tono}` :178; `fechaCaracas` :157 privada. Estados: pendiente/procesando/creado/error.
- Usos del hook: `context-panel/context-panel.tsx:95`, `context-panel/presupuestos-cliente.tsx:114`, `inventario/carrito-panel.tsx:217`, `inventario/presupuestos-panel.tsx:118` (en `src/components/`).
- «Ventas activas» = lo NO enviado (48 h). Mejor patrón de lista con filtros: `P/analiticas/ventas-activas.tsx:65` (5 `SlidingPills`, 8 filas + «Ver todas») con `filtrarActivas` `P/analiticas/datos.ts:272` (puro, test). Otros: `TablaPersonas` (ordenable, fila → `PanelHoja`, tarjetas en móvil), `presupuestos-panel.tsx` (buscador, Míos/Equipo, tope 50).
- `ventas_saint` (`20261113010000_ventas_saint.sql:193`): por borrador, canal, armado_por, enviado_por, unidades, monto_usd, monto_bs, tasa_bcv, `lineas` jsonb (product_id, codprod, nombre, cantidad, precio_usd, price_kind), firma_items, foto_error. Vista `ventas_saint_estado` :463 (estado actual + `duplicado`). Sin grants ni políticas: solo por RPC definer.
- `liminal.saint_borradores` es contrato con LiminalReplicant: no cambiar columnas. Los precios del CRM llevan 16 % de recargo y difieren a propósito de los de SAINT: afecta toda comparación pedido/facturado.
- `/ventas` muestra el chip «Saint <número>» (`sales-view.tsx:356`, `sale.saintInvoiceNumber`, escrito a mano en «Cerrar venta»).
- **No existe** RPC ni pantalla que liste borradores con filtros, paginación o pedido vs. facturado, ni lectura de facturas. `safact`, `saitemfac`, `ssusrs`, `pedidos_crm_estado`, `esperas_crm_productos`, `esperas_crm_seguimiento`, `venta_diaria(_detalle)`, `ventas_por_producto`, `ventas_por_documento`, `tipo_facturacion`, `codusua` aparecen SOLO en `docs/planes/2026-12-02-ventas-saint-prompt-vps.md` (sin versionar): ni migraciones, ni código, ni `database.types.ts`. Sus columnas reales no se pueden confirmar desde el repo.

## 6. Exportar / imprimir
- Imprimir: solo la factura. `src/components/sales/invoice-sheet.tsx:54` (`window.print()`), `@media print` en `src/components/sales/sales.css:244` (`.invoice-no-print/-page/-sheet`), ruta `/ventas/factura/[id]`. Los paneles no tienen `@media print`.
- Buscado sin resultados en `src` y `scripts`: `text/csv`, `.csv`, `download=`, `content-disposition`, descarga por Blob (`createObjectURL` solo para vistas previas: composer.tsx:487, create-sticker-modal.tsx:48).
- `package.json`: sin librerías de CSV, Excel, PDF ni gráficos (busqué recharts, d3, papaparse, xlsx, exceljs, jspdf, *pdf*, *csv*). Hay `date-fns` 4, `@heroui/react` 3.2, `next` 16.3.1, `react` 19.2.8.
- Portapapeles: `navigator.clipboard` en `presupuestos-panel.tsx:164`.

## 7. Móvil (390 px) y trampas
- `src/components/dashboard/dashboard.css:1184` (≤760): 1 columna, `.dash-rail` oculto, `.dash-main` padding 16/14 (≈362 px útiles), `.dash-nav` en línea propia con scroll.
- `P/paneles.css`: :158 (≤760) controles en columna, `.pn-scroll` al 100 %; :185 (≤1100) bento de 6; :190 (≤700) 1 columna; :360 `.pn-tabla-wrap` overflow-x; :785 (≤560) hoja inferior 88dvh.
- `P/analiticas/analiticas.css`: KPI 5 col (:147), 6 pistas ≤1100 (:166), 2 ≤700 (:181), 1 ≤480 (:194). Está armado para 5 tarjetas (`nth-child(4|5)`). `.an-oculta-m` :586 (≤700) oculta columnas; mapa de calor `min-width: 460px` :500.
- `P/asesores/asesores.css:424` (≤700) tabla → tarjetas con `data-label` (test `asesores-css.test.ts`); primera columna fija en ≥701 (:268). `P/dashboard/dashboard.css:35` (≤700) reordena las celdas.
- Trampas en `CLAUDE.md`:
  - :516 `.dash-frame` = 2 hijos, no fragmentos sueltos (jsdom no ve la rotura visual).
  - :3121 `.lm-pills` siempre en un carril con scroll (`.pn-scroll` en paneles; `FilterScroller` `src/components/inbox/filter-scroller.tsx:17` en bandeja y Control de IA).
  - :3244 permisos en layout Y page. :542 Realtime de tabla no publicada calla para siempre; :3180 canal único (`nombreCanalUnico`). Los paneles NO usan Realtime.
  - :3166 contrato `saint_borradores`; :3192 `saprod` nunca con sesión de usuario ni Realtime; :3223 recargo 16 %; :3236 foto `ventas_saint` y duplicado al leer.
  - :3241 `force_custom_plan`/`enable_nestloop=off`; :3273 piso 16/11 y tienda oculta; :3276 «equipo» ≠ «canal».
  - :1395 y :2075 `react-hooks/set-state-in-effect`; :1643 migraciones con `lock_timeout` y `notify pgrst`.
  - Un `null` se pinta «—», nunca 0. Colores solo por tokens `--pn-*`/`--lm-*`, con los dos temas.

## No verificado
- No ejecuté tests ni la app: «se rompen» sale de leer las aserciones. No medí nada en navegador a 390 px.
- Los números de línea de archivos leídos al principio de la sesión no los volví a abrir; el repo no cambió por mi parte.
- Una llamada Bash de lectura no la pudo revisar el modo automático porque un hook la reescribe a `rtk`. No la repetí: la parte de `package.json` la cubrí con Grep.

