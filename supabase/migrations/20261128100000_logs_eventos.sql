-- =====================================================================
-- Logs de eventos del frontend
--  · pagina    → cada pantalla que abre el usuario (visita)
--  · sesion    → inicio de sesión, inicio fallido y cierre de sesión
--  · dashboard → acceso, filtros, detalle de alertas y salida del dashboard
-- El frontend (src/lib/logs.ts) guarda los eventos en una cola local y los
-- envía en lotes con registrar_eventos(); si no hay conexión se envían después.
-- Cada evento trae un id generado en el navegador para no duplicarlo si se reenvía.
-- Nunca se guardan contraseñas, DNI ni correos escritos en el login.
-- =====================================================================

create type public.categoria_evento as enum ('pagina', 'sesion', 'dashboard');

create table public.eventos_log (
  id           uuid primary key,                           -- lo genera el navegador
  categoria    public.categoria_evento not null,
  evento       text not null check (evento ~ '^[a-z_]{2,40}$'),
  ruta         text check (char_length(ruta) <= 200),     -- solo la ruta, sin ?query ni #hash
  detalle      jsonb not null default '{}'
               check (jsonb_typeof(detalle) = 'object' and pg_column_size(detalle) <= 2000),
  usuario_id   uuid references auth.users (id) on delete set null,  -- null = visitante sin sesión
  sesion_id    uuid,                                        -- una visita (pestaña) del navegador
  dispositivo  text check (dispositivo in ('movil', 'tablet', 'escritorio')),
  navegador    text check (char_length(navegador) <= 300),
  ocurrido_en  timestamptz not null,                        -- hora del navegador
  creado_en    timestamptz not null default now(),          -- hora en que llegó al servidor
  constraint ocurrido_valido check (ocurrido_en between creado_en - interval '7 days'
                                                    and creado_en + interval '5 minutes')
);

create index eventos_log_fecha_idx   on public.eventos_log (ocurrido_en desc);
create index eventos_log_usuario_idx on public.eventos_log (usuario_id, ocurrido_en desc);
create index eventos_log_evento_idx  on public.eventos_log (categoria, evento, ocurrido_en desc);

-- ---------------------------------------------------------------------
-- Seguridad
--  · La app no escribe en la tabla directamente: usa registrar_eventos().
--  · Cualquiera (también sin sesión, p. ej. un login fallido) puede registrar
--    eventos, pero solo a su nombre: usuario_id debe ser el suyo o null.
--  · Solo la Central / gestores (operador o admin) pueden leerlos.
--  · Nadie puede editar ni borrar desde la app (los logs no se alteran).
-- ---------------------------------------------------------------------
alter table public.eventos_log enable row level security;

create policy "central lee eventos" on public.eventos_log for select to authenticated
  using (public.es_operador());

revoke all on public.eventos_log from anon, authenticated;
grant select on public.eventos_log to authenticated;

-- Registra un lote de eventos (máx. 50). Devuelve cuántos se guardaron.
--  · Los eventos repetidos (mismo id, reenvío tras perder la conexión) se ignoran.
--  · Si un evento trae el usuario de otra persona se descarta.
--  · Un evento inválido (fecha fuera de rango, texto muy largo…) se descarta sin
--    afectar al resto del lote.
create or replace function public.registrar_eventos(p_eventos jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_ev      jsonb;
  v_usuario uuid;
  v_total   integer := 0;
begin
  if jsonb_typeof(p_eventos) <> 'array' then
    raise exception 'Se esperaba una lista de eventos';
  end if;
  if jsonb_array_length(p_eventos) > 50 then
    raise exception 'Máximo 50 eventos por envío';
  end if;

  for v_ev in select * from jsonb_array_elements(p_eventos) loop
    begin
      v_usuario := nullif(v_ev ->> 'usuario_id', '')::uuid;
      if v_usuario is not null and v_usuario is distinct from auth.uid() then
        continue;
      end if;
      insert into public.eventos_log (id, categoria, evento, ruta, detalle, usuario_id,
                                      sesion_id, dispositivo, navegador, ocurrido_en)
      values ((v_ev ->> 'id')::uuid,
              (v_ev ->> 'categoria')::public.categoria_evento,
              v_ev ->> 'evento',
              v_ev ->> 'ruta',
              coalesce(v_ev -> 'detalle', '{}'::jsonb),
              v_usuario,
              nullif(v_ev ->> 'sesion_id', '')::uuid,
              v_ev ->> 'dispositivo',
              left(v_ev ->> 'navegador', 300),
              coalesce((v_ev ->> 'ocurrido_en')::timestamptz, now()))
      on conflict (id) do nothing;
      if found then v_total := v_total + 1; end if;
    exception when others then
      null;   -- evento inválido: se descarta solo ese
    end;
  end loop;
  return v_total;
end $$;

revoke execute on function public.registrar_eventos(jsonb) from public;
grant  execute on function public.registrar_eventos(jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Vista para consultar los logs con el nombre y rol del usuario (hora de Lima)
-- security_invoker: respeta el RLS de quien consulta.
-- ---------------------------------------------------------------------
create view public.vista_eventos_log with (security_invoker = true) as
select e.ocurrido_en at time zone 'America/Lima' as fecha_lima,
       e.categoria,
       e.evento,
       e.ruta,
       coalesce(p.nombres || ' ' || p.apellidos, case when e.usuario_id is null then 'Visitante' else 'Sin perfil' end) as usuario,
       p.rol,
       e.detalle,
       e.dispositivo,
       e.sesion_id,
       e.usuario_id
from public.eventos_log e
left join public.perfiles p on p.id = e.usuario_id;

revoke all on public.vista_eventos_log from anon;
grant select on public.vista_eventos_log to authenticated;

-- Limpieza opcional de logs antiguos (ejecutar a mano en el SQL Editor):
--   delete from public.eventos_log where ocurrido_en < now() - interval '180 days';
