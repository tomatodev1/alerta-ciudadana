-- =====================================================================
-- Borra los datos de demostración del Dashboard (ciudadanos demo y sus alertas).
-- No toca tus cuentas reales ni las alertas reales.
-- =====================================================================
begin;

-- Alertas de los ciudadanos demo (su historial, evidencias y notificaciones se borran en cascada)
delete from public.alertas a
using public.perfiles p
where p.id = a.ciudadano_id and p.correo like '%@demo.alertaciudadana.pe';

-- Ciudadanos demo (el perfil y sus preferencias se borran en cascada)
delete from auth.users where email like '%@demo.alertaciudadana.pe';

-- Efectivos demo de 04_efectivos_demo.sql (CIP 91xxxxxx), si la tabla existe
do $$
begin
  if to_regclass('public.efectivos') is not null then
    delete from public.alerta_efectivos where efectivo_id in (select id from public.efectivos where cip like '91%');
    delete from public.efectivos where cip like '91%';
  end if;
end $$;

commit;
