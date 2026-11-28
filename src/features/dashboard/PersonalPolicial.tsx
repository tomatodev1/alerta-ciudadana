import { useEffect, useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import { supabase } from '@/lib/supabase';
import { registrarEvento } from '@/lib/logs';
import { ROL_EFECTIVO, nombreEfectivo } from '@/features/central/datos';
import type { Alerta, AlertaEfectivo, Efectivo } from '@/types/database.types';
import { COLOR, Grafico } from './Grafico';

type AlertaBase = Pick<Alerta, 'id' | 'estado' | 'recibida_en' | 'finalizada_en'>;
type Atencion = Pick<AlertaEfectivo, 'alerta_id' | 'efectivo_id'>;
type Filtro = 'todos' | 'con' | 'sin';

interface Personal {
  efectivos: Efectivo[];
  unidades: Map<number, string>;
  comisarias: Map<number, string>;
  atenciones: Atencion[];
}

const nf = new Intl.NumberFormat('es-PE');
const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Lima' });
const corto = (e: Efectivo) => `${e.grado.replace(' PNP', '')} ${e.apellidos.split(' ')[0]}`;

async function cargarPersonal(): Promise<Personal> {
  const [ef, un, co] = await Promise.all([
    supabase.from('efectivos').select('*').order('apellidos'),
    supabase.from('unidades').select('id, codigo'),
    supabase.from('comisarias').select('id, nombre'),
  ]);
  if (ef.error) throw ef.error;
  // Atenciones en bloques de 1000 (límite por consulta de Supabase)
  const atenciones: Atencion[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await supabase.from('alerta_efectivos').select('alerta_id, efectivo_id').range(desde, desde + 999);
    if (error) throw error;
    atenciones.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return {
    efectivos: ef.data ?? [],
    unidades: new Map((un.data ?? []).map((u) => [u.id, u.codigo])),
    comisarias: new Map((co.data ?? []).map((c) => [c.id, c.nombre.replace('Comisaría ', '')])),
    atenciones,
  };
}

/**
 * Desempeño del personal policial: cuántas emergencias atendió cada efectivo
 * (según los filtros del dashboard) y quiénes no atendieron ninguna.
 */
export function PersonalPolicial({ alertas, recarga, claveFiltros }: { alertas: AlertaBase[]; recarga: number; claveFiltros: string }) {
  const [personal, setPersonal] = useState<Personal | null>(null);
  const [error, setError] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>('todos');

  useEffect(() => {
    let vigente = true;
    cargarPersonal()
      .then((p) => { if (vigente) { setPersonal(p); setError(false); } })
      .catch(() => { if (vigente) setError(true); });
    return () => { vigente = false; };
  }, [recarga]);

  const filas = useMemo(() => {
    if (!personal) return [];
    const porId = new Map(alertas.map((a) => [a.id, a]));
    const stats = new Map<number, { atendidas: number; enCurso: number; minutos: number[]; ultima: string | null }>();
    personal.atenciones.forEach((x) => {
      const a = porId.get(x.alerta_id);
      if (!a) return;   // fuera del periodo o del tipo filtrado
      const s = stats.get(x.efectivo_id) ?? { atendidas: 0, enCurso: 0, minutos: [], ultima: null };
      if (a.estado === 'finalizada') {
        s.atendidas++;
        if (a.finalizada_en) s.minutos.push((new Date(a.finalizada_en).getTime() - new Date(a.recibida_en).getTime()) / 60_000);
        if (!s.ultima || a.recibida_en > s.ultima) s.ultima = a.recibida_en;
      } else if (a.estado === 'en_atencion') s.enCurso++;
      stats.set(x.efectivo_id, s);
    });
    return personal.efectivos
      .filter((e) => e.activo || stats.has(e.id))
      .map((e) => {
        const s = stats.get(e.id);
        const minutos = s?.minutos ?? [];
        return {
          e,
          atendidas: s?.atendidas ?? 0,
          enCurso: s?.enCurso ?? 0,
          promedio: minutos.length ? minutos.reduce((t, m) => t + m, 0) / minutos.length : null,
          ultima: s?.ultima ?? null,
          unidad: e.unidad_id ? personal.unidades.get(e.unidad_id) ?? '—' : null,
          comisaria: personal.comisarias.get(e.comisaria_id) ?? '—',
        };
      })
      .sort((a, b) => b.atendidas - a.atendidas || b.enCurso - a.enCurso || a.e.apellidos.localeCompare(b.e.apellidos));
  }, [personal, alertas]);

  if (error) {
    return (
      <section aria-labelledby="tPersonal" className="mt-3">
        <div className="card card-ac p-3">
          <h2 id="tPersonal" className="h6 fw-bold mb-1">Desempeño del personal policial</h2>
          <p className="small text-muted-ac mb-0">No se pudieron cargar los efectivos. Verifica que se ejecutó la migración <code>20261128000000_asignacion_automatica.sql</code>.</p>
        </div>
      </section>
    );
  }

  const conAtenciones = filas.filter((f) => f.atendidas > 0);
  const sinAtenciones = filas.filter((f) => f.atendidas === 0);
  const visibles = filtro === 'con' ? conAtenciones : filtro === 'sin' ? sinAtenciones : filas;
  const top = conAtenciones.slice(0, 10);
  const lider = conAtenciones[0];

  const grafico: ChartConfiguration<'bar'> = {
    type: 'bar',
    data: {
      labels: top.map((f) => corto(f.e)),
      datasets: [{ label: 'Emergencias atendidas', data: top.map((f) => f.atendidas), backgroundColor: COLOR.serie1, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 22 }],
    },
    options: {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false,
      scales: {
        x: { beginAtZero: true, grid: { color: COLOR.rejilla }, border: { display: false }, ticks: { color: COLOR.textoSec, precision: 0 } },
        y: { grid: { display: false }, border: { display: false }, ticks: { color: COLOR.textoSec } },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => { const f = top[items[0].dataIndex]; return f ? nombreEfectivo(f.e) : ''; },
            label: (c) => { const f = top[c.dataIndex]; return ` ${nf.format(c.parsed.x)} atendidas${f?.unidad ? ` · ${f.unidad}` : ''}`; },
          },
        },
      },
    },
  };
  const resumen = top.map((f) => `${nombreEfectivo(f.e)}: ${f.atendidas}`).join('; ');

  return (
    <section aria-labelledby="tPersonal" className="mt-3">
      <div className="card card-ac p-3">
        <h2 id="tPersonal" className="h6 fw-bold mb-0">Desempeño del personal policial</h2>
        <p className="small text-muted-ac mb-3">Emergencias atendidas (finalizadas) por cada efectivo, según los filtros aplicados.</p>

        {!personal ? <p className="small text-muted-ac mb-0">Cargando efectivos…</p> : (
          <>
            <ul className="resumen-personal" aria-label="Resumen del personal">
              <li><strong>{nf.format(filas.length)}</strong><span>Efectivos</span></li>
              <li><strong>{nf.format(conAtenciones.length)}</strong><span>Con atenciones</span></li>
              <li className="sin"><strong>{nf.format(sinAtenciones.length)}</strong><span>Sin atenciones</span></li>
              <li className="lider">
                <strong>{lider ? nf.format(lider.atendidas) : '—'}</strong>
                <span>{lider ? `Más atenciones: ${nombreEfectivo(lider.e)}` : 'Nadie atendió emergencias en este periodo'}</span>
              </li>
            </ul>

            <div className="row g-3">
              <div className="col-xl-5">
                <h3 className="h6 fw-bold mb-0">Top {top.length || ''} de efectivos por emergencias atendidas</h3>
                <p className="small text-muted-ac mb-2">Pasa el cursor por una barra para ver el nombre completo y la unidad.</p>
                <div className="chart-box">
                  {top.length
                    ? <Grafico config={grafico as ChartConfiguration} clave={`personal|${claveFiltros}|${recarga}|${top.map((f) => f.atendidas).join(',')}`} etiqueta={`Efectivos con más emergencias atendidas. ${resumen}`} />
                    : <p className="small text-muted-ac">No hay emergencias atendidas con estos filtros.</p>}
                </div>
              </div>

              <div className="col-xl-7">
                <div className="d-flex flex-wrap justify-content-between align-items-end gap-2 mb-2">
                  <h3 className="h6 fw-bold mb-0">Ranking del personal</h3>
                  <div>
                    <label htmlFor="filtroPersonal" className="form-label small fw-semibold mb-1">Mostrar</label>
                    <select id="filtroPersonal" className="form-select form-select-sm" value={filtro} onChange={(e) => { setFiltro(e.target.value as Filtro); void registrarEvento('dashboard', 'filtro_personal', { mostrar: e.target.value }); }}>
                      <option value="todos">Todos ({filas.length})</option>
                      <option value="con">Con atenciones ({conAtenciones.length})</option>
                      <option value="sin">Sin atenciones ({sinAtenciones.length})</option>
                    </select>
                  </div>
                </div>
                <div className="table-responsive tabla-personal">
                  <table className="table table-sm align-middle mb-0">
                    <thead className="table-light">
                      <tr>
                        <th scope="col">#</th><th scope="col">Efectivo</th><th scope="col">Unidad / rol</th><th scope="col">Comisaría</th>
                        <th scope="col" className="text-end">Atendidas</th><th scope="col" className="text-end">En curso</th>
                        <th scope="col" className="text-end">Tiempo prom. (min)</th><th scope="col">Última atención</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibles.map((f) => (
                        <tr key={f.e.id}>
                          <td className="text-muted-ac">{f.atendidas ? filas.indexOf(f) + 1 : '—'}</td>
                          <td>{nombreEfectivo(f.e)}<span className="d-block small text-muted-ac">CIP {f.e.cip}</span></td>
                          <td>{f.unidad ? <>{f.unidad}<span className="d-block small text-muted-ac">{f.e.rol ? ROL_EFECTIVO[f.e.rol] : ''}</span></> : <span className="text-muted-ac">Sin unidad</span>}</td>
                          <td>{f.comisaria}</td>
                          <td className="text-end">
                            {f.atendidas ? <strong>{nf.format(f.atendidas)}</strong>
                              : <span className="badge text-bg-light border"><i className="bi bi-dash-circle" aria-hidden="true"></i> Sin atenciones</span>}
                          </td>
                          <td className="text-end">{f.enCurso || '—'}</td>
                          <td className="text-end">{f.promedio !== null ? f.promedio.toFixed(1) : '—'}</td>
                          <td className="text-nowrap">{f.ultima ? fecha(f.ultima) : '—'}</td>
                        </tr>
                      ))}
                      {visibles.length === 0 && (
                        <tr><td colSpan={8} className="text-center text-muted-ac py-4">
                          {filas.length ? 'No hay efectivos en esta categoría.' : 'Aún no hay efectivos registrados (ejecuta 04_efectivos_demo.sql).'}
                        </td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
