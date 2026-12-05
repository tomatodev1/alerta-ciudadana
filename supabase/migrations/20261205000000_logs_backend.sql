-- =====================================================================
-- Logs del Backend (Edge Functions) · Práctica de observabilidad, semana 15
--
-- Cada llamada a una Edge Function deja dos filas (ver supabase/functions/_shared/comun.ts):
--   <funcion>_inicio  y  <funcion>_exitosa | _rechazada | _error
-- request_id: lo genera el navegador (cabecera x-request-id) y también se guarda en
-- eventos_log (categoría 'operacion'), lo que permite seguir una misma operación
-- desde el Frontend hasta el Backend y el SGBD.
-- Nunca se guardan DNI, contraseñas, códigos, correos ni nombres.
-- =====================================================================

create table public.logs_backend (
  id           bigint generated always as identity primary key,
  ocurrido_en  timestamptz not null,
  funcion      text not null check (char_length(funcion) <= 60),
  evento       text not null check (evento ~ '^[a-z_]{2,60}$'),
  nivel        text not null check (nivel in ('info', 'warning', 'error')),
  status       smallint,                      -- HTTP devuelto (null en el evento de inicio)
  duracion_ms  integer,                       -- null en el evento de inicio
  request_id   text check (char_length(request_id) <= 64),
  detalle      jsonb not null default '{}'
               check (jsonb_typeof(detalle) = 'object' and pg_column_size(detalle) <= 2000),
  creado_en    timestamptz not null default now()
);

create index logs_backend_fecha_idx   on public.logs_backend (ocurrido_en desc);
create index logs_backend_request_idx on public.logs_backend (request_id);
create index logs_backend_evento_idx  on public.logs_backend (funcion, evento, ocurrido_en desc);

-- Solo las Edge Functions (service_role) escriben; solo operadores / gestores leen.
alter table public.logs_backend enable row level security;

create policy "central lee logs backend" on public.logs_backend for select to authenticated
  using (public.es_operador());

revoke all on public.logs_backend from anon, authenticated;
grant select on public.logs_backend to authenticated;

-- Eventos del navegador que llaman al Backend (llevan el mismo request_id).
alter type public.categoria_evento add value if not exists 'operacion';

-- Limpieza opcional (ejecutar a mano):
--   delete from public.logs_backend where ocurrido_en < now() - interval '180 days';
