-- =====================================================================
-- Datos simulados de efectivos policiales (tripulación de cada unidad)
-- y de quiénes atendieron cada alerta, para el Dashboard de monitoreo.
--
-- Requisitos (en este orden):
--   1. Migración 20261128000000_asignacion_automatica.sql
--   2. seed.sql (unidades Delta-105, Delta-110, Alfa-201, Alfa-202)
--   3. 01_alertas_dashboard.sql (alertas demo atendidas por esas unidades)
--
-- Cómo usarlo: pega todo en Supabase → SQL Editor → Run.
-- Se puede volver a ejecutar: borra y recrea solo el personal demo (CIP 91xxxxxx).
-- Si recargas las alertas demo (02 y luego 01), vuelve a ejecutar este script.
--
-- Qué simula:
--   · 10 efectivos repartidos en las 4 unidades (jefe, conductor y, en algunas, apoyo).
--   · El jefe sale en ~92 % de las atenciones, el conductor siempre y el apoyo en ~60 %.
--   · Héctor Villanueva fue conductor de Delta-110 hasta hace 6 meses; hoy está sin unidad
--     (sus atenciones antiguas se conservan).
--   · Valeria Campos y Josué Arias son recién incorporados sin unidad: 0 atenciones.
-- =====================================================================

do $$
declare
  v_a          record;
  v_delta110   bigint;
  v_actual     bigint;   -- conductor actual de Delta-110
  v_anterior   bigint;   -- conductor anterior de Delta-110
  v_efectivos  int;
  v_atenciones int;
begin
  if to_regclass('public.efectivos') is null then
    raise exception 'Falta la tabla efectivos: ejecuta primero la migración 20261128000000_asignacion_automatica.sql';
  end if;

  perform setseed(0.105);

  -- 1. Borra el personal demo anterior (y sus atenciones)
  delete from public.alerta_efectivos where efectivo_id in (select id from public.efectivos where cip like '91%');
  delete from public.efectivos where cip like '91%';

  -- 2. Personal (la comisaría sale de la unidad; si no tiene unidad, de su nombre)
  insert into public.efectivos (cip, grado, nombres, apellidos, comisaria_id, unidad_id, rol, telefono)
  select x.cip, x.grado, x.nombres, x.apellidos,
         coalesce(u.comisaria_id, c.id, (select min(id) from public.comisarias)),
         u.id,
         case when u.id is not null then x.rol::public.rol_efectivo end,
         x.telefono
  from (values
    ('91000001', 'S.O.1 PNP', 'Jorge Luis',     'Ramírez Soto',      'Comisaría San Isidro', 'Delta-105', 'jefe',      '987 100 001'),
    ('91000002', 'S.O.3 PNP', 'Kevin Arturo',   'Paredes Lima',      'Comisaría San Isidro', 'Delta-105', 'conductor', '987 100 002'),
    ('91000003', 'S.O.3 PNP', 'Diana Rocío',    'Salas Cárdenas',    'Comisaría San Isidro', 'Delta-105', 'apoyo',     '987 100 003'),
    ('91000004', 'S.O.2 PNP', 'Miguel Ángel',   'Quispe Mamani',     'Comisaría San Isidro', 'Delta-110', 'jefe',      '987 100 004'),
    ('91000005', 'S.O.3 PNP', 'Luis Fernando',  'Gutiérrez Ponce',   'Comisaría San Isidro', 'Delta-110', 'conductor', '987 100 005'),
    ('91000006', 'S.O.1 PNP', 'Carlos Alberto', 'Torres Vílchez',    'Comisaría Miraflores', 'Alfa-201',  'jefe',      '987 100 006'),
    ('91000007', 'S.O.2 PNP', 'Patricia',       'Huerta Rojas',      'Comisaría Miraflores', 'Alfa-201',  'conductor', '987 100 007'),
    ('91000008', 'S.O.3 PNP', 'Renzo',          'Chávez Ugarte',     'Comisaría Miraflores', 'Alfa-201',  'apoyo',     '987 100 008'),
    ('91000009', 'S.O.2 PNP', 'Rosa Elvira',    'Huamán Ccori',      'Comisaría Surquillo',  'Alfa-202',  'jefe',      '987 100 009'),
    ('91000010', 'S.O.3 PNP', 'Óscar',          'Mendoza Ríos',      'Comisaría Surquillo',  'Alfa-202',  'conductor', '987 100 010'),
    -- Sin unidad asignada
    ('91000011', 'S.O.2 PNP', 'Héctor Manuel',  'Villanueva Paz',    'Comisaría San Isidro', null,        null,        '987 100 011'),
    ('91000012', 'S.O.3 PNP', 'Valeria',        'Campos Ñique',      'Comisaría Miraflores', null,        null,        '987 100 012'),
    ('91000013', 'S.O.3 PNP', 'Josué',          'Arias Benites',     'Comisaría Surquillo',  null,        null,        '987 100 013')
  ) as x(cip, grado, nombres, apellidos, comisaria, unidad, rol, telefono)
  left join public.unidades u on u.codigo = x.unidad
  left join public.comisarias c on c.nombre = x.comisaria;

  -- El "efectivo a cargo" que ve el ciudadano pasa a ser el jefe de cada unidad.
  update public.unidades u
     set efectivo_cargo = e.grado || ' ' || split_part(e.apellidos, ' ', 1)
    from public.efectivos e
   where e.unidad_id = u.id and e.rol = 'jefe' and e.cip like '91%';

  select id into v_delta110 from public.unidades where codigo = 'Delta-110';
  select id into v_actual   from public.efectivos where cip = '91000005';
  select id into v_anterior from public.efectivos where cip = '91000011';

  -- 3. Atenciones: tripulación de la unidad en cada alerta atendida que aún no la tenga
  for v_a in
    select a.id, a.unidad_id, a.recibida_en,
           coalesce((select min(h.creado_en) from public.alerta_estados h
                      where h.alerta_id = a.id and h.estado = 'en_atencion'),
                    a.recibida_en + interval '3 minutes') as asignado_en
    from public.alertas a
    where a.unidad_id is not null
      and a.estado in ('en_atencion', 'finalizada')
      and not exists (select 1 from public.alerta_efectivos x where x.alerta_id = a.id)
  loop
    insert into public.alerta_efectivos (alerta_id, efectivo_id, unidad_id, rol, asignado_en)
    select v_a.id, e.id, v_a.unidad_id, e.rol, v_a.asignado_en
    from public.efectivos e
    where e.unidad_id = v_a.unidad_id and e.cip like '91%'
      -- Hace más de 6 meses el conductor de Delta-110 era otro
      and not (e.id = v_actual and v_a.recibida_en < now() - interval '6 months')
      and random() < case e.rol when 'jefe' then 0.92 when 'conductor' then 1 else 0.6 end;

    if v_a.unidad_id = v_delta110 and v_a.recibida_en < now() - interval '6 months' and v_anterior is not null then
      insert into public.alerta_efectivos (alerta_id, efectivo_id, unidad_id, rol, asignado_en)
      values (v_a.id, v_anterior, v_a.unidad_id, 'conductor', v_a.asignado_en);
    end if;
  end loop;

  select count(*) into v_efectivos from public.efectivos where cip like '91%';
  select count(*) into v_atenciones from public.alerta_efectivos x
    join public.efectivos e on e.id = x.efectivo_id where e.cip like '91%';
  raise notice 'Listo: % efectivos demo y % registros de atención.', v_efectivos, v_atenciones;
end $$;

-- Resumen: atenciones por efectivo (debe mostrar 13 filas; 2 con 0 atenciones)
select e.grado, e.nombres || ' ' || e.apellidos as efectivo, coalesce(u.codigo, 'Sin unidad') as unidad,
       count(x.alerta_id) as atenciones
from public.efectivos e
left join public.unidades u on u.id = e.unidad_id
left join public.alerta_efectivos x on x.efectivo_id = e.id
where e.cip like '91%'
group by e.id, u.codigo
order by atenciones desc;
