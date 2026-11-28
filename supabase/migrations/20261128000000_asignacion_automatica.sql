-- =====================================================================
-- Nuevos requerimientos · Asignación automática y disponibilidad de patrulleros
--  1. Al crear una alerta se asigna sola la unidad DISPONIBLE más cercana que
--     esté dentro de un radio (configurable) alrededor de la ubicación de la alerta.
--     Si no hay ninguna, la alerta queda "No atendida" y se asigna en cuanto
--     un patrullero del radio quede disponible.
--  2. El patrullero tiene 2 estados para el operador: Disponible / No disponible.
--     En la base: 'disponible' = Disponible; 'en_ruta', 'en_atencion' y
--     'fuera_de_servicio' = No disponible. Solo una unidad disponible puede
--     atender (ya lo valida validar_cambio_alerta).
--  3. Efectivos policiales: la tripulación de cada unidad (efectivos) y quiénes
--     atendieron cada alerta (alerta_efectivos), para el dashboard.
--     Datos simulados: supabase/datos-demo/04_efectivos_demo.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Configuración de la asignación automática (una sola fila)
-- ---------------------------------------------------------------------
create table public.configuracion (
  id                    boolean primary key default true check (id),
  asignacion_automatica boolean     not null default true,
  radio_asignacion_m    integer     not null default 3000 check (radio_asignacion_m between 100 and 50000),
  actualizado_en        timestamptz not null default now()
);
insert into public.configuracion default values;

alter table public.configuracion enable row level security;
create policy "leer configuracion" on public.configuracion for select to authenticated using (true);
create policy "central cambia configuracion" on public.configuracion for update
  using (public.es_operador()) with check (public.es_operador());
revoke update on public.configuracion from authenticated;
grant  update (asignacion_automatica, radio_asignacion_m) on public.configuracion to authenticated;

create trigger configuracion_actualizado before update on public.configuracion
  for each row execute function public.tocar_actualizado();

-- ---------------------------------------------------------------------
-- 2. Asignar automáticamente una alerta a la unidad disponible más cercana del radio
--    Devuelve el id de la unidad asignada o null si no había ninguna.
-- ---------------------------------------------------------------------
create or replace function public.asignar_unidad_automatica(p_alerta uuid)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare
  v_cfg    public.configuracion;
  v_alerta public.alertas;
  v_unidad bigint;
begin
  select * into v_cfg from public.configuracion where id;
  if not coalesce(v_cfg.asignacion_automatica, false) then return null; end if;

  select * into v_alerta from public.alertas where id = p_alerta for update;
  if not found or v_alerta.unidad_id is not null
     or v_alerta.estado not in ('enviada', 'recibida', 'en_evaluacion') then
    return null;
  end if;

  -- skip locked: si dos alertas llegan a la vez no se llevan la misma unidad.
  select u.id into v_unidad
  from public.unidades u
  where u.estado = 'disponible' and u.ubicacion is not null
    and st_dwithin(u.ubicacion, v_alerta.ubicacion, v_cfg.radio_asignacion_m)
  order by st_distance(u.ubicacion, v_alerta.ubicacion)
  limit 1
  for update of u skip locked;

  if v_unidad is null then return null; end if;

  -- Marca (solo en esta transacción) que el cambio lo hizo el sistema y no un operador.
  perform set_config('ac.asignacion_automatica', 'si', true);
  update public.alertas set unidad_id = v_unidad, estado = 'en_atencion' where id = p_alerta;
  perform set_config('ac.asignacion_automatica', '', true);
  return v_unidad;
end $$;

-- Reintenta con las alertas abiertas sin unidad (más urgentes y más antiguas primero).
-- Solo las de las últimas 24 horas: una alerta más antigua ya no es una emergencia en curso.
create or replace function public.asignar_alertas_pendientes()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid;
  v_total integer := 0;
begin
  for v_id in
    select a.id from public.alertas a
    join public.tipos_incidente t on t.id = a.tipo_id
    where a.unidad_id is null
      and a.estado in ('enviada', 'recibida', 'en_evaluacion')
      and a.recibida_en > now() - interval '24 hours'
    order by t.prioridad, a.recibida_en
  loop
    if public.asignar_unidad_automatica(v_id) is not null then v_total := v_total + 1; end if;
  end loop;
  return v_total;
end $$;

-- Solo las usan los triggers (y la central a través de ellos).
revoke execute on function public.asignar_unidad_automatica(uuid) from public, anon, authenticated;
revoke execute on function public.asignar_alertas_pendientes() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Triggers que disparan la asignación automática
-- ---------------------------------------------------------------------
-- 3.1 Alerta nueva → buscar unidad en el radio.
--     (Se ejecuta después de despues_de_cambiar_alerta, que registra "enviada": orden alfabético.)
create or replace function public.asignar_al_crear_alerta()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.asignar_unidad_automatica(new.id);
  return null;
end $$;

create trigger despues_de_insertar_asignar
  after insert on public.alertas
  for each row execute function public.asignar_al_crear_alerta();

-- 3.2 Unidad que vuelve a estar disponible (o se mueve estando disponible) → atender pendientes.
create or replace function public.asignar_al_liberar_unidad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'disponible'
     and (old.estado is distinct from 'disponible'
          or new.latitud is distinct from old.latitud or new.longitud is distinct from old.longitud) then
    perform public.asignar_alertas_pendientes();
  end if;
  return null;
end $$;

create trigger despues_de_cambiar_disponibilidad
  after update of estado, latitud, longitud on public.unidades
  for each row execute function public.asignar_al_liberar_unidad();

-- 3.3 Se activa la asignación o se amplía el radio → atender pendientes.
create or replace function public.asignar_al_cambiar_configuracion()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.asignacion_automatica
     and (not old.asignacion_automatica or new.radio_asignacion_m > old.radio_asignacion_m) then
    perform public.asignar_alertas_pendientes();
  end if;
  return null;
end $$;

create trigger despues_de_cambiar_configuracion
  after update on public.configuracion
  for each row execute function public.asignar_al_cambiar_configuracion();

-- ---------------------------------------------------------------------
-- 4. Disponible / No disponible
--    Un patrullero que está atendiendo una alerta abierta no se puede marcar
--    a mano como disponible ni fuera de servicio: primero se finaliza o reasigna la alerta.
-- ---------------------------------------------------------------------
create or replace function public.validar_cambio_unidad()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_codigo text;
begin
  if new.estado is distinct from old.estado and new.estado in ('disponible', 'fuera_de_servicio') then
    select a.codigo into v_codigo from public.alertas a
    where a.unidad_id = new.id and a.estado in ('enviada', 'recibida', 'en_evaluacion', 'en_atencion')
    limit 1;
    if v_codigo is not null then
      raise exception 'La unidad % está atendiendo la alerta %. Finaliza o reasigna la alerta primero.', new.codigo, v_codigo
        using errcode = 'P0001';
    end if;
  end if;
  new.actualizado_en := now();
  return new;
end $$;

create trigger antes_de_cambiar_unidad
  before update of estado on public.unidades
  for each row execute function public.validar_cambio_unidad();

-- ---------------------------------------------------------------------
-- 4b. Efectivos policiales: quiénes van en cada unidad y quiénes atendieron cada alerta
-- ---------------------------------------------------------------------
create type public.rol_efectivo as enum ('jefe', 'conductor', 'apoyo');

create table public.efectivos (
  id            bigint generated always as identity primary key,
  cip           char(8)     not null unique check (cip ~ '^[0-9]{8}$'),   -- carné de identidad policial
  grado         text        not null,                                     -- p. ej. S.O.2 PNP
  nombres       text        not null,
  apellidos     text        not null,
  comisaria_id  bigint      not null references public.comisarias (id),
  unidad_id     bigint      references public.unidades (id) on delete set null,  -- null = sin unidad (reserva)
  rol           public.rol_efectivo,                                      -- rol dentro de la unidad
  telefono      text,
  activo        boolean     not null default true,
  creado_en     timestamptz not null default now(),
  constraint rol_solo_con_unidad check ((unidad_id is null) = (rol is null))
);
create unique index efectivos_un_jefe_por_unidad on public.efectivos (unidad_id) where rol = 'jefe';
create index efectivos_unidad_idx on public.efectivos (unidad_id);

-- Tripulación que atendió cada alerta (foto al momento de asignar la unidad).
create table public.alerta_efectivos (
  alerta_id    uuid        not null references public.alertas (id) on delete cascade,
  efectivo_id  bigint      not null references public.efectivos (id),
  unidad_id    bigint      not null references public.unidades (id),
  rol          public.rol_efectivo not null,
  asignado_en  timestamptz not null default now(),
  primary key (alerta_id, efectivo_id)
);
create index alerta_efectivos_efectivo_idx on public.alerta_efectivos (efectivo_id);

alter table public.efectivos        enable row level security;
alter table public.alerta_efectivos enable row level security;
-- Datos del personal policial: solo la central y los gestores.
create policy "central ve efectivos" on public.efectivos for select using (public.es_operador());
create policy "central gestiona efectivos" on public.efectivos for all
  using (public.es_operador()) with check (public.es_operador());
create policy "central ve atenciones" on public.alerta_efectivos for select using (public.es_operador());
-- alerta_efectivos solo la escribe el trigger sincronizar_unidad (security definer).

-- ---------------------------------------------------------------------
-- 5. Ajustes a funciones existentes para la asignación automática
-- ---------------------------------------------------------------------
-- 5.1 operador_id solo se registra si quien cambia la alerta es un operador
--     (en la asignación automática quien inserta es el ciudadano).
create or replace function public.validar_cambio_alerta()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_estado_unidad public.estado_unidad;
begin
  if old.estado in ('finalizada', 'cancelada')
     and (new.estado is distinct from old.estado or new.unidad_id is distinct from old.unidad_id) then
    raise exception 'La alerta % ya está cerrada', old.codigo using errcode = 'P0001';
  end if;

  if new.unidad_id is not null and new.unidad_id is distinct from old.unidad_id then
    select estado into v_estado_unidad from public.unidades where id = new.unidad_id;
    if v_estado_unidad is distinct from 'disponible' then
      raise exception 'La unidad no está disponible' using errcode = 'P0001';
    end if;
  end if;

  if auth.uid() is not null and new.operador_id is null and public.es_operador()
     and coalesce(current_setting('ac.asignacion_automatica', true), '') <> 'si' then
    new.operador_id := auth.uid();
  end if;
  return new;
end $$;

-- 5.2 El historial indica cuándo la unidad se asignó automáticamente.
create or replace function public.registrar_estado()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_titulo text;
  v_msg    text;
  v_unidad text;
  v_auto   boolean := coalesce(current_setting('ac.asignacion_automatica', true), '') = 'si';
begin
  if tg_op = 'UPDATE' and new.estado is not distinct from old.estado
     and new.unidad_id is not distinct from old.unidad_id then
    return new;
  end if;

  select u.codigo || ' · Patrullero ' || u.placa into v_unidad from public.unidades u where u.id = new.unidad_id;

  insert into public.alerta_estados (alerta_id, estado, nota, cambiado_por)
  values (new.id, new.estado,
          case when new.estado = 'en_atencion' and v_unidad is not null
               then v_unidad || ' en camino' || case when v_auto then ' (asignación automática por cercanía)' else '' end end,
          case when v_auto then null else auth.uid() end);

  v_titulo := case new.estado
    when 'enviada'       then 'Alerta enviada'
    when 'recibida'      then 'Alerta recibida'
    when 'en_evaluacion' then 'Cambio de estado'
    when 'en_atencion'   then 'Unidad asignada'
    when 'finalizada'    then 'Fin de la atención'
    when 'cancelada'     then 'Alerta cancelada' end;
  v_msg := case new.estado
    when 'enviada'       then 'Tu alerta ' || new.codigo || ' fue registrada.'
    when 'recibida'      then 'La central recibió tu alerta correctamente.'
    when 'en_evaluacion' then 'Tu alerta pasó a "En evaluación".'
    when 'en_atencion'   then coalesce(v_unidad, 'Una unidad') || ' va en camino a tu ubicación.'
    when 'finalizada'    then new.codigo || ' fue finalizada.'
    when 'cancelada'     then new.codigo || ' fue cancelada.' end;

  insert into public.notificaciones (usuario_id, alerta_id, titulo, mensaje)
  values (new.ciudadano_id, new.id, v_titulo, v_msg);

  if new.estado = 'finalizada' and new.finalizada_en is null then
    update public.alertas set finalizada_en = now() where id = new.id;
  end if;
  return new;
end $$;

-- 5.3 Al reasignar, primero se ocupa la unidad nueva y después se libera la anterior:
--     así la asignación automática (que corre al liberarse una unidad) no se lleva la nueva.
--     Además se guarda la tripulación de la unidad asignada (alerta_efectivos).
create or replace function public.sincronizar_unidad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.unidad_id is not null and new.estado = 'en_atencion'
     and (new.unidad_id is distinct from old.unidad_id or old.estado is distinct from 'en_atencion') then
    update public.unidades set estado = 'en_ruta', actualizado_en = now() where id = new.unidad_id;

    -- Si se reasignó, la atención pasa a la tripulación de la nueva unidad.
    delete from public.alerta_efectivos where alerta_id = new.id;
    insert into public.alerta_efectivos (alerta_id, efectivo_id, unidad_id, rol)
    select new.id, e.id, e.unidad_id, e.rol
    from public.efectivos e
    where e.unidad_id = new.unidad_id and e.activo;
  end if;

  if old.unidad_id is not null
     and (new.unidad_id is distinct from old.unidad_id or new.estado in ('finalizada', 'cancelada')) then
    update public.unidades set estado = 'disponible', actualizado_en = now() where id = old.unidad_id;
  end if;
  return null;
end $$;

-- 6. La central ve en vivo los cambios de configuración (otro operador puede cambiar el radio).
alter publication supabase_realtime add table public.configuracion;
