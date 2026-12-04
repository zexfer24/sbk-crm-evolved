# Textos «venta» que pasan a «enviado»

> Anexo del plan «Ventas SAINT» (2/12/2026). Reporte de un subagente de solo lectura sobre main `5150838`: es insumo, no decisión. Si algo choca con el plan, manda el plan.

# «Enviado a SAINT» en los paneles: inventario de textos (solo lectura, main 5150838)
Raíz: `C:\Users\WinterOS\Documents\SBK CRM-ventas-saint\`. Abreviaturas: `P/` = `src/components/paneles/`, `D/` = `P/dashboard/`, `A/` = `P/analiticas/`, `S/` = `P/asesores/`.

**Hechos que condicionan el cambio**
- `panel_ventas` filtra `estado='creado' and not duplicado` (`supabase/migrations/20261121020000_paneles_inicio.sql:148`) y no mira si luego se facturó. Por eso «en espera de facturar» es falso en períodos pasados (D-1, abajo).
- Las páginas de `/panel` no exportan `metadata`; solo está la global (`src/app/layout.tsx:40-42`). El menú dice «Dashboard / Analíticas / Asesores» (`src/components/app-rail.tsx:62-64`), sin palabras prohibidas.
- De las RPC no llega ningún texto con «venta». Solo mandan nombres: «Sin nombre», «Seba» y el nombre del repuesto. El «Dashboard de ventas» del `comment on function` (misma migración, :389) no se ve en pantalla. No hace falta migración para los textos.
- `CANAL_TIENDA_VISIBLE=false` (`src/lib/paneles/canal-config.ts:8`): los textos marcados [T] hoy no se pintan, pero hay que cambiarlos igual.

## 1. Textos a cambiar
| Archivo:línea | Actual | Propuesto |
|---|---|---|
| P/dashboard-view.tsx:80 (h1) | Dashboard de ventas | Dashboard: enviado a SAINT |
| P/dashboard-view.tsx:114 (aria del degradado); D/kpis.tsx:350 (región, título y «…: abrir detalle» de :59); D/hojas.tsx:378 | Unidades vendidas | Unidades enviadas |
| P/dashboard-view.tsx:146; D/tarjeta-rendimiento.tsx:270 (aria), :274 (h2) | Rendimiento de ventas | Enviado hoy a SAINT |
| P/dashboard-view.tsx:175; D/tablero-mensual.tsx:102 (aria) | Ingresos por mes | Enviado por mes |
| D/tablero-mensual.tsx:105 | Ingresos mes a mes · {año} | Mes a mes · {año} |
| D/tablero-mensual.tsx:106 | Tablero de ingresos | Enviado a SAINT por mes |
| D/tablero-mensual.tsx:97 (plantilla aria), :180 (caption) | Ingresos enviados a SAINT por mes de {año} | Enviado a SAINT por mes de {año} |
| D/kpis.tsx:314 (title + sr) | Hay ventas de este período cuyo monto… | Hay envíos de este período cuyo monto… |
| D/kpis.tsx:370 | Más vendido: | Más enviado: |
| D/kpis.tsx:374; D/hojas.tsx:292, :381 | Sin ventas en el período | Sin envíos en el período |
| D/hojas.tsx:287 | …facturas en espera, todavía no cobradas. | Documentos en espera creados en SAINT. No es lo cobrado. |
| D/hojas.tsx:290 | Repuestos que más ingresos dejaron | Repuestos con más monto enviado |
| D/hojas.tsx:303; A/unidades.tsx:112 (th) | Ingresos | Monto |
| D/hojas.tsx:379 | …(los 15 con más ingresos) | …(los 15 con más monto) |
| D/hojas.tsx:435 | «compró» si tiene una venta en los 7 días… | «compró» si tiene un envío a SAINT en los 7 días… |
| D/por-persona.tsx:101; A/conversion.tsx:109 | Una venta cuenta para cada persona… | Un envío cuenta para cada persona… |
| D/tarjeta-rendimiento.tsx:314 | logrado hoy | enviado hoy |
| D/tarjeta-rendimiento.tsx:347 (plantilla) | La proyección aparece con N días con ventas… (van N) | …N días con envíos… (van N) |
| D/tarjeta-rendimiento.tsx:349 | …para proyectar el cierre del día. | …para proyectar el día. |
| D/tarjeta-rendimiento.tsx:352 | A este ritmo cerrarías el día en $X | A este ritmo hoy enviarías $X |
| D/tarjeta-rendimiento.tsx:373 (aria) | Ritmo de ventas por hora: llevas $X de una meta… | Envíos por hora: llevas $X enviados (sin meta, §5) |
| src/lib/paneles/canal.ts:43 (contexto, aria-live) | Ventas armadas desde el chat por los asesores | Envíos armados desde el chat por los asesores |
| src/lib/paneles/canal.ts:44 [T] | Ventas del flujo de Inventario (caja) | Envíos del flujo de Inventario (caja) |
| src/lib/paneles/canal.ts:47 | Ventas armadas desde el chat (el mostrador…) | Envíos armados desde el chat (el mostrador…) |
| src/lib/paneles-data.ts:143 (arma «No se pudo leer …», «Falta aplicar la migración… (…)» y «… llegó con un formato inesperado», :98-120) | las ventas | los envíos a SAINT |
| A/navegacion.tsx:19 | Ingresos | Enviado |
| A/kpis.tsx:56 (tooltip; prefijo plural en :124) | Estas ventas se reconstruyeron después de enviarse… | Estos envíos se reconstruyeron después de salir… (conservar «se reconstruyeron», lo exige un test) |
| A/kpis.tsx:91, :99 (aria del degradado) | Ventas del período | Envíos del período |
| A/kpis.tsx:137 (aria del sparkline) | Ingresos del período, por tramo | Monto enviado del período, por tramo |
| A/kpis.tsx:155 | Ticket promedio | Promedio por envío (y sub :157 «solo los que tienen monto») |
| A/ingresos.tsx:29 (pastilla), :92-93 (aria armado) | Ingresos / Ingresos por día… | Monto / Monto enviado por día… |
| A/ingresos.tsx:59 (aria), :101 (h2) | Ingresos en el tiempo | Enviado en el tiempo (la otra medida ya es «Envíos en el tiempo») |
| A/ingresos.tsx:169 (title) | …no pudo crear: no cuentan como ventas. | …no pudo crear: no entran en el total. |
| A/ingresos.tsx:181 (title) | Ventas reconstruidas después de enviarse… | Envíos reconstruidos después de salir… |
| A/mensual.tsx:57 (aria), :84 (h2) | Ingresos mes a mes | Enviado mes a mes |
| A/mensual.tsx:74 (aria) | Ingresos por mes de {año}: … | Enviado a SAINT por mes de {año}: … |
| A/unidades.tsx:48 | Unidades vendidas según el precio con que salieron. | Unidades enviadas, según su precio. |
| A/unidades.tsx:91 | Unidades vendidas | Unidades enviadas |
| A/unidades.tsx:93 | Repuestos más vendidos | Repuestos más enviados |
| A/unidades.tsx:99 | Sin repuestos vendidos en este período. | Sin repuestos enviados en este período. |
| A/embudo.tsx:59 | Las ventas en tienda no pasan por una conversación… | Los envíos de tienda no salen de una conversación… |
| A/rendimiento.tsx:145, :180, :182 | Sin ventas en estos días / Metas de venta / Ventas de los últimos 40 días | Salen con la meta (§5); si algo queda, «envíos» |
| S/kpis-equipo.tsx:124 (title) | …la foto de la venta no pudo calcularse… | …la foto del envío no pudo calcularse… |
| S/tarjetas-laterales.tsx:85 [T] | Nadie envió ventas de tienda en este período. | Nadie envió nada de tienda en este período. |

Revisados sin nada más que cambiar: `P/panel-graficos.tsx`, `P/panel-hoja.tsx`, `P/panel-barra-superior.tsx`, `A/calor.tsx`, el resto de `S/` y `src/app/panel/error.tsx`.

**Decisiones del operador**
- **D-1, «en espera de facturar»:** D/kpis.tsx:258, A/kpis.tsx:116, A/ingresos.tsx:99, A/mensual.tsx:82, S/kpis-equipo.tsx:117. Propuesta: «documentos en espera creados». Rompe dashboard-view.test:80, analiticas-view.test:189 y asesores-view.test:300.
- **D-2, vocabulario de compra** («Compraron», «Compradores», «la compra»): en el código significa «tiene un envío a SAINT», así que es casi sinónimo. Propuesta: «Con envío a SAINT» / «Clientes con envío».
  - Lugares: D/kpis.tsx:418, :429; D/hojas.tsx:437, :453, :471; A/kpis.tsx:174, :222; A/embudo.tsx:30-31, :60, :179-199; A/conversion.tsx:69, :181, :188, :194, :212-215; A/datos.ts:194, :216.
  - Rompe dashboard-view.test:89, analiticas-view.test:194 y :331, y el test de la frase en datos.test.ts:131.
- **D-3, menú y h1:** recomiendo no tocar las tres entradas del menú. «Dashboard» a secas junto a «Ventas SAINT» puede no bastar; el h1 «Dashboard: enviado a SAINT» lo aclara.
- **D-4, ancla `#ingresos`:** se ve en la URL (A/navegacion.tsx:19, P/analiticas-view.tsx:142). Es texto técnico; si se cambia, rompe analiticas-view.test:240 y :265 y piso-en-pantalla.test:281, y los enlaces guardados.

## 2. Tests que afirman esos textos (en `P/` salvo indicación)
- «Rendimiento de ventas»: dashboard-view.test.tsx:147, 253, 265, 272, 277, 286, 296, 313, 340, 356, 366, 373, 381, 399, 415, 429, 449; piso-en-pantalla.test.tsx:140; tienda-oculta.test.tsx:119.
- «Ingresos por mes»: dashboard-view.test.tsx:471, 479, 501, 506; piso-en-pantalla.test.tsx:205, 221; tienda-oculta.test.tsx:211.
- «Unidades vendidas»: dashboard-view.test.tsx:84; piso-en-pantalla.test.tsx:75; tienda-oculta.test.tsx:147.
- «La proyección aparece con … días con ventas»: dashboard-view.test.tsx:278; piso-en-pantalla.test.tsx:145 (:152 la niega).
- «cerrarías el día en»: dashboard-view.test.tsx:272; piso-en-pantalla.test.tsx:151. **Falsos verdes** si cambia el verbo, porque solo afirman ausencia: dashboard-view.test:279; piso-en-pantalla.test:146, 159, 166, 172.
- «logrado hoy»: dashboard-view.test.tsx:349 (negativo, otro falso verde).
- «Ticket promedio»: analiticas-view.test.tsx:192, 208; piso-en-pantalla.test.tsx:272.
- Contextos de vista: `src/lib/paneles/canal.test.ts:11-12`; tienda-oculta.test.tsx:275.
- Tooltip «reconstruyeron»: analiticas-view.test.tsx:217 (sigue verde si se conserva el verbo).
- **Sin test que los afirme:** «Dashboard de ventas» en la vista real, «Tablero de ingresos», «Ingresos en el tiempo» (piso:279 es solo el nombre del test), «Ingresos mes a mes», «Repuestos más vendidos», «Más vendido», «Sin ventas en el período», la pestaña «Ingresos», los `aria-label` armados y «las ventas» de paneles-data.
- **Usan el texto pero NO se rompen** (pasan su propia prop): panel-marco.test.tsx:55, 73, 92, 107, 111, 219-241; panel-hoja.test.tsx:23, 54-55; panel-graficos.test.tsx:22, 45, 123, 206; dashboard-view.test.tsx:140; analiticas-view.test.tsx:310.
- **Entrada nueva «Ventas SAINT» en el menú:** rompe los órdenes exactos de `src/components/app-rail.test.tsx:205-215` y `:282-289`, y `src/components/dashboard/dashboard-view.test.tsx:197` y `:209-215`. `getByLabelText("Ventas")` es coincidencia exacta, así que no choca con «Ventas SAINT».

## 3. Parecen candidatos y NO deben cambiar
- «Ventas activas» y derivados («Tipo / Canal / Equipo / Ventana / Antigüedad de la venta activa», «N venta(s) activa(s)»): decisión del operador. P/dashboard-view.tsx:91; D/kpis.tsx:161; D/hojas.tsx:185, 204, 214; A/ventas-activas.tsx:93-136, 206, 229; A/navegacion.tsx:21. `paneles-data.ts:180` dice «las ventas en curso»; opcional igualarlo a «las ventas activas».
- «Enviado a SAINT», «Envíos», «Envíos por persona», «Monto enviado», «En tránsito», «Con error»: ya son correctos.
- «Cerrada», «Por cerrar», «N cierran en menos de 4 h»: hablan de la ventana de WhatsApp. «Agente de IA vendedor» (S/tarjetas-laterales.tsx:32): describe a Seba, no una cifra.
- Claves y tipos (`ingresos`, `ventas`, `PanelVentas`, `panel_ventas`, `ventas_saint`): contrato con la base; renombrarlos exige migración y no se ven.
- Sección `/ventas` (no tocar). **Dónde se confundirá con «Ventas SAINT»:**
  - Menú «Ventas», también `title` del ícono (app-rail.tsx:69), al lado de «Ventas SAINT». Solo el ícono los distingue en el rail: usar otro que no sea `Receipt`.
  - `src/components/sales/sales-view.tsx:221` (h1 «Ventas»), 222, 228 «Ventas del día», 233 «Vendido el día», 290 «Ventas de hoy», 298, 415; `src/app/ventas/error.tsx:48`. Es `deal_status='won'` del CRM.
  - Inicio de la bandeja del asesor: «Ventas hoy» y «Vendido hoy» (`src/components/inbox/agent-home-panel.tsx:98, 104`; RPC `agent_day_summary`, cierres del CRM). Es la colisión más fuerte: un asesor verá dos «vendido hoy» distintos.
  - Control de IA: «venta(s)» por asesor (`agent-control/agent-metrics-row.tsx:89`) y «Acierto contra ventas» (`agent-control/training-panel.tsx:453`; no rastreé contra qué tabla compara). `clientes/clientes-view.tsx:44, 48`: «venta cerrada».
  - Botón «Facturar en SAINT» (`src/components/saint/enviar-a-saint.tsx:134, 144, 146`; modal :112, 139, 235; `src/lib/saint-borradores.ts:173`): crea una ESPERA, no una factura. Está fuera de los paneles, pero choca con reservar «facturado».

## 4. Documentación que repite los nombres
- `docs/GLOSARIO.md`: 49, 160, 161, 319, 321, 323, 325, 430, 444, 446 (40 y 298: menú y raíz; 445: ventas activas, queda).
- `CLAUDE.md`: 3236-3240 (en especial 3239, «Venta = borrador `creado`… no cobrada»: contradice la nueva regla), 3241-3245, 3273-3275; 3276-3277 quedan.
- `docs/paneles-contrato.md`: 1, 16-27 («Venta» = …), 45-72, 90-97, 120, 216-218 (metas).
- `docs/PRODUCCION.md`: 3192, 3237 («editables desde el Dashboard»), 3238, 3267-3270.
- `scripts/sql/README-demo-paneles.md:7`; `scripts/sql/demo-paneles.sql:6, 37, 42`.
- Históricos, recomiendo no reescribir: `docs/entregas/2026-11-15-paneles.md:1, 41, 54, 58-65, 80, 97-107`; `docs/entregas/2026-11-21-paneles-desde-16-11.md:116, 136, 156, 180, 190`.
- Comentarios de código: `src/app/page.tsx:9`, `src/app/panel/page.tsx:19`, `src/app/panel/loading.tsx:3`, `src/app/recorrido/page.tsx:17`, `src/lib/paneles/acceso.ts:2`, `meses.ts:5`, `rendimiento.ts:7`. No encontré una guía de usuario aparte.

## 5. La META diaria
**Origen:** tabla `metas_venta` (`supabase/migrations/20261113020000_metas_venta.sql`; semilla online 2.600, tienda 1.800), leída directo con RLS. **Ninguna RPC `panel_*` la lee.** Lectura `fetchMetasVenta` (`src/lib/paneles-data.ts:188`), parseo `src/lib/paneles/parse.ts:672-690`, escritura `guardarMetaVenta` (`src/lib/mutations.ts:1140`).

**Dónde se pinta o se compara con lo enviado**
- Dashboard: `src/app/panel/page.tsx:6, 70, 90` → P/dashboard-view.tsx:47, 151 → `D/tarjeta-rendimiento.tsx`:
  - Cálculo: 107-114 (meta, %, faltante, cumplida), 129-145 (racha).
  - Edición: 66, 149-260 («Meta del día / online / en tienda (USD)», «Guardar meta», toasts 195 y 199).
  - Pantalla: 292-295 «Meta de ese día», 305-310 anillo, 320-338 (meta diaria, «Faltan», «Meta cumplida», «Sin meta definida»), 353 «llegarías a la meta», 358-378 ritmo, 382-402 racha.
- `D/grafico-ritmo.tsx:31, 53-80, 138, 145`: `meta` es obligatoria y `tarjeta-rendimiento.tsx:358` solo pinta el gráfico si hay meta. Sin meta, el ritmo por hora desaparece salvo que se haga opcional.
- `D/calculos.ts:423` (`HORARIO_SIEMPRE_ABIERTO`, usado por la edición), `:458` (`metaAcumuladaPorHora`). CSS: `D/dashboard.css:265-339, 358-385`.
- Analíticas: `src/app/panel/analiticas/page.tsx:6, 64, 82` → P/analiticas-view.tsx:53, 164-173 → `A/rendimiento.tsx` entero («Cumplimiento de la meta diaria»: calendario, meta, racha, mejor día, cumplidas; enlace a `/panel` en :85-87) → `A/datos.ts:334-440`. Pestaña «Rendimiento»: A/navegacion.tsx:24.
- `src/lib/paneles/rendimiento.ts`: `metaDelDia` :46, `racha` :158, `faltante` :171, `porcentaje` :177. Es lógica pura, reutilizable en «Ventas SAINT».
- Asesores: no usa meta (`src/app/panel/paginas.test.ts:357-359` lo exige).

**Qué queda al quitarla**
- Tarjeta del Dashboard: enviado hoy, proyección y, con `meta` opcional, el ritmo real; en día cerrado, «Próxima apertura».
- `ventasHistoria` sigue haciendo falta (curva). `ventasUltimos40` (`src/lib/paneles/rangos.ts:84, 99`) solo alimenta el calendario: sobra una llamada a `panel_ventas`.
- Analíticas pasa de siete a seis secciones; el calendario entero se muda.

**Ojo para «Ventas SAINT»:** la meta es por canal online/tienda y, con la tienda oculta, «Resumen» usa SOLO la online (`rendimiento.ts:56`, `canalesVisibles()`). Contra lo facturado de toda la tienda, 2.600 no es comparable: hay que decidir si vale 2.600, 4.400 (la suma) u otra cifra. `metas_venta` no admite un canal «total» (solo `online|tienda`).

**Tests de meta que caen o se mudan**
- dashboard-view.test.tsx:250-451; piso-en-pantalla.test.tsx:175-188, 324-392; tienda-oculta.test.tsx:109-133; analiticas-view.test.tsx:265 (lista de secciones), 289 (botón «Rendimiento»), 437-452.
- A/datos.test.ts:229-341; D/calculos.test.ts:186-200; D/grafico-ritmo.test.tsx:31-34; `src/app/panel/paginas.test.ts:43, 56, 118, 402`.
- Siguen válidos si la lógica se reutiliza: `src/lib/paneles/rendimiento.test.ts`, `src/lib/paneles-data.test.ts:154-185`, `src/lib/mutations-config-write.test.ts:245, 307-329`, `supabase/tests/metas_venta.sql` (CI: `.github/workflows/ci.yml:597-600`).

No modifiqué nada ni corrí tests; lo que «se rompe» sale de leer las aserciones.

