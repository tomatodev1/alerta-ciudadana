-- =====================================================================
-- Semana 15 · Evidencias de LOG (copiar cada bloque donde se indica)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 2. SERVIDOR · Supabase → Logs → Logs Explorer (fuente: edge_logs)
--    Es el Access LOG del API Gateway: toda solicitud HTTP a /rest, /auth, /functions.
-- ---------------------------------------------------------------------
-- 2a) Access LOG: 5 solicitudes HTTP reales
select
  datetime(timestamp) as fecha_utc,
  request.method      as metodo,
  request.path        as ruta,
  response.status_code as estado
from edge_logs
  cross join unnest(metadata) as m
  cross join unnest(m.request) as request
  cross join unnest(m.response) as response
order by timestamp desc
limit 5;

-- 2b) Error LOG: solicitudes con estado 4xx / 5xx (p. ej. el 401 del login con DNI)
select
  datetime(timestamp) as fecha_utc,
  request.method      as metodo,
  request.path        as ruta,
  response.status_code as estado
from edge_logs
  cross join unnest(metadata) as m
  cross join unnest(m.request) as request
  cross join unnest(m.response) as response
where response.status_code >= 400
order by timestamp desc
limit 5;

-- 2c) Exportación para el dashboard de observabilidad (botón "Importar Access LOG"):
--     ejecutar y usar "Download CSV" / Export del Logs Explorer.
select
  datetime(timestamp) as fecha_utc,
  request.method      as metodo,
  request.path        as ruta,
  response.status_code as estado
from edge_logs
  cross join unnest(metadata) as m
  cross join unnest(m.request) as request
  cross join unnest(m.response) as response
order by timestamp desc
limit 1000;

-- ---------------------------------------------------------------------
-- 4. SGBD
-- ---------------------------------------------------------------------
-- 4a) Motor y versión · SQL Editor
select version();

-- 4b) Error controlado (solo desarrollo) · SQL Editor
select 1/0;   -- genera "ERROR: division by zero" en el LOG nativo

-- 4c) LOG nativo de PostgreSQL · Logs Explorer (fuente: postgres_logs)
select
  datetime(timestamp)   as fecha_utc,
  parsed.error_severity as severidad,
  event_message         as mensaje
from postgres_logs
  cross join unnest(metadata) as m
  cross join unnest(m.parsed) as parsed
where parsed.error_severity in ('ERROR', 'FATAL', 'WARNING')
order by timestamp desc
limit 5;

-- 4d) Actividad registrada por el SGBD (pg_stat_statements) · SQL Editor
--     Muestra el INSERT que hacen las Edge Functions en logs_backend (P06).
select calls as llamadas, round(mean_exec_time::numeric, 2) as ms_promedio, left(query, 90) as consulta
from pg_stat_statements
where query ilike '%logs_backend%' or query ilike '%eventos_log%'
order by calls desc
limit 5;

-- ---------------------------------------------------------------------
-- 1 y 3. FRONTEND y BACKEND (repositorio propio) · SQL Editor
-- ---------------------------------------------------------------------
select ocurrido_en, categoria, evento, detalle
from eventos_log order by ocurrido_en desc limit 5;

select ocurrido_en, funcion, evento, status, duracion_ms, request_id
from logs_backend order by id desc limit 5;

-- 5. Correlación Frontend ↔ Backend por request_id (requiere frontend nuevo: localhost o Vercel tras el push)
select 'frontend' as source, ocurrido_en, evento as event, detalle->>'status' as status, detalle->>'request_id' as request_id
from eventos_log where categoria = 'operacion'
union all
select 'backend', ocurrido_en, evento, status::text, request_id from logs_backend
order by ocurrido_en desc limit 6;
