-- =====================================================================
-- Conciliación de dos migraciones desarrolladas en paralelo:
--   · 20261115000000_instituciones_personal.sql  (Policía, Bomberos, SAMU, Línea 100; personal)
--   · 20261128000000_asignacion_automatica.sql   (asignación automática por radio; efectivos)
-- Las dos redefinen validar_cambio_alerta y registrar_estado: la que se ejecuta al último
-- borraría la lógica de la otra. Esta migración deja cada función con AMBAS lógicas y además
-- hace que la asignación automática solo use unidades de la institución que corresponde.
--
-- Ejecutar DESPUÉS de las dos anteriores (en cualquier orden entre ellas).
-- =====================================================================

-- 1. Validación al cambiar una alerta: reglas de ambas migraciones
create or replace function public.validar_cambio_alerta()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_estado_unidad public.estado_unidad;
  v_inst_unidad   smallint;
  v_inst_tipo     smallint;
begin
  if old.estado in ('finalizada', 'cancelada')
     and (new.estado is distinct from old.estado or new.unidad_id is distinct from old.unidad_id) then
    raise exception 'La alerta % ya está cerrada', old.codigo using errcode = 'P0001';
  end if;

  if new.unidad_id is not null and new.unidad_id is distinct from old.unidad_id then
    select estado, institucion_id into v_estado_unidad, v_inst_unidad from public.unidades where id = new.unidad_id;
    if v_estado_unidad is distinct from 'disponible' then
      raise exception 'La unidad no está disponible' using errcode = 'P0001';
    end if;
    select institucion_id into v_inst_tipo from public.tipos_incidente where id = new.tipo_id;
    if v_inst_unidad is distinct from v_inst_tipo then
      raise exception 'La unidad no pertenece a la institución que atiende este tipo de alerta' using errcode = 'P0001';
    end if;
  end if;

  -- operador_id solo si quien cambia es un operador y no fue la asignación automática
  if auth.uid() is not null and new.operador_id is null and public.es_operador()
     and coalesce(current_setting('ac.asignacion_automatica', true), '') <> 'si' then
    new.operador_id := auth.uid();
  end if;
  return new;
end $$;

-- 2. Historial y notificación: tipo de unidad ("Ambulancia SAMU-12…") + aviso de asignación automática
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

  select u.codigo || ' · ' || public.etiqueta_unidad(u.tipo) || ' ' || u.placa into v_unidad
  from public.unidades u where u.id = new.unidad_id;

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

-- 3. Asignación automática: la unidad disponible más cercana del radio, de la MISMA institución
--    (un incendio no recibe un patrullero; una emergencia médica, una ambulancia).
create or replace function public.asignar_unidad_automatica(p_alerta uuid)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare
  v_cfg    public.configuracion;
  v_alerta public.alertas;
  v_inst   smallint;
  v_unidad bigint;
begin
  select * into v_cfg from public.configuracion where id;
  if not coalesce(v_cfg.asignacion_automatica, false) then return null; end if;

  select * into v_alerta from public.alertas where id = p_alerta for update;
  if not found or v_alerta.unidad_id is not null
     or v_alerta.estado not in ('enviada', 'recibida', 'en_evaluacion') then
    return null;
  end if;

  select institucion_id into v_inst from public.tipos_incidente where id = v_alerta.tipo_id;

  -- skip locked: si dos alertas llegan a la vez no se llevan la misma unidad.
  select u.id into v_unidad
  from public.unidades u
  where u.estado = 'disponible' and u.ubicacion is not null
    and u.institucion_id = v_inst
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

revoke execute on function public.asignar_unidad_automatica(uuid) from public, anon, authenticated;
