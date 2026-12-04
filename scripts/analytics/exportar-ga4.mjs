#!/usr/bin/env node
/**
 * Exporta los datos de Google Analytics 4 de AlertaCiudadana, normalizados, a CSV y JSONL.
 *
 * Uso:
 *   npm run exportar:ga4                                  (últimos 28 días)
 *   npm run exportar:ga4 -- --desde 2026-11-01 --hasta 2026-12-03
 *   npm run exportar:ga4 -- --tiempo-real                 (solo los últimos 30 minutos)
 *
 * Requiere (en .env.local o como variables de entorno; NUNCA se suben a GitHub):
 *   GA4_PROPERTY_ID                 ID numérico de la propiedad GA4 (Administrar → Detalles de la propiedad)
 *   GOOGLE_APPLICATION_CREDENTIALS  ruta al JSON de la cuenta de servicio con acceso de "Lector" a la propiedad
 *
 * Salida (carpeta exports/ga4/): un .csv y un .jsonl por reporte, con las mismas columnas:
 *   eventos.*      eventos por día, nombre de evento y dispositivo
 *   paginas.*      vistas por día, pantalla (ruta normalizada) y dispositivo
 *   alertas.*      alertas enviadas por institución, tipo y vía (requiere dimensiones personalizadas)
 *   tiempo_real.*  eventos de los últimos 30 minutos (con --tiempo-real)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { BetaAnalyticsDataClient } from '@google-analytics/data';

// ---------- Configuración ----------
cargarEnvLocal();
const args = leerArgs(process.argv.slice(2));
const PROPIEDAD = process.env.GA4_PROPERTY_ID;
const SALIDA = resolve(args.salida ?? 'exports/ga4');
const hoy = new Date();
const DESDE = args.desde ?? isoFecha(new Date(hoy.getTime() - 27 * 86_400_000));
const HASTA = args.hasta ?? isoFecha(hoy);

if (!PROPIEDAD || !/^\d+$/.test(PROPIEDAD)) salir('Falta GA4_PROPERTY_ID (solo números) en .env.local.');
if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) salir('Falta GOOGLE_APPLICATION_CREDENTIALS (ruta al JSON de la cuenta de servicio) en .env.local.');
if (!existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) salir(`No existe el archivo de credenciales: ${process.env.GOOGLE_APPLICATION_CREDENTIALS}`);
for (const [n, v] of [['--desde', DESDE], ['--hasta', HASTA]]) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) salir(`${n} debe tener el formato AAAA-MM-DD.`);
}

const cliente = new BetaAnalyticsDataClient();
const property = `properties/${PROPIEDAD}`;
const exportadoEn = new Date().toISOString();
mkdirSync(SALIDA, { recursive: true });

// ---------- Reportes ----------
const REPORTES = [
  {
    nombre: 'eventos',
    dimensiones: ['date', 'eventName', 'deviceCategory'],
    metricas: ['eventCount', 'totalUsers'],
  },
  {
    nombre: 'paginas',
    dimensiones: ['date', 'pagePath', 'deviceCategory'],
    metricas: ['screenPageViews', 'activeUsers', 'userEngagementDuration'],
  },
  {
    // Necesita registrar en GA4 (Administrar → Definiciones personalizadas) las dimensiones de evento
    // institucion, tipo_incidente y via, y la métrica segundos_desde_sos. Si no existen, se omite.
    nombre: 'alertas',
    dimensiones: ['date', 'eventName', 'customEvent:institucion', 'customEvent:tipo_incidente', 'customEvent:via'],
    metricas: ['eventCount', 'averageCustomEvent:segundos_desde_sos'],
    filtroEventos: ['alerta_enviada', 'alerta_en_cola', 'alerta_reenviada'],
    opcional: true,
  },
];

const resumen = [];
console.log(`Google Analytics 4 · propiedad ${PROPIEDAD} · del ${DESDE} al ${HASTA}\n`);

if (args['tiempo-real']) {
  const filas = await reporteTiempoReal();
  escribir('tiempo_real', filas);
} else {
  for (const r of REPORTES) {
    try {
      const filas = await reporte(r);
      escribir(r.nombre, filas);
    } catch (e) {
      if (r.opcional) {
        console.warn(`  ! ${r.nombre}: omitido (${mensaje(e)}).\n    Registra las dimensiones/métricas personalizadas en GA4 para incluirlo.`);
      } else {
        salir(`Error en el reporte "${r.nombre}": ${mensaje(e)}`);
      }
    }
  }
}

console.log('\nListo:');
for (const r of resumen) console.log(`  ${r.nombre.padEnd(12)} ${String(r.filas).padStart(6)} filas → ${r.archivos.join(', ')}`);

// ---------- Funciones ----------

/** Ejecuta un reporte con paginación (GA4 devuelve hasta 100 000 filas por página). */
async function reporte({ dimensiones, metricas, filtroEventos }) {
  const filas = [];
  const limite = 100_000;
  for (let offset = 0; ; offset += limite) {
    const [res] = await cliente.runReport({
      property,
      dateRanges: [{ startDate: DESDE, endDate: HASTA }],
      dimensions: dimensiones.map((name) => ({ name })),
      metrics: metricas.map((name) => ({ name })),
      ...(filtroEventos ? {
        dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: filtroEventos } } },
      } : {}),
      limit: limite,
      offset,
      keepEmptyRows: false,
    });
    for (const fila of res.rows ?? []) filas.push(normalizar(dimensiones, metricas, fila));
    if (!res.rowCount || offset + limite >= res.rowCount) break;
  }
  return filas.sort((a, b) => (a.fecha ?? '').localeCompare(b.fecha ?? ''));
}

async function reporteTiempoReal() {
  const dimensiones = ['eventName', 'deviceCategory', 'minutesAgo'];
  const metricas = ['eventCount', 'activeUsers'];
  const [res] = await cliente.runRealtimeReport({
    property,
    dimensions: dimensiones.map((name) => ({ name })),
    metrics: metricas.map((name) => ({ name })),
  });
  return (res.rows ?? []).map((f) => normalizar(dimensiones, metricas, f));
}

/** Nombres de columna en español, en snake_case. */
const COLUMNAS = {
  date: 'fecha', eventName: 'evento', deviceCategory: 'dispositivo', pagePath: 'pantalla', minutesAgo: 'hace_minutos',
  'customEvent:institucion': 'institucion', 'customEvent:tipo_incidente': 'tipo_incidente', 'customEvent:via': 'via',
  eventCount: 'eventos', totalUsers: 'usuarios', activeUsers: 'usuarios_activos', screenPageViews: 'vistas',
  userEngagementDuration: 'segundos_interaccion', 'averageCustomEvent:segundos_desde_sos': 'promedio_segundos_desde_sos',
};
const DISPOSITIVOS = { desktop: 'escritorio', mobile: 'celular', tablet: 'tablet', smarttv: 'tv' };
const METRICAS_ENTERAS = new Set(['eventCount', 'totalUsers', 'activeUsers', 'screenPageViews', 'userEngagementDuration']);

/** Una fila de GA4 → objeto plano normalizado (fechas ISO, números, valores vacíos como null). */
function normalizar(dimensiones, metricas, fila) {
  const o = { fuente: 'google_analytics_4', propiedad: PROPIEDAD };
  dimensiones.forEach((d, i) => {
    let v = (fila.dimensionValues?.[i]?.value ?? '').trim();
    if (v === '(not set)' || v === '(other)' || v === '') v = null;
    if (v && d === 'date') v = `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
    if (v && d === 'deviceCategory') v = DISPOSITIVOS[v.toLowerCase()] ?? v.toLowerCase();
    if (v && d === 'eventName') v = v.toLowerCase();
    if (v && d === 'pagePath') v = v.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id');
    if (v && d === 'minutesAgo') v = Number(v);
    o[COLUMNAS[d] ?? d] = v;
  });
  metricas.forEach((m, i) => {
    const n = Number(fila.metricValues?.[i]?.value ?? 0);
    o[COLUMNAS[m] ?? m] = METRICAS_ENTERAS.has(m) ? Math.round(n) : Math.round(n * 100) / 100;
  });
  o.exportado_en = exportadoEn;
  return o;
}

function escribir(nombre, filas) {
  const base = join(SALIDA, nombre);
  // JSONL: un objeto JSON por línea
  writeFileSync(`${base}.jsonl`, filas.map((f) => JSON.stringify(f)).join('\n') + (filas.length ? '\n' : ''), 'utf8');
  // CSV (RFC 4180) con BOM para que Excel respete las tildes
  const columnas = filas.length ? Object.keys(filas[0]) : [];
  const celda = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [columnas.join(','), ...filas.map((f) => columnas.map((c) => celda(f[c])).join(','))].join('\r\n');
  writeFileSync(`${base}.csv`, '﻿' + csv + '\r\n', 'utf8');
  resumen.push({ nombre, filas: filas.length, archivos: [`${base}.csv`, `${base}.jsonl`] });
}

function leerArgs(lista) {
  const o = {};
  for (let i = 0; i < lista.length; i++) {
    const a = lista[i];
    if (!a.startsWith('--')) continue;
    const clave = a.slice(2);
    const sig = lista[i + 1];
    if (sig && !sig.startsWith('--')) { o[clave] = sig; i++; } else o[clave] = true;
  }
  return o;
}

/** Lee GA4_PROPERTY_ID y GOOGLE_APPLICATION_CREDENTIALS de .env.local si no están en el entorno. */
function cargarEnvLocal() {
  const ruta = resolve('.env.local');
  if (!existsSync(ruta)) return;
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*(GA4_PROPERTY_ID|GOOGLE_APPLICATION_CREDENTIALS)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function isoFecha(d) { return d.toISOString().slice(0, 10); }
function mensaje(e) { return (e?.details || e?.message || String(e)).split('\n')[0]; }
function salir(msg) { console.error(`✗ ${msg}`); process.exit(1); }
