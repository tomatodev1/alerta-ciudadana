-- =====================================================================
-- Dashboard de observabilidad · fuente SGBD
-- Lee el registro nativo de PostgreSQL pg_stat_statements (consultas ejecutadas,
-- llamadas y tiempos) y lo agrupa por tipo de operación. No devuelve el texto de
-- las consultas (podría contener datos), solo conteos y duraciones.
-- Solo operadores / gestores (es_operador()).
-- =====================================================================
create or replace function public.observabilidad_sgbd()
returns table (tipo text, consultas bigint, llamadas bigint, ms_promedio numeric, ms_total numeric)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.es_operador() then
    raise exception 'Solo la Central o los gestores pueden ver la observabilidad';
  end if;

  return query
  with clasificadas as (
    select case
             when s.query ~* '^\s*(with\s.*\s)?insert\s+into' then 'INSERT'
             when s.query ~* '^\s*(with\s.*\s)?update\s'      then 'UPDATE'
             when s.query ~* '^\s*(with\s.*\s)?delete\s+from' then 'DELETE'
             when s.query ~* '^\s*(select|with)\s'           then 'SELECT'
             else 'OTROS'
           end as tipo,
           s.calls, s.total_exec_time
    from extensions.pg_stat_statements s
    where s.dbid = (select oid from pg_database where datname = current_database())
  )
  select c.tipo,
         count(*)::bigint,
         sum(c.calls)::bigint,
         round((sum(c.total_exec_time) / nullif(sum(c.calls), 0))::numeric, 2),
         round(sum(c.total_exec_time)::numeric, 2)
  from clasificadas c
  group by c.tipo
  order by 3 desc;
end $$;

revoke execute on function public.observabilidad_sgbd() from public, anon;
grant  execute on function public.observabilidad_sgbd() to authenticated;
