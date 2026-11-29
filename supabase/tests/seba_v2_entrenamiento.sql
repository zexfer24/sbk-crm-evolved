-- ===========================================================================
-- Tablero «Entrenamiento» de Control IA (T4 de «Seba v2 entrena 48 h en la
-- sombra», 29/11/2026, migración 20261129010000_seba_v2_entrenamiento.sql)
--
-- Qué fija:
--   * `public.sombra_entrenamiento(p_desde)` solo la ejecutan supervisor/admin
--     (el asesor recibe 42501, `anon` ni por privilegio ni llamándola) y
--     `authenticated`/`service_role` conservan el EXECUTE.
--   * Agrega los borradores por su revisión automática (`contexto.autorrevision`):
--       - por_hora: borradores de búsqueda (veredicto distinto de no_aplica) y su
--         reparto limpio/dudoso/falla, por hora;
--       - por_regla: los hallazgos desplegados, por (regla, tipo);
--       - ultimos: los 50 más recientes con veredicto falla o dudoso, con sus reglas;
--       - fallas_at: la fecha de TODOS los borradores en falla, para que el
--         cliente calcule la ventana;
--       - humanas: las revisiones de supervisor sobre borradores de búsqueda.
--     Un borrador sin la clave `autorrevision` (anterior a T3), con un
--     `autorrevision` que no es un objeto o con hallazgos que no son un arreglo
--     NO rompe el agregado: los dos primeros no cuentan, el tercero cuenta sin
--     reglas.
--   * `corridas` trae la ÚLTIMA fila de cada tipo de `seba_entrenamiento_corridas`.
--   * `seba_entrenamiento_corridas` no se lee ni se escribe con `authenticated`:
--     da error de permiso, no 0 filas.
--   * Las columnas nuevas de `agent_settings` las cambia un supervisor, no un
--     asesor (la política `agent_settings_update` ya lo exige).
--
-- La RPC acota `p_desde` a 7 días atrás, así que las fechas son relativas a
-- `now()` (constante dentro de la transacción) y NO pueden estar lejos como en
-- los otros tests de sombra. Para que los conteos sean exactos el test borra
-- primero los borradores reales de los últimos 8 días -- todo dentro de la
-- transacción, que termina en `rollback`.
-- ===========================================================================

begin;

create temporary table _errores (msg text) on commit drop;
grant insert on _errores to anon, authenticated, service_role;

create temporary table _res (k text primary key, v jsonb) on commit drop;
grant insert, select on _res to authenticated;

-- t0 = la hora en punto de hace tres horas. Todos los borradores se siembran
-- respecto a ella para que no crucen una frontera de hora por accidente.
create temporary table _t (t0 timestamptz) on commit drop;
grant select on _t to authenticated;
insert into _t select date_trunc('hour', now()) - interval '3 hours';

create or replace function pg_temp.probar(q text) returns text
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return 'filas=' || n;
exception when others then
  return 'error ' || sqlstate || ': ' || sqlerrm;
end $$;

create or replace function pg_temp.esperar(etiqueta text, q text, patron text) returns void
language plpgsql as $$
declare
  r text;
begin
  r := pg_temp.probar(q);
  if r !~ patron then
    insert into _errores(msg) values (format('%s: se esperaba /%s/ y salió "%s".', etiqueta, patron, r));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Preparación como postgres (sin RLS)
-- ---------------------------------------------------------------------------
delete from public.agent_shadow_drafts where created_at >= now() - interval '8 days';
delete from public.seba_entrenamiento_corridas;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('5e5e0000-0000-0000-0000-0000000000a1', 'asesor-entrena@sbk.test', jsonb_build_object('display_name', 'Asesor entrena'), '{}'::jsonb),
  ('5e5e0000-0000-0000-0000-0000000000a2', 'super-entrena@sbk.test',  jsonb_build_object('display_name', 'Supervisor entrena'), '{"role":"supervisor"}'::jsonb);

insert into public.whatsapp_channels (id, label, phone_number) values
  ('5e5e0000-1000-0000-0000-000000000001', 'Canal entrena', '+580000009700');
insert into public.contacts (id, phone_number) values
  ('5e5e0000-2000-0000-0000-000000000001', '+580000009701');
insert into public.conversations (id, contact_id, whatsapp_channel_id) values
  ('5e5e0000-3000-0000-0000-000000000001', '5e5e0000-2000-0000-0000-000000000001', '5e5e0000-1000-0000-0000-000000000001');

-- Borradores (p_desde = t0):
--   d1  t0+10m   limpio
--   d2  t0+20m   dudoso   (precio_sin_fuente)
--   d9  t0+30m   dudoso   (precio_sin_fuente)
--   d3  t0+70m   falla    (precio_sin_fuente + producto_no_cotizado)
--   d4  t0+80m   no_aplica
--   d5  t0+90m   contexto sin la clave `autorrevision` (anterior a T3)
--   d6  t0+100m  `autorrevision` es un texto, no un objeto
--   d7  t0+110m  falla con `hallazgos` que no es un arreglo (cuenta, sin reglas)
--   d8  t0-2h    falla, ANTES de p_desde (no entra)
insert into public.agent_shadow_drafts
  (id, conversation_id, modo, rafaga, mensajes, herramientas, escalaria, guardas, contexto, model, created_at)
select
  v.id, '5e5e0000-3000-0000-0000-000000000001', 'sombra', '["a"]'::jsonb,
  '[{"orden":1,"tipo":"texto","texto":"x","origen":"modelo"}]'::jsonb, '["buscarRepuesto"]'::jsonb,
  false, '[]'::jsonb, v.contexto, 'prueba/modelo-entrena', (select t0 from _t) + v.desfase
from (values
  ('5e5e0000-5000-0000-0000-000000000001'::uuid, interval '10 minutes',
    '{"autorrevision":{"v":1,"veredicto":"limpio","hallazgos":[]}}'::jsonb),
  ('5e5e0000-5000-0000-0000-000000000002'::uuid, interval '20 minutes',
    '{"autorrevision":{"v":1,"veredicto":"dudoso","hallazgos":[{"regla":"precio_sin_fuente","tipo":"dudoso","detalle":"x"}]}}'::jsonb),
  ('5e5e0000-5000-0000-0000-000000000009'::uuid, interval '30 minutes',
    '{"autorrevision":{"v":1,"veredicto":"dudoso","hallazgos":[{"regla":"precio_sin_fuente","tipo":"dudoso","detalle":"y"}]}}'::jsonb),
  ('5e5e0000-5000-0000-0000-000000000003'::uuid, interval '70 minutes',
    '{"autorrevision":{"v":1,"veredicto":"falla","hallazgos":[{"regla":"precio_sin_fuente","tipo":"falla","detalle":"x"},{"regla":"producto_no_cotizado","tipo":"falla","detalle":"x"}]}}'::jsonb),
  ('5e5e0000-5000-0000-0000-000000000004'::uuid, interval '80 minutes',
    '{"autorrevision":{"v":1,"veredicto":"no_aplica","hallazgos":[]}}'::jsonb),
  ('5e5e0000-5000-0000-0000-000000000005'::uuid, interval '90 minutes',
    '{}'::jsonb),
  ('5e5e0000-5000-0000-0000-000000000006'::uuid, interval '100 minutes',
    '{"autorrevision":"raro"}'::jsonb),
  ('5e5e0000-5000-0000-0000-000000000007'::uuid, interval '110 minutes',
    '{"autorrevision":{"v":1,"veredicto":"falla","hallazgos":"no es un arreglo"}}'::jsonb),
  ('5e5e0000-5000-0000-0000-000000000008'::uuid, interval '-2 hours',
    '{"autorrevision":{"v":1,"veredicto":"falla","hallazgos":[]}}'::jsonb)
) as v(id, desfase, contexto);

-- Revisiones humanas: solo cuentan las de borradores de BÚSQUEDA dentro del rango.
--   d1 (limpio)     -> entra
--   d3 (falla)      -> entra
--   d4 (no_aplica)  -> no entra
--   d5 (sin clave)  -> no entra
--   d8 (antes)      -> no entra
insert into public.shadow_reviews (draft_id, veredicto, error_tipo, correccion, reviewed_by) values
  ('5e5e0000-5000-0000-0000-000000000001', 'igual', null,     'x', '5e5e0000-0000-0000-0000-0000000000a2'),
  ('5e5e0000-5000-0000-0000-000000000003', 'no',    'precio', 'x', '5e5e0000-0000-0000-0000-0000000000a2'),
  ('5e5e0000-5000-0000-0000-000000000004', 'igual', null,     'x', '5e5e0000-0000-0000-0000-0000000000a2'),
  ('5e5e0000-5000-0000-0000-000000000005', 'igual', null,     'x', '5e5e0000-0000-0000-0000-0000000000a2'),
  ('5e5e0000-5000-0000-0000-000000000008', 'no',    'tono',   'x', '5e5e0000-0000-0000-0000-0000000000a2');

-- Dos corridas de cada tipo; la RPC trae solo la última (id con el prefijo del
-- tipo en el resumen para reconocerla).
insert into public.seba_entrenamiento_corridas (tipo, created_at, resumen, costo_usd) values
  ('reproduccion',  (select t0 from _t) - interval '2 hours', '{"marca":"repro-vieja"}',  0.10),
  ('reproduccion',  (select t0 from _t) + interval '1 hour',  '{"marca":"repro-nueva"}',  0.25),
  ('autorrevision', (select t0 from _t) + interval '30 minutes', '{"marca":"auto-unica"}', null);

-- Inicio y reinicios del entrenamiento.
update public.agent_settings
   set entrenamiento_inicio = (select t0 from _t),
       entrenamiento_reinicios = array[(select t0 from _t) + interval '5 minutes'];

-- ---------------------------------------------------------------------------
-- Caso a · quién la puede ejecutar
-- ---------------------------------------------------------------------------
do $$
begin
  if has_function_privilege('anon', 'public.sombra_entrenamiento(timestamptz)', 'execute') then
    insert into _errores(msg) values ('a: anon tiene EXECUTE sobre sombra_entrenamiento.');
  end if;
  if not has_function_privilege('authenticated', 'public.sombra_entrenamiento(timestamptz)', 'execute') then
    insert into _errores(msg) values ('a: authenticated no tiene EXECUTE sobre sombra_entrenamiento (la llama el navegador).');
  end if;
  if not has_function_privilege('service_role', 'public.sombra_entrenamiento(timestamptz)', 'execute') then
    insert into _errores(msg) values ('a: service_role no tiene EXECUTE sobre sombra_entrenamiento.');
  end if;
end $$;

set local role anon;
select pg_temp.esperar('a: anon llamándola',
  $q$select public.sombra_entrenamiento(now() - interval '1 day')$q$,
  '^error 42501');
reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = '5e5e0000-0000-0000-0000-0000000000a1';
select pg_temp.esperar('b: un asesor corriente recibe 42501',
  $q$select public.sombra_entrenamiento(now() - interval '1 day')$q$,
  '^error 42501');
-- El asesor tampoco puede mover el inicio del entrenamiento (RLS de agent_settings:
-- el UPDATE afecta 0 filas, sin error).
select pg_temp.esperar('b: un asesor no cambia entrenamiento_inicio',
  $q$update public.agent_settings set entrenamiento_inicio = now()$q$,
  '^filas=0$');

set local "request.jwt.claim.sub" = '5e5e0000-0000-0000-0000-0000000000a2';
select pg_temp.esperar('b: un supervisor sí cambia entrenamiento_inicio',
  $q$update public.agent_settings set entrenamiento_inicio = (select t0 from _t)$q$,
  '^filas=1$');

-- El supervisor recibe el jsonb.
insert into _res select 'uno', public.sombra_entrenamiento((select t0 from _t));
reset role;

-- ---------------------------------------------------------------------------
-- Caso c · los agregados exactos
-- ---------------------------------------------------------------------------
do $$
declare
  v jsonb := (select r.v from _res r where r.k = 'uno');
  t0 timestamptz := (select _t.t0 from _t);
  filas jsonb;
begin
  if v is null then
    insert into _errores(msg) values ('c: el supervisor no recibió el jsonb.');
    return;
  end if;

  -- inicio y reinicios
  if (v ->> 'inicio')::timestamptz is distinct from t0 then
    insert into _errores(msg) values (format('c: inicio debía ser %s y fue %s.', t0, v ->> 'inicio'));
  end if;
  if jsonb_typeof(v -> 'reinicios') <> 'array' or jsonb_array_length(v -> 'reinicios') <> 1
     or (v -> 'reinicios' ->> 0)::timestamptz is distinct from t0 + interval '5 minutes' then
    insert into _errores(msg) values (format('c: reinicios incorrectos: %s.', v -> 'reinicios'));
  end if;

  -- por_hora: hora t0 -> d1 (limpio) + d2 y d9 (dudoso); hora t0+1h -> d3 y d7 (falla),
  -- d4 es no_aplica (no cuenta como búsqueda). d5 y d6 no traen revisión válida.
  filas := v -> 'por_hora';
  if jsonb_array_length(filas) <> 2 then
    insert into _errores(msg) values (format('c: por_hora debía tener 2 horas y trae %s: %s.', jsonb_array_length(filas), filas));
  else
    if (filas -> 0 ->> 'hora')::timestamptz is distinct from t0
       or (filas -> 0 ->> 'busqueda')::int <> 3 or (filas -> 0 ->> 'limpio')::int <> 1
       or (filas -> 0 ->> 'dudoso')::int <> 2 or (filas -> 0 ->> 'falla')::int <> 0 then
      insert into _errores(msg) values (format('c: por_hora[0] incorrecta: %s.', filas -> 0));
    end if;
    if (filas -> 1 ->> 'hora')::timestamptz is distinct from t0 + interval '1 hour'
       or (filas -> 1 ->> 'busqueda')::int <> 2 or (filas -> 1 ->> 'limpio')::int <> 0
       or (filas -> 1 ->> 'dudoso')::int <> 0 or (filas -> 1 ->> 'falla')::int <> 2 then
      insert into _errores(msg) values (format('c: por_hora[1] incorrecta: %s.', filas -> 1));
    end if;
  end if;

  -- por_regla: más frecuente primero, luego regla y tipo.
  filas := v -> 'por_regla';
  if filas is distinct from '[
      {"regla":"precio_sin_fuente","tipo":"dudoso","n":2},
      {"regla":"precio_sin_fuente","tipo":"falla","n":1},
      {"regla":"producto_no_cotizado","tipo":"falla","n":1}]'::jsonb then
    insert into _errores(msg) values (format('c: por_regla incorrecta: %s.', filas));
  end if;

  -- ultimos: falla/dudoso, el más reciente primero (d7, d3, d9, d2).
  filas := v -> 'ultimos';
  if jsonb_array_length(filas) <> 4 then
    insert into _errores(msg) values (format('c: ultimos debía traer 4 y trae %s.', jsonb_array_length(filas)));
  else
    if (select array_agg(e ->> 'id' order by ord) from jsonb_array_elements(filas) with ordinality as t(e, ord))
         is distinct from array['5e5e0000-5000-0000-0000-000000000007', '5e5e0000-5000-0000-0000-000000000003',
                                '5e5e0000-5000-0000-0000-000000000009', '5e5e0000-5000-0000-0000-000000000002'] then
      insert into _errores(msg) values (format('c: orden de ultimos incorrecto: %s.', (select array_agg(e ->> 'id') from jsonb_array_elements(filas) e)));
    end if;
    if filas -> 0 ->> 'veredicto' <> 'falla' or filas -> 0 -> 'reglas' <> '[]'::jsonb then
      insert into _errores(msg) values (format('c: d7 (hallazgos que no es un arreglo) debía ser falla sin reglas: %s.', filas -> 0));
    end if;
    if filas -> 1 -> 'reglas' <> '["precio_sin_fuente","producto_no_cotizado"]'::jsonb then
      insert into _errores(msg) values (format('c: d3 debía traer sus dos reglas ordenadas: %s.', filas -> 1));
    end if;
    if filas -> 2 ->> 'veredicto' <> 'dudoso' or filas -> 2 -> 'reglas' <> '["precio_sin_fuente"]'::jsonb
       or filas -> 2 ->> 'conversation_id' <> '5e5e0000-3000-0000-0000-000000000001'
       or (filas -> 2 ->> 'created_at')::timestamptz is distinct from t0 + interval '30 minutes' then
      insert into _errores(msg) values (format('c: d9 incorrecto en ultimos: %s.', filas -> 2));
    end if;
  end if;

  -- fallas_at: TODAS las fallas desde p_desde (d3 y d7), de la más vieja a la más nueva.
  filas := v -> 'fallas_at';
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) <> 2
     or (filas ->> 0)::timestamptz is distinct from t0 + interval '70 minutes'
     or (filas ->> 1)::timestamptz is distinct from t0 + interval '110 minutes' then
    insert into _errores(msg) values (format('c: fallas_at incorrecto: %s.', filas));
  end if;

  -- humanas: solo d1 y d3 (borradores de búsqueda dentro del rango).
  filas := v -> 'humanas';
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) <> 2 then
    insert into _errores(msg) values (format('c: humanas debía traer 2 revisiones y trae %s.', filas));
  else
    if not exists (select 1 from jsonb_array_elements(filas) e
                    where e ->> 'draft_id' = '5e5e0000-5000-0000-0000-000000000001'
                      and e ->> 'veredicto' = 'igual' and jsonb_typeof(e -> 'error_tipo') = 'null'
                      and (e ->> 'draft_created_at')::timestamptz = t0 + interval '10 minutes'
                      and e ? 'reviewed_at') then
      insert into _errores(msg) values (format('c: falta la revisión humana de d1 o está mal: %s.', filas));
    end if;
    if not exists (select 1 from jsonb_array_elements(filas) e
                    where e ->> 'draft_id' = '5e5e0000-5000-0000-0000-000000000003'
                      and e ->> 'veredicto' = 'no' and e ->> 'error_tipo' = 'precio') then
      insert into _errores(msg) values (format('c: falta la revisión humana de d3 o está mal: %s.', filas));
    end if;
  end if;

  -- corridas: la última de cada tipo.
  filas := v -> 'corridas';
  if jsonb_typeof(filas) <> 'array' or jsonb_array_length(filas) <> 2 then
    insert into _errores(msg) values (format('c: corridas debía traer una por tipo (2) y trae %s.', filas));
  else
    if not exists (select 1 from jsonb_array_elements(filas) e
                    where e ->> 'tipo' = 'reproduccion' and e -> 'resumen' ->> 'marca' = 'repro-nueva'
                      and (e ->> 'costo_usd')::numeric = 0.25) then
      insert into _errores(msg) values (format('c: la corrida de reproduccion debía ser la más reciente: %s.', filas));
    end if;
    if not exists (select 1 from jsonb_array_elements(filas) e
                    where e ->> 'tipo' = 'autorrevision' and e -> 'resumen' ->> 'marca' = 'auto-unica'
                      and jsonb_typeof(e -> 'costo_usd') = 'null') then
      insert into _errores(msg) values (format('c: la corrida de autorrevision incorrecta: %s.', filas));
    end if;
  end if;

  -- gasto y tope.
  if jsonb_typeof(v -> 'gasto_hoy') <> 'number' or jsonb_typeof(v -> 'tope_diario') <> 'number' then
    insert into _errores(msg) values (format('c: gasto_hoy y tope_diario debían ser números: %s / %s.', v -> 'gasto_hoy', v -> 'tope_diario'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Caso d · el tope de 50 en `ultimos` y el corte de 7 días
-- ---------------------------------------------------------------------------
insert into public.agent_shadow_drafts
  (id, conversation_id, modo, rafaga, mensajes, herramientas, escalaria, guardas, contexto, model, created_at)
select
  gen_random_uuid(), '5e5e0000-3000-0000-0000-000000000001', 'sombra', '["a"]'::jsonb,
  '[{"orden":1,"tipo":"texto","texto":"x","origen":"modelo"}]'::jsonb, '[]'::jsonb,
  false, '[]'::jsonb,
  '{"autorrevision":{"v":1,"veredicto":"dudoso","hallazgos":[]}}'::jsonb,
  'prueba/modelo-entrena', (select t0 from _t) + interval '150 minutes' + g * interval '1 second'
from generate_series(1, 55) g;

-- Un borrador de hace 10 días: aunque se pida desde hace 30, la RPC corta a 7.
insert into public.agent_shadow_drafts
  (id, conversation_id, modo, rafaga, mensajes, herramientas, escalaria, guardas, contexto, model, created_at)
values ('5e5e0000-5000-0000-0000-000000000010', '5e5e0000-3000-0000-0000-000000000001', 'sombra', '["a"]',
  '[{"orden":1,"tipo":"texto","texto":"x","origen":"modelo"}]', '[]', false, '[]',
  '{"autorrevision":{"v":1,"veredicto":"falla","hallazgos":[]}}', 'prueba/modelo-entrena', now() - interval '10 days');

set local role authenticated;
set local "request.jwt.claim.sub" = '5e5e0000-0000-0000-0000-0000000000a2';
insert into _res select 'dos', public.sombra_entrenamiento(now() - interval '30 days');
reset role;

do $$
declare
  v jsonb := (select r.v from _res r where r.k = 'dos');
  t0 timestamptz := (select _t.t0 from _t);
begin
  if jsonb_array_length(v -> 'ultimos') <> 50 then
    insert into _errores(msg) values (format('d: ultimos debía acotarse a 50 y trae %s.', jsonb_array_length(v -> 'ultimos')));
  elsif (v -> 'ultimos' -> 0 ->> 'created_at')::timestamptz is distinct from t0 + interval '150 minutes' + interval '55 seconds' then
    insert into _errores(msg) values (format('d: el primero de ultimos debía ser el más reciente: %s.', v -> 'ultimos' -> 0));
  end if;
  -- El de hace 10 días queda fuera del corte de 7 días: fallas_at sigue con d3, d7
  -- y d8 (t0-2h, ahora dentro de un rango que empieza hace 7 días).
  if jsonb_array_length(v -> 'fallas_at') <> 3 then
    insert into _errores(msg) values (format('d: fallas_at debía tener 3 (d8, d3, d7; no el de hace 10 días) y tiene %s.', v -> 'fallas_at'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Caso e · seba_entrenamiento_corridas no se toca con authenticated ni anon
-- ---------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claim.sub" = '5e5e0000-0000-0000-0000-0000000000a2';
select pg_temp.esperar('e: authenticated no lee las corridas (error de permiso, no 0 filas)',
  $q$select * from public.seba_entrenamiento_corridas$q$, '^error 42501');
select pg_temp.esperar('e: authenticated no escribe las corridas',
  $q$insert into public.seba_entrenamiento_corridas (tipo, resumen) values ('reproduccion', '{}')$q$, '^error 42501');
reset role;

set local role anon;
select pg_temp.esperar('e: anon no lee las corridas',
  $q$select * from public.seba_entrenamiento_corridas$q$, '^error 42501');
reset role;

set local role service_role;
select pg_temp.esperar('e: service_role sí escribe las corridas',
  $q$insert into public.seba_entrenamiento_corridas (tipo, resumen, costo_usd) values ('autorrevision', '{"ok":true}', 0.01)$q$, '^filas=1$');
select pg_temp.esperar('e: service_role sí lee las corridas',
  $q$select * from public.seba_entrenamiento_corridas$q$, '^filas=[1-9]');
-- Los CHECK: tipo desconocido y resumen que no es un objeto.
select pg_temp.esperar('e: un tipo desconocido se rechaza',
  $q$insert into public.seba_entrenamiento_corridas (tipo, resumen) values ('otro', '{}')$q$, '^error 23514');
select pg_temp.esperar('e: un resumen que no es objeto se rechaza',
  $q$insert into public.seba_entrenamiento_corridas (tipo, resumen) values ('reproduccion', '[]')$q$, '^error 23514');
reset role;

-- ---------------------------------------------------------------------------
-- Resultado
-- ---------------------------------------------------------------------------
do $$
declare
  fallas text;
begin
  select string_agg(msg, E'\n  - ') into fallas from _errores;
  if fallas is not null then
    raise exception E'seba_v2_entrenamiento.sql: fallas:\n  - %', fallas;
  end if;
  raise notice 'seba_v2_entrenamiento.sql: todos los casos pasan.';
end $$;

rollback;
