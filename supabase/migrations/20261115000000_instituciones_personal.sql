-- =====================================================================
-- Instituciones de respuesta (Policía 105, Bomberos 116, SAMU 106, Línea 100),
-- unidades de cada institución y el personal que va en cada unidad.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Instituciones
-- ---------------------------------------------------------------------
create table public.instituciones (
  id           smallint primary key,
  codigo       text not null unique,
  nombre       text not null,
  nombre_corto text not null,
  telefono     text not null,
  icono        text not null,
  orden        smallint not null
);

insert into public.instituciones (id, codigo, nombre, nombre_corto, telefono, icono, orden) values
  (1, 'pnp',      'Policía Nacional del Perú',                         'Policía',   '105', 'shield',      1),
  (2, 'bomberos', 'Cuerpo General de Bomberos Voluntarios del Perú',   'Bomberos',  '116', 'flame',       2),
  (3, 'samu',     'SAMU – Sistema de Atención Móvil de Urgencias',     'SAMU',      '106', 'heart-pulse', 3),
  (4, 'linea100', 'Línea 100 – Programa Nacional Warmi Ñan (MIMP)',     'Línea 100', '100', 'users',       4);

alter table public.instituciones enable row level security;
create policy "leer instituciones" on public.instituciones for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- 2. Cada tipo de incidente pertenece a una institución (los existentes son de la Policía)
-- ---------------------------------------------------------------------
alter table public.tipos_incidente
  add column institucion_id smallint not null default 1 references public.instituciones (id);

insert into public.tipos_incidente (id, nombre, icono, prioridad, institucion_id) values
  (7,  'Incendio',                 'flame',        1, 2),
  (8,  'Rescate',                  'lifebuoy',     1, 2),
  (9,  'Fuga de gas',              'wind',         1, 2),
  (10, 'Emergencia médica',        'heart-pulse',  1, 3),
  (11, 'Persona inconsciente',     'bed',          1, 3),
  (12, 'Herido grave',             'bandage',      1, 3),
  (13, 'Violencia familiar',       'home-alert',   1, 4),
  (14, 'Violencia sexual',         'shield-alert', 1, 4),
  (15, 'Maltrato infantil',        'baby',         1, 4)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 3. Unidades de todas las instituciones
-- ---------------------------------------------------------------------
create type public.tipo_unidad as enum
  ('patrullero', 'motorizado', 'autobomba', 'unidad_rescate', 'ambulancia', 'equipo_intervencion');

alter table public.unidades
  add column institucion_id smallint not null default 1 references public.instituciones (id),
  add column tipo public.tipo_unidad not null default 'patrullero',
  add column sede text;
-- Las unidades que no son de la Policía no pertenecen a una comisaría.
alter table public.unidades alter column comisaria_id drop not null;

update public.unidades u set sede = c.nombre from public.comisarias c where c.id = u.comisaria_id and u.sede is null;

insert into public.unidades (codigo, placa, comisaria_id, efectivo_cargo, telefono, estado, latitud, longitud, institucion_id, tipo, sede) values
  ('B-28',     'EGB-028', null, 'Tnte. Brig. Rosales', '987 000 128', 'disponible', -12.1190, -77.0350, 2, 'autobomba',           'Cía. de Bomberos Miraflores N.° 28'),
  ('B-100',    'EGB-100', null, 'Sec. Brig. Paredes',  '987 000 200', 'disponible', -12.0950, -77.0400, 2, 'autobomba',           'Cía. de Bomberos San Isidro N.° 100'),
  ('R-4',      'EGB-004', null, 'Tnte. Brig. Llanos',  '987 000 204', 'disponible', -12.0480, -77.0330, 2, 'unidad_rescate',      'Cía. de Bomberos Lima N.° 4'),
  ('SAMU-12',  'EGS-012', null, 'Méd. Vásquez',        '987 000 312', 'disponible', -12.0560, -77.0380, 3, 'ambulancia',          'Base SAMU Lima Centro'),
  ('SAMU-21',  'EGS-021', null, 'Méd. Gutiérrez',      '987 000 321', 'disponible', -12.0980, -77.0010, 3, 'ambulancia',          'Base SAMU San Borja'),
  ('SAMU-07',  'EGS-007', null, 'Méd. Salinas',        '987 000 307', 'disponible', -12.1400, -76.9950, 3, 'ambulancia',          'Base SAMU Surco'),
  ('L100-03',  'EGL-003', null, 'Psic. Medina',        '987 000 403', 'disponible', -12.0930, -77.0330, 4, 'equipo_intervencion', 'CEM San Isidro'),
  ('L100-08',  'EGL-008', null, 'Abog. Quiroz',        '987 000 408', 'disponible', -12.0500, -77.0450, 4, 'equipo_intervencion', 'CEM Lima Cercado')
on conflict (codigo) do nothing;

-- ---------------------------------------------------------------------
-- 4. Personal que va en cada unidad
-- ---------------------------------------------------------------------
create table public.personal (
  id                   bigint generated always as identity primary key,
  unidad_id            bigint not null references public.unidades (id) on delete cascade,
  nombres              text not null,
  apellidos            text not null,
  cargo                text not null,          -- grado o especialidad: S.O. PNP, Paramédico, Psicóloga…
  funcion              text not null,          -- Jefe de unidad, Conductor, Apoyo…
  es_jefe              boolean not null default false,
  telefono             text,
  codigo_institucional text,                   -- CIP, código de bombero, colegiatura…
  creado_en            timestamptz not null default now()
);
create index personal_unidad_idx on public.personal (unidad_id);

alter table public.personal enable row level security;

-- La central ve y gestiona a todo el personal. El ciudadano ve solo al personal de la
-- unidad asignada a una de sus alertas (desde que está en atención).
create policy "ver personal" on public.personal for select to authenticated
  using (public.es_operador() or exists (
    select 1 from public.alertas a
    where a.unidad_id = personal.unidad_id and a.ciudadano_id = auth.uid()
      and a.estado in ('en_atencion', 'finalizada')));
create policy "central gestiona personal" on public.personal for all to authenticated
  using (public.es_operador()) with check (public.es_operador());

insert into public.personal (unidad_id, nombres, apellidos, cargo, funcion, es_jefe, telefono, codigo_institucional)
select u.id, p.nombres, p.apellidos, p.cargo, p.funcion, p.es_jefe, p.telefono, p.codigo
from (values
  ('Delta-105', 'Raúl',      'Ramírez Soto',      'S.O. Brigadier PNP',   'Jefe de patrulla', true,  '987 000 105', 'CIP 31245678'),
  ('Delta-105', 'Kevin',     'Mamani Flores',     'S.O. 3ra PNP',         'Conductor',        false, null,          'CIP 32457812'),
  ('Delta-110', 'Jorge',     'Quispe Huamán',     'S.O. Técnico 2da PNP', 'Jefe de patrulla', true,  '987 000 110', 'CIP 31002547'),
  ('Delta-110', 'Diana',     'Cárdenas Ríos',     'S.O. 3ra PNP',         'Conductora',       false, null,          'CIP 32885410'),
  ('Alfa-201',  'Luis',      'Torres Vega',       'S.O. Brigadier PNP',   'Jefe de patrulla', true,  '987 000 201', 'CIP 31547896'),
  ('Alfa-201',  'Ana',       'Paredes León',      'S.O. 2da PNP',         'Conductora',       false, null,          'CIP 32014578'),
  ('Alfa-202',  'Pedro',     'Huamán Castillo',   'S.O. Técnico 3ra PNP', 'Jefe de patrulla', true,  '987 000 202', 'CIP 31458796'),
  ('Alfa-202',  'Miguel',    'Rojas Salazar',     'S.O. 3ra PNP',         'Conductor',        false, null,          'CIP 32698745'),
  ('B-28',      'Carlos',    'Rosales Díaz',      'Teniente Brigadier CBP', 'Jefe de máquina', true,  '987 000 128', 'CBP 28-0114'),
  ('B-28',      'Andrés',    'Chávez Pinto',      'Seccionario CBP',      'Piloto',           false, null,          'CBP 28-0342'),
  ('B-28',      'Lucía',     'Fernández Gómez',   'Seccionaria CBP',      'Bombera',          false, null,          'CBP 28-0517'),
  ('B-100',     'Mario',     'Paredes Núñez',     'Seccionario Brigadier CBP', 'Jefe de máquina', true, '987 000 200', 'CBP 100-0089'),
  ('B-100',     'Sofía',     'Luna Herrera',      'Seccionaria CBP',      'Piloto',           false, null,          'CBP 100-0271'),
  ('R-4',       'Hugo',      'Llanos Barrios',    'Teniente Brigadier CBP', 'Jefe de rescate', true, '987 000 204', 'CBP 4-0055'),
  ('R-4',       'Valeria',   'Ortiz Campos',      'Seccionaria CBP',      'Rescatista',       false, null,          'CBP 4-0418'),
  ('SAMU-12',   'Patricia',  'Vásquez Soria',     'Médica emergencióloga', 'Jefa de ambulancia', true, '987 000 312', 'CMP 054781'),
  ('SAMU-12',   'Jhon',      'Carrasco Yupanqui', 'Licenciado en enfermería', 'Enfermero',    false, null,          'CEP 078452'),
  ('SAMU-12',   'Óscar',     'Ponce Arias',       'Técnico en emergencias', 'Piloto de ambulancia', false, null,     'SAMU-T-0312'),
  ('SAMU-21',   'Ricardo',   'Gutiérrez Alva',    'Médico emergenciólogo', 'Jefe de ambulancia', true, '987 000 321', 'CMP 061245'),
  ('SAMU-21',   'Milagros',  'Cueva Ramos',       'Licenciada en enfermería', 'Enfermera',    false, null,          'CEP 081236'),
  ('SAMU-07',   'Daniela',   'Salinas Prado',     'Médica cirujana',      'Jefa de ambulancia', true,  '987 000 307', 'CMP 070114'),
  ('SAMU-07',   'Franco',    'Ibáñez Torres',     'Técnico en emergencias', 'Piloto de ambulancia', false, null,     'SAMU-T-0207'),
  ('L100-03',   'Gabriela',  'Medina Ruiz',       'Psicóloga',            'Jefa de equipo',   true,  '987 000 403', 'CPsP 32541'),
  ('L100-03',   'Rosa',      'Inga Sánchez',      'Trabajadora social',   'Apoyo social',     false, null,          'CTSP 10245'),
  ('L100-08',   'Fernando',  'Quiroz Delgado',    'Abogado',              'Jefe de equipo',   true,  '987 000 408', 'CAL 68412'),
  ('L100-08',   'Elena',     'Morales Vílchez',   'Psicóloga',            'Apoyo psicológico', false, null,         'CPsP 41258')
) as p(codigo_unidad, nombres, apellidos, cargo, funcion, es_jefe, telefono, codigo)
join public.unidades u on u.codigo = p.codigo_unidad
where not exists (select 1 from public.personal x where x.unidad_id = u.id);

-- ---------------------------------------------------------------------
-- 5. Unidades cercanas: solo de la institución que corresponde al tipo de alerta
--    (cambia el resultado: se elimina y se vuelve a crear)
-- ---------------------------------------------------------------------
drop function if exists public.unidades_cercanas(uuid, int);
create function public.unidades_cercanas(p_alerta uuid, p_limite int default 5)
returns table (unidad_id bigint, codigo text, placa text, base text, tipo public.tipo_unidad, distancia_m double precision)
language sql stable security definer set search_path = public, extensions as $$
  select u.id, u.codigo, u.placa, coalesce(c.nombre, u.sede), u.tipo, st_distance(u.ubicacion, a.ubicacion)
  from public.alertas a
  join public.tipos_incidente t on t.id = a.tipo_id
  join public.unidades u on u.estado = 'disponible' and u.ubicacion is not null and u.institucion_id = t.institucion_id
  left join public.comisarias c on c.id = u.comisaria_id
  where a.id = p_alerta and public.es_operador()
  order by u.ubicacion <-> a.ubicacion
  limit p_limite;
$$;

-- ---------------------------------------------------------------------
-- 6. Al asignar una unidad, debe ser de la institución del tipo de alerta
--    (misma función del paso 6 + esta regla)
-- ---------------------------------------------------------------------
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

  if auth.uid() is not null and new.operador_id is null then
    new.operador_id := auth.uid();
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 7. Historial y notificaciones: el texto de la unidad según su tipo
--    ("Delta-105 · Patrullero PL-123", "SAMU-12 · Ambulancia EGS-012"…)
--    (misma función del esquema inicial con este cambio)
-- ---------------------------------------------------------------------
create or replace function public.etiqueta_unidad(p_tipo public.tipo_unidad)
returns text language sql immutable as $$
  select case p_tipo
    when 'patrullero' then 'Patrullero' when 'motorizado' then 'Motorizado'
    when 'autobomba' then 'Autobomba' when 'unidad_rescate' then 'Unidad de rescate'
    when 'ambulancia' then 'Ambulancia' else 'Equipo de intervención' end;
$$;

create or replace function public.registrar_estado()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_titulo text;
  v_msg    text;
  v_unidad text;
begin
  if tg_op = 'UPDATE' and new.estado is not distinct from old.estado
     and new.unidad_id is not distinct from old.unidad_id then
    return new;
  end if;

  select u.codigo || ' · ' || public.etiqueta_unidad(u.tipo) || ' ' || u.placa into v_unidad
  from public.unidades u where u.id = new.unidad_id;

  insert into public.alerta_estados (alerta_id, estado, nota, cambiado_por)
  values (new.id, new.estado,
          case when new.estado = 'en_atencion' and v_unidad is not null then v_unidad || ' en camino' end,
          auth.uid());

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
