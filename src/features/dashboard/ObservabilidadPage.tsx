import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ChartConfiguration } from 'chart.js';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/lib/supabase';
import { registrarEvento } from '@/lib/logs';
import { useEstilosLanding } from '@/features/landing/hooks';
import { COLOR, Grafico } from './Grafico';

/*
 * Dashboard de observabilidad (Práctica de campo 15 · Alternativa B: plataforma propia).
 * Separado del dashboard de alertas. Reúne las cuatro fuentes en el formato común de la guía
 * { timestamp, source, event, status, duration_ms, request_id }:
 *   frontend → tabla eventos_log (src/lib/logs.ts)
 *   server   → Access LOG del API Gateway (edge_logs), importado desde la exportación del Logs Explorer
 *   backend  → tabla logs_backend (Edge Functions, supabase/functions/_shared/comun.ts)
 *   database → pg_stat_statements (RPC observabilidad_sgbd)
 * Los conteos y agrupaciones se calculan aquí (procesamiento propio).
 */

type Fuente = 'frontend' | 'server' | 'backend' | 'database';
export interface Registro {
  timestamp: string;
  source: Fuente;
  event: string;
  status: string | null;
  duration_ms: number | null;
  request_id: string | null;
}
interface FilaSgbd { tipo: string; consultas: number; llamadas: number; ms_promedio: number | null; ms_total: number | null }

const CLAVE_SERVIDOR = 'ac-observabilidad-servidor';
const ROJO = '#b42318';
const nf = new Intl.NumberFormat('es-PE');
const fechaHora = (d: string) => new Date(d).toLocaleString('es-PE', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'America/Lima',
});

// ---------- Carga de las fuentes ----------
async function paginar<T>(tabla: 'eventos_log' | 'logs_backend', columnas: string, desde: string): Promise<T[]> {
  const filas: T[] = [];
  for (let i = 0; i < 10_000; i += 1000) {
    const { data, error } = await supabase.from(tabla).select(columnas)
      .gte('ocurrido_en', desde).order('ocurrido_en', { ascending: false }).range(i, i + 999);
    if (error) throw error;
    filas.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return filas;
}

/** Fila cruda de eventos_log (para el análisis de visitantes). usuario_id solo se usa para saber si había sesión. */
interface FilaFrontend {
  ocurrido_en: string; evento: string; detalle: Record<string, unknown>;
  sesion_id: string | null; usuario_id: string | null;
}

async function cargarFrontend(desde: string): Promise<{ registros: Registro[]; filas: FilaFrontend[] }> {
  const filas = await paginar<FilaFrontend>('eventos_log', 'ocurrido_en, evento, detalle, sesion_id, usuario_id', desde);
  return { filas, registros: filas.map((f) => ({
    timestamp: new Date(f.ocurrido_en).toISOString(),
    source: 'frontend',
    event: f.evento,
    status: f.detalle?.status != null ? String(f.detalle.status) : 'ok',
    duration_ms: typeof f.detalle?.duracion_ms === 'number' ? f.detalle.duracion_ms : null,
    request_id: typeof f.detalle?.request_id === 'string' ? f.detalle.request_id : null,
  }) as Registro) };
}

/**
 * Visitantes: una visita = una pestaña del navegador (sesion_id, ver src/lib/logs.ts).
 *  · Solo visitaron: ningún evento con sesión iniciada y ningún intento de ingreso.
 *  · Intentaron ingresar sin éxito: tuvo inicio_sesion_fallido pero nunca una sesión.
 *  · Con sesión: inició sesión en la visita o ya la tenía abierta.
 */
function analizarVisitantes(filas: FilaFrontend[]) {
  const visitas = new Map<string, { conSesion: boolean; fallo: boolean; abrioLogin: boolean; abrioRegistro: boolean; pantallas: Set<string> }>();
  for (const f of filas) {
    if (!f.sesion_id) continue;
    const v = visitas.get(f.sesion_id) ?? { conSesion: false, fallo: false, abrioLogin: false, abrioRegistro: false, pantallas: new Set<string>() };
    if (f.usuario_id || f.evento === 'inicio_sesion') v.conSesion = true;
    if (f.evento === 'inicio_sesion_fallido') v.fallo = true;
    if (f.evento === 'visita') {
      const patron = String(f.detalle?.patron ?? '');
      const pantalla = String(f.detalle?.pantalla ?? patron);
      if (pantalla) v.pantallas.add(pantalla);
      if (patron === '/ingresar') v.abrioLogin = true;
      if (patron === '/registro') v.abrioRegistro = true;
    }
    visitas.set(f.sesion_id, v);
  }
  const lista = [...visitas.values()];
  const anonimas = lista.filter((v) => !v.conSesion);
  const soloVisitaron = anonimas.filter((v) => !v.fallo).length;
  const fallaron = anonimas.filter((v) => v.fallo).length;
  const conSesion = lista.length - anonimas.length;

  // Pantallas que más ven quienes no inician sesión
  const conteo = new Map<string, number>();
  for (const v of anonimas) for (const p of v.pantallas) conteo.set(p, (conteo.get(p) ?? 0) + 1);
  const pantallasAnonimas = [...conteo.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);

  return {
    total: lista.length, soloVisitaron, fallaron, conSesion,
    abrieronLogin: lista.filter((v) => v.abrioLogin).length,
    abrieronRegistro: anonimas.filter((v) => v.abrioRegistro).length,
    pantallasAnonimas,
  };
}

async function cargarBackend(desde: string): Promise<Registro[]> {
  type F = { ocurrido_en: string; evento: string; status: number | null; duracion_ms: number | null; request_id: string | null };
  const filas = await paginar<F>('logs_backend', 'ocurrido_en, evento, status, duracion_ms, request_id', desde);
  return filas.map((f) => ({
    timestamp: new Date(f.ocurrido_en).toISOString(),
    source: 'backend',
    event: f.evento,
    status: f.status != null ? String(f.status) : null,
    duration_ms: f.duracion_ms,
    request_id: f.request_id,
  }));
}

async function cargarSgbd(): Promise<FilaSgbd[]> {
  const { data, error } = await supabase.rpc('observabilidad_sgbd');
  if (error) throw error;
  return ((data ?? []) as FilaSgbd[]).map((f) => ({
    ...f, consultas: Number(f.consultas), llamadas: Number(f.llamadas),
    ms_promedio: f.ms_promedio == null ? null : Number(f.ms_promedio),
    ms_total: f.ms_total == null ? null : Number(f.ms_total),
  }));
}

// ---------- Importación del Access LOG (exportación CSV/JSON del Logs Explorer) ----------
function parsearCsv(texto: string): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [], celda = '', comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { celda += '"'; i++; }
      else if (c === '"') comillas = false;
      else celda += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') { fila.push(celda); celda = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(celda); filas.push(fila); fila = []; celda = '';
    } else celda += c;
  }
  if (celda || fila.length) { fila.push(celda); filas.push(fila); }
  return filas.filter((f) => f.some((c) => c.trim()));
}

/** Fecha del LOG → ISO UTC. Acepta ISO sin zona (se asume UTC) o microsegundos epoch. */
function fechaUtc(v: string): string | null {
  const s = v.trim();
  if (/^\d{13,16}$/.test(s)) return new Date(Number(s) / (s.length === 16 ? 1000 : 1)).toISOString();
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : s.replace(' ', 'T') + 'Z';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** /rest/v1/alertas?select=… → /rest/v1/alertas ; UUID → :id */
const normalizarRuta = (r: string) => r.split('?')[0]
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
  .split('/').slice(0, 4).join('/');

function importarAccessLog(texto: string): Registro[] {
  let objetos: Record<string, unknown>[];
  const t = texto.trim();
  if (t.startsWith('[') || t.startsWith('{')) {
    const j = JSON.parse(t);
    objetos = Array.isArray(j) ? j : (j.result ?? j.data ?? []);
  } else {
    const [cab, ...resto] = parsearCsv(t);
    const nombres = cab.map((c) => c.trim().toLowerCase());
    objetos = resto.map((f) => Object.fromEntries(nombres.map((n, i) => [n, f[i] ?? ''])));
  }
  const campo = (o: Record<string, unknown>, ...claves: string[]) => {
    for (const k of claves) if (o[k] != null && o[k] !== '') return String(o[k]);
    return '';
  };
  const vistos = new Set<string>();
  const salida: Registro[] = [];
  for (const o of objetos) {
    const ts = fechaUtc(campo(o, 'fecha_utc', 'timestamp', 'fecha'));
    const metodo = campo(o, 'metodo', 'method').toUpperCase();
    const ruta = campo(o, 'ruta', 'path');
    const estado = campo(o, 'estado', 'status_code', 'status');
    if (!ts || !metodo || !/^\d{3}$/.test(estado)) continue;     // solo líneas reconocidas
    const clave = `${ts}|${metodo}|${ruta}|${estado}`;
    if (vistos.has(clave)) continue;                              // sin duplicados al reimportar
    vistos.add(clave);
    salida.push({ timestamp: ts, source: 'server', event: `${metodo}_${normalizarRuta(ruta)}`, status: estado, duration_ms: null, request_id: null });
  }
  return salida;
}

function leerServidorGuardado(): Registro[] {
  try { return JSON.parse(localStorage.getItem(CLAVE_SERVIDOR) ?? '[]') as Registro[]; } catch { return []; }
}

// ---------- Utilidades de agrupación ----------
function contar<T>(lista: T[], clave: (x: T) => string) {
  const m = new Map<string, number>();
  for (const x of lista) m.set(clave(x), (m.get(clave(x)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
const sufijo = (ev: string) => ev.split('_').pop() ?? '';

export default function ObservabilidadPage() {
  useEstilosLanding();
  const { perfil, cerrarSesion } = useAuth();
  const navigate = useNavigate();

  const [dias, setDias] = useState(7);
  const [frontend, setFrontend] = useState<Registro[] | null>(null);
  const [filasFe, setFilasFe] = useState<FilaFrontend[]>([]);
  const [backend, setBackend] = useState<Registro[] | null>(null);
  const [sgbd, setSgbd] = useState<FilaSgbd[] | null>(null);
  const [servidorTodo, setServidorTodo] = useState<Registro[]>(leerServidorGuardado);
  const [errores, setErrores] = useState<string[]>([]);
  const [aviso, setAviso] = useState('');
  const [actualizado, setActualizado] = useState<Date | null>(null);
  const archivo = useRef<HTMLInputElement>(null);

  const desde = useMemo(() => new Date(Date.now() - dias * 86_400_000).toISOString(), [dias]);

  const recargar = useCallback(async () => {
    const fallos: string[] = [];
    const [f, b, s] = await Promise.allSettled([cargarFrontend(desde), cargarBackend(desde), cargarSgbd()]);
    if (f.status === 'fulfilled') { setFrontend(f.value.registros); setFilasFe(f.value.filas); }
    else { setFrontend([]); setFilasFe([]); fallos.push('Frontend (eventos_log)'); }
    if (b.status === 'fulfilled') setBackend(b.value); else { setBackend([]); fallos.push('Backend (logs_backend: ¿se ejecutó la migración 20261205000000?)'); }
    if (s.status === 'fulfilled') setSgbd(s.value); else { setSgbd([]); fallos.push('SGBD (observabilidad_sgbd: ¿se ejecutó la migración 20261205100000?)'); }
    setErrores(fallos);
    setActualizado(new Date());
  }, [desde]);

  useEffect(() => { void recargar(); }, [recargar]);

  useEffect(() => {
    const anterior = document.title;
    document.title = 'Dashboard de observabilidad – AlertaCiudadana (Prototipo académico)';
    void registrarEvento('dashboard', 'observabilidad_acceso', { dias });
    return () => { document.title = anterior; };
    // Solo al entrar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const servidor = useMemo(() => servidorTodo.filter((r) => r.timestamp >= desde), [servidorTodo, desde]);

  async function alImportar(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const nuevos = importarAccessLog(await f.text());
      if (!nuevos.length) { setAviso('El archivo no tiene líneas reconocidas (se esperan columnas fecha_utc, metodo, ruta y estado).'); return; }
      const claves = new Set(servidorTodo.map((r) => `${r.timestamp}|${r.event}|${r.status}`));
      const sinRepetir = nuevos.filter((r) => !claves.has(`${r.timestamp}|${r.event}|${r.status}`));
      const todos = [...servidorTodo, ...sinRepetir].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      setServidorTodo(todos);
      try { localStorage.setItem(CLAVE_SERVIDOR, JSON.stringify(todos)); } catch { /* sin almacenamiento */ }
      setAviso(`Se importaron ${sinRepetir.length} solicitudes HTTP (${nuevos.length - sinRepetir.length} repetidas se omitieron).`);
      void registrarEvento('dashboard', 'observabilidad_importar', { filas: sinRepetir.length });
    } catch {
      setAviso('No se pudo leer el archivo. Exporta el resultado del Logs Explorer en CSV o JSON.');
    }
  }

  function borrarServidor() {
    setServidorTodo([]);
    try { localStorage.removeItem(CLAVE_SERVIDOR); } catch { /* sin almacenamiento */ }
    setAviso('Se borraron las solicitudes HTTP importadas.');
  }

  /** Registros SGBD en formato común (uno por tipo de operación, con su duración promedio). */
  const registrosSgbd: Registro[] = useMemo(() => (sgbd ?? []).map((s) => ({
    timestamp: (actualizado ?? new Date()).toISOString(), source: 'database', event: `consulta_${s.tipo.toLowerCase()}`,
    status: `${s.llamadas} llamadas`, duration_ms: s.ms_promedio, request_id: null,
  })), [sgbd, actualizado]);

  function descargarJsonl() {
    const todos = [...(frontend ?? []), ...servidor, ...(backend ?? []), ...registrosSgbd]
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const blob = new Blob([todos.map((r) => JSON.stringify(r)).join('\n') + '\n'], { type: 'application/x-ndjson' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `registros-${new Date().toISOString().slice(0, 10)}.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
    void registrarEvento('dashboard', 'observabilidad_exportar', { registros: todos.length });
  }

  async function salir() {
    await cerrarSesion();
    navigate('/', { replace: true });
  }

  // ---------- Procesamiento ----------
  const cargando = !frontend || !backend || !sgbd;
  const datos = useMemo(() => {
    const fe = frontend ?? [], be = backend ?? [], db = sgbd ?? [];
    const porEventoFe = contar(fe, (r) => r.event).slice(0, 10);

    const clases = ['2xx', '3xx', '4xx', '5xx'];
    const porClase = clases.map((c) => servidor.filter((r) => r.status?.[0] === c[0]).length);

    const finales = be.filter((r) => !r.event.endsWith('_inicio'));
    const funciones = [...new Set(finales.map((r) => r.event.replace(/_(exitosa|rechazada|error)$/, '')))].sort();
    const porFuncion = (s: string) => funciones.map((fn) => finales.filter((r) => r.event === `${fn}_${s}`).length);
    const rechazadas = finales.filter((r) => sufijo(r.event) === 'rechazada').length;
    const fallidas = finales.filter((r) => sufijo(r.event) === 'error').length;
    const durs = finales.map((r) => r.duration_ms).filter((d): d is number => d != null);
    const durProm = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : 0;

    const llamadasDb = db.reduce((a, s) => a + s.llamadas, 0);
    const msTotalDb = db.reduce((a, s) => a + (s.ms_total ?? 0), 0);

    // Correlación por request_id (Frontend llamada_funcion ↔ Backend)
    const ids = new Map<string, { fe?: Registro; be: Registro[] }>();
    for (const r of fe) if (r.request_id) ids.set(r.request_id, { ...(ids.get(r.request_id) ?? { be: [] }), fe: r });
    for (const r of be) if (r.request_id) {
      const x = ids.get(r.request_id) ?? { be: [] };
      x.be.push(r);
      ids.set(r.request_id, x);
    }
    const correlacion = [...ids.entries()]
      .map(([id, x]) => ({ id, ...x, cuando: x.fe?.timestamp ?? x.be[0]?.timestamp ?? '' }))
      .sort((a, b) => b.cuando.localeCompare(a.cuando)).slice(0, 10);

    return { porEventoFe, clases, porClase, funciones, porFuncion, finales, rechazadas, fallidas, durProm, llamadasDb, msTotalDb, correlacion };
  }, [frontend, backend, sgbd, servidor]);

  const visitantes = useMemo(() => analizarVisitantes(filasFe), [filasFe]);
  const pct = (n: number) => (visitantes.total ? Math.round((n / visitantes.total) * 100) : 0);

  // ---------- Gráficos ----------
  const ejes = { grid: { color: COLOR.rejilla }, border: { display: false }, ticks: { color: COLOR.textoSec } };
  const opcionesBarra = (horizontal = false, apilado = false) => ({
    responsive: true, maintainAspectRatio: false, indexAxis: horizontal ? 'y' as const : 'x' as const,
    scales: { x: { ...ejes, stacked: apilado, beginAtZero: true }, y: { ...ejes, stacked: apilado, beginAtZero: true } },
    plugins: { legend: { display: apilado } },
  });

  const gFrontend: ChartConfiguration = {
    type: 'bar',
    data: { labels: datos.porEventoFe.map(([k]) => k), datasets: [{ label: 'Eventos', data: datos.porEventoFe.map(([, v]) => v), backgroundColor: COLOR.serie1, borderRadius: 4 }] },
    options: opcionesBarra(true),
  };
  const gServidor: ChartConfiguration = {
    type: 'bar',
    data: { labels: datos.clases, datasets: [{ label: 'Solicitudes', data: datos.porClase, backgroundColor: [COLOR.serie1, '#6b7a90', COLOR.serie2, ROJO], borderRadius: 4 }] },
    options: opcionesBarra(),
  };
  const gBackend: ChartConfiguration = {
    type: 'bar',
    data: {
      labels: datos.funciones,
      datasets: [
        { label: 'Exitosa', data: datos.porFuncion('exitosa'), backgroundColor: COLOR.serie1 },
        { label: 'Rechazada', data: datos.porFuncion('rechazada'), backgroundColor: COLOR.serie2 },
        { label: 'Error', data: datos.porFuncion('error'), backgroundColor: ROJO },
      ],
    },
    options: opcionesBarra(false, true),
  };
  const gSgbd: ChartConfiguration = {
    type: 'bar',
    data: { labels: (sgbd ?? []).map((s) => s.tipo), datasets: [{ label: 'Llamadas', data: (sgbd ?? []).map((s) => s.llamadas), backgroundColor: COLOR.serie1, borderRadius: 4 }] },
    options: opcionesBarra(),
  };

  const gVisitas: ChartConfiguration = {
    type: 'bar',
    data: {
      labels: ['Solo visitaron', 'Intentaron y fallaron', 'Con sesión'],
      datasets: [{ label: 'Visitas', data: [visitantes.soloVisitaron, visitantes.fallaron, visitantes.conSesion], backgroundColor: ['#6b7a90', COLOR.serie2, COLOR.serie1], borderRadius: 4 }],
    },
    options: opcionesBarra(),
  };
  const gPantallasAnon: ChartConfiguration = {
    type: 'bar',
    data: { labels: visitantes.pantallasAnonimas.map(([k]) => k), datasets: [{ label: 'Visitas sin sesión', data: visitantes.pantallasAnonimas.map(([, v]) => v), backgroundColor: '#6b7a90', borderRadius: 4 }] },
    options: opcionesBarra(true),
  };
  const txtVisitas = `Solo visitaron: ${visitantes.soloVisitaron}; intentaron ingresar y fallaron: ${visitantes.fallaron}; con sesión: ${visitantes.conSesion}; total: ${visitantes.total}.`;
  const txtPantallasAnon = visitantes.pantallasAnonimas.map(([k, v]) => `${k}: ${v}`).join('; ') || 'Sin visitas anónimas en el periodo.';

  const txtFrontend =datos.porEventoFe.map(([k, v]) => `${k}: ${v}`).join('; ') || 'Sin eventos en el periodo.';
  const txtServidor = datos.clases.map((c, i) => `${c}: ${datos.porClase[i]}`).join('; ');
  const txtBackend = datos.funciones.map((fn, i) =>
    `${fn}: ${datos.porFuncion('exitosa')[i]} exitosas, ${datos.porFuncion('rechazada')[i]} rechazadas, ${datos.porFuncion('error')[i]} errores`).join('; ') || 'Sin operaciones en el periodo.';
  const txtSgbd = (sgbd ?? []).map((s) => `${s.tipo}: ${nf.format(s.llamadas)} llamadas, ${s.ms_promedio ?? 0} ms promedio`).join('; ') || 'Sin datos.';
  const clave = `${dias}|${actualizado?.getTime() ?? 0}|${servidor.length}`;

  return (
    <div className="landing dashboard">
      <a href="#contenido" className="skip-link">Saltar al contenido principal</a>

      <div className="aviso-prototipo py-2" role="note">
        <div className="container d-flex align-items-center gap-2">
          <i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i>
          <span><strong>Prototipo académico.</strong> No sustituye los canales oficiales de emergencia (105 · 116 · 106).</span>
        </div>
      </div>

      <nav className="navbar navbar-expand navbar-dark navbar-ac sticky-top" aria-label="Navegación principal">
        <div className="container">
          <Link className="navbar-brand d-flex align-items-center gap-2 fw-bold" to="/">
            <span className="brand-logo" aria-hidden="true"><i className="bi bi-broadcast"></i></span>
            <span className="d-none d-sm-inline">AlertaCiudadana</span>
          </Link>
          <ul className="navbar-nav ms-auto gap-1 gap-md-2 align-items-center">
            <li className="nav-item d-none d-md-block"><Link className="nav-link" to="/"><i className="bi bi-house-door" aria-hidden="true"></i> Inicio</Link></li>
            <li className="nav-item"><Link className="nav-link" to="/dashboard"><i className="bi bi-bar-chart-line" aria-hidden="true"></i> Dashboard</Link></li>
            <li className="nav-item"><Link className="nav-link active" aria-current="page" to="/dashboard/observabilidad"><i className="bi bi-activity" aria-hidden="true"></i> Observabilidad</Link></li>
            <li className="nav-item d-flex align-items-center ms-lg-2">
              <span className="text-white small me-2 d-none d-md-inline"><i className="bi bi-person-circle" aria-hidden="true"></i> {perfil ? `${perfil.nombres} ${perfil.apellidos}` : ''}</span>
              <button type="button" className="btn btn-light btn-sm fw-semibold" onClick={salir}>
                <i className="bi bi-box-arrow-right" aria-hidden="true"></i> <span className="d-none d-sm-inline">Cerrar sesión</span><span className="visually-hidden d-sm-none">Cerrar sesión</span>
              </button>
            </li>
          </ul>
        </div>
      </nav>

      <header className="dash-header">
        <div className="container d-flex flex-wrap justify-content-between align-items-end gap-2">
          <div>
            <span className="eyebrow">Analítica web</span>
            <h1 className="h2 fw-bold section-title mb-1">Dashboard de observabilidad</h1>
            <p className="mb-0">Frontend · Servidor · Backend · Base de datos — últimos {dias === 1 ? '1 día' : `${dias} días`}</p>
          </div>
          <span className="badge badge-fuente px-3 py-2">
            <i className="bi bi-hdd-stack" aria-hidden="true"></i> Plataforma propia
            {actualizado && <> · actualizado {actualizado.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</>}
          </span>
        </div>
      </header>

      <main id="contenido" className="container pb-4 dash-sube">
        {/* Controles */}
        <section className="filtros-bar p-3 mb-4" aria-labelledby="tControles">
          <h2 id="tControles" className="visually-hidden">Controles</h2>
          <div className="row g-3 align-items-end">
            <div className="col-md-3">
              <label htmlFor="obsPeriodo" className="form-label fw-semibold mb-1"><i className="bi bi-calendar3" aria-hidden="true"></i> Periodo</label>
              <select id="obsPeriodo" className="form-select" value={dias} onChange={(e) => setDias(Number(e.target.value))}>
                <option value={1}>Último día</option>
                <option value={7}>Últimos 7 días</option>
                <option value={30}>Últimos 30 días</option>
              </select>
            </div>
            <div className="col-md-9 d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-ac-outline" onClick={() => void recargar()}>
                <i className="bi bi-arrow-clockwise" aria-hidden="true"></i> Actualizar
              </button>
              <button type="button" className="btn btn-ac-outline" onClick={() => archivo.current?.click()}>
                <i className="bi bi-upload" aria-hidden="true"></i> Importar Access LOG (CSV/JSON)
              </button>
              <input ref={archivo} type="file" accept=".csv,.json,text/csv,application/json" className="d-none" onChange={alImportar}
                aria-label="Archivo del Access LOG exportado del Logs Explorer" />
              {servidorTodo.length > 0 && (
                <button type="button" className="btn btn-ac-outline" onClick={borrarServidor}>
                  <i className="bi bi-trash" aria-hidden="true"></i> Borrar importados
                </button>
              )}
              <button type="button" className="btn btn-ac-outline" onClick={descargarJsonl} disabled={cargando}>
                <i className="bi bi-download" aria-hidden="true"></i> Descargar registros.jsonl
              </button>
            </div>
          </div>
          <p className="small text-muted-ac mb-0 mt-2" aria-live="polite">
            {cargando ? 'Cargando las cuatro fuentes…'
              : errores.length ? `No se pudo leer: ${errores.join(' · ')}.`
              : aviso || 'Formato común: timestamp, source, event, status, duration_ms, request_id.'}
          </p>
        </section>

        {/* Indicadores */}
        <section aria-labelledby="tKpiObs" className="mb-4">
          <h2 id="tKpiObs" className="visually-hidden">Indicadores</h2>
          <div className="row g-3">
            <Indicador clase="" icono="bi-cursor-fill" titulo="Eventos Frontend" valor={frontend ? nf.format(frontend.length) : '—'}
              sub={`${datos.porEventoFe.length} tipos de evento`} />
            <Indicador clase="kpi-warn" icono="bi-globe2" titulo="Solicitudes HTTP (Access LOG)" valor={nf.format(servidor.length)}
              sub={servidor.length ? `${datos.porClase[2] + datos.porClase[3]} con error (4xx/5xx)` : 'Importa la exportación de edge_logs'} />
            <Indicador clase="kpi-ok" icono="bi-gear-fill" titulo="Operaciones Backend" valor={backend ? nf.format(datos.finales.length) : '—'}
              sub={`${datos.rechazadas} rechazadas · ${datos.fallidas} errores · ${Math.round(datos.durProm)} ms prom.`} />
            <Indicador clase="kpi-time" icono="bi-database-fill" titulo="Consultas registradas SGBD" valor={sgbd ? nf.format(datos.llamadasDb) : '—'}
              sub={`pg_stat_statements · ${nf.format(Math.round(datos.msTotalDb))} ms en total (acumulado)`} />
          </div>
        </section>

        {/* Gráficos */}
        <section aria-labelledby="tGraficosObs">
          <h2 id="tGraficosObs" className="visually-hidden">Gráficos por fuente</h2>
          <div className="row g-4 mb-4">
            <Panel titulo="Frontend: eventos por tipo" texto={txtFrontend}>
              {frontend && <Grafico config={gFrontend} clave={`fe|${clave}`} etiqueta={`Eventos del Frontend por tipo. ${txtFrontend}`} />}
            </Panel>
            <Panel titulo="Servidor: solicitudes por estado HTTP" texto={servidor.length ? txtServidor : 'Sin solicitudes importadas en el periodo.'}>
              <Grafico config={gServidor} clave={`sv|${clave}`} etiqueta={`Solicitudes HTTP por estado. ${txtServidor}`} />
            </Panel>
            <Panel titulo="Backend: resultado por función" texto={txtBackend}>
              {backend && <Grafico config={gBackend} clave={`be|${clave}`} etiqueta={`Operaciones del Backend por resultado. ${txtBackend}`} />}
            </Panel>
            <Panel titulo="SGBD: llamadas por tipo de consulta" texto={txtSgbd}>
              {sgbd && <Grafico config={gSgbd} clave={`db|${clave}`} etiqueta={`Consultas del SGBD por tipo. ${txtSgbd}`} />}
            </Panel>
          </div>
        </section>

        {/* Visitantes */}
        <section aria-labelledby="tVisitantes" className="mb-4">
          <h2 id="tVisitantes" className="h5 fw-bold mb-1">Visitantes: ¿cuántos entran y no inician sesión?</h2>
          <p className="small text-muted-ac mb-3">
            Una visita = una pestaña del navegador (sesion_id). No se identifica a las personas: solo se cuenta si la visita tuvo sesión iniciada.
          </p>
          <div className="row g-3 mb-3">
            <Indicador clase="" icono="bi-people-fill" titulo="Visitas totales" valor={nf.format(visitantes.total)}
              sub={`${nf.format(visitantes.abrieronLogin)} abrieron "Iniciar sesión"`} />
            <Indicador clase="kpi-no" icono="bi-eye-fill" titulo="Solo visitaron (sin iniciar sesión)" valor={nf.format(visitantes.soloVisitaron)}
              sub={`${pct(visitantes.soloVisitaron)} % de las visitas`} />
            <Indicador clase="kpi-warn" icono="bi-shield-exclamation" titulo="Intentaron ingresar y no pudieron" valor={nf.format(visitantes.fallaron)}
              sub={`${pct(visitantes.fallaron)} % de las visitas`} />
            <Indicador clase="kpi-ok" icono="bi-person-check-fill" titulo="Visitas con sesión" valor={nf.format(visitantes.conSesion)}
              sub={`${pct(visitantes.conSesion)} % · ${nf.format(visitantes.abrieronRegistro)} visitas sin sesión abrieron el registro`} />
          </div>
          <div className="row g-4">
            <Panel titulo="Visitas según si iniciaron sesión" texto={txtVisitas}>
              {frontend && <Grafico config={gVisitas} clave={`vi|${clave}`} etiqueta={`Visitas según inicio de sesión. ${txtVisitas}`} />}
            </Panel>
            <Panel titulo="Pantallas más vistas por quienes no inician sesión" texto={txtPantallasAnon}>
              {frontend && <Grafico config={gPantallasAnon} clave={`pa|${clave}`} etiqueta={`Pantallas vistas sin sesión. ${txtPantallasAnon}`} />}
            </Panel>
          </div>
        </section>

        {/* Correlación */}
        <section className="card card-ac p-3" aria-labelledby="tCorrelacion">
          <h2 id="tCorrelacion" className="h6 fw-bold mb-1">Seguimiento integral por request_id (P07)</h2>
          <p className="small text-muted-ac mb-3">
            Mismo identificador en el Frontend (llamada_funcion) y en el Backend. El SGBD no conoce el request_id:
            su relación con la operación es aproximada por fecha y hora.
          </p>
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr><th scope="col">Fecha (Lima)</th><th scope="col">request_id</th><th scope="col">Frontend</th><th scope="col">Backend</th><th scope="col">Duración backend</th></tr>
              </thead>
              <tbody>
                {datos.correlacion.length === 0 && (
                  <tr><td colSpan={5} className="text-muted-ac small">Aún no hay operaciones con request_id en el periodo.</td></tr>
                )}
                {datos.correlacion.map((c) => {
                  const fin = c.be.find((r) => !r.event.endsWith('_inicio'));
                  return (
                    <tr key={c.id}>
                      <td className="small">{c.cuando ? fechaHora(c.cuando) : '—'}</td>
                      <td><code className="small">{c.id.slice(0, 8)}…</code></td>
                      <td className="small">{c.fe ? `llamada_funcion · HTTP ${c.fe.status}` : <span className="text-muted-ac">no registrado</span>}</td>
                      <td className="small">{c.be.length ? c.be.map((r) => r.event).reverse().join(' → ') : <span className="text-muted-ac">no registrado</span>}</td>
                      <td className="small">{fin?.duration_ms != null ? `${fin.duration_ms} ms` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <footer className="landing-footer py-4 mt-4">
        <div className="container d-flex flex-column flex-md-row justify-content-between gap-2 small">
          <span>© 2026 AlertaCiudadana · Prototipo académico – Grupo 6. Solo estadísticas agregadas; no se muestran datos personales.</span>
          <Link to="/dashboard">← Volver al dashboard de alertas</Link>
        </div>
      </footer>
    </div>
  );
}

function Indicador({ clase, icono, titulo, valor, sub }: { clase: string; icono: string; titulo: string; valor: string; sub: string }) {
  return (
    <div className="col-sm-6 col-xl-3">
      <div className={`card card-ac kpi-card ${clase} p-3 h-100`}>
        <div className="d-flex justify-content-between align-items-start mb-2">
          <div className="small fw-semibold text-muted-ac">{titulo}</div>
          <span className="kpi-icono" aria-hidden="true"><i className={`bi ${icono}`}></i></span>
        </div>
        <div><span className="kpi-valor">{valor}</span></div>
        <div className="small text-muted-ac">{sub}</div>
      </div>
    </div>
  );
}

function Panel({ titulo, texto, children }: { titulo: string; texto: string; children: React.ReactNode }) {
  return (
    <div className="col-lg-6">
      <div className="card card-ac p-3 h-100">
        <h3 className="h6 fw-bold mb-2">{titulo}</h3>
        <div style={{ position: 'relative', height: 260 }}>{children}</div>
        <p className="small text-muted-ac mb-0 mt-2"><span className="visually-hidden">Datos del gráfico: </span>{texto}</p>
      </div>
    </div>
  );
}
