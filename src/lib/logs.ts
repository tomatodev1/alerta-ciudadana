import type { createBrowserRouter } from 'react-router-dom';
import { supabase } from './supabase';
import type { CategoriaEvento, Dispositivo, NuevoEventoLog } from '@/types/database.types';

/*
 * Logs de eventos del frontend (tabla eventos_log, migración 20261128100000_logs_eventos.sql).
 *
 * Cada evento se guarda primero en una cola local (localStorage) y se envía en lotes
 * a registrar_eventos(). Si no hay conexión, se envía cuando vuelva. Cada evento lleva
 * un id propio, así que reenviarlo no lo duplica. Registrar un log nunca rompe la app:
 * cualquier fallo se ignora y el evento se reintenta más tarde.
 *
 * Nunca registres contraseñas, DNI, correos ni otros datos personales en `detalle`.
 */

type Valor = string | number | boolean | null | undefined;
export type DetalleEvento = Record<string, Valor>;
type Router = ReturnType<typeof createBrowserRouter>;

const CLAVE_COLA = 'ac-logs-cola';
const CLAVE_VISITA = 'ac-logs-visita';
const MAX_COLA = 200;          // si no hay conexión por mucho tiempo, se guardan los últimos 200
const LOTE = 50;               // máximo que acepta registrar_eventos()
const ESPERA_MS = 2000;        // agrupa los eventos cercanos en un solo envío
const VIGENCIA_MS = 7 * 86_400_000 - 3_600_000;   // el servidor rechaza eventos de más de 7 días

// ---------- Cola local ----------
let colaMemoria: NuevoEventoLog[] = [];   // por si el navegador no permite localStorage

function leerCola(): NuevoEventoLog[] {
  try {
    const guardada = localStorage.getItem(CLAVE_COLA);
    return guardada ? (JSON.parse(guardada) as NuevoEventoLog[]) : [];
  } catch { return colaMemoria; }
}
function guardarCola(cola: NuevoEventoLog[]) {
  colaMemoria = cola.slice(-MAX_COLA);
  try { localStorage.setItem(CLAVE_COLA, JSON.stringify(colaMemoria)); } catch { /* sin almacenamiento */ }
}

// ---------- Datos de contexto ----------
export function nuevoId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // Respaldo para navegadores antiguos o páginas sin HTTPS
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Identificador de la visita: uno por pestaña, se pierde al cerrarla. */
function idVisita(): string {
  try {
    let id = sessionStorage.getItem(CLAVE_VISITA);
    if (!id) { id = nuevoId(); sessionStorage.setItem(CLAVE_VISITA, id); }
    return id;
  } catch { return visitaMemoria; }
}
const visitaMemoria = nuevoId();

function dispositivo(): Dispositivo {
  const ancho = window.innerWidth;
  const tactil = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  if (ancho < 600) return 'movil';
  if (ancho < 1100 && tactil) return 'tablet';
  return 'escritorio';
}

/** Quita valores vacíos, recorta textos largos y oculta correos (aunque vengan enmascarados). */
function limpiar(detalle: DetalleEvento): Record<string, Exclude<Valor, undefined>> {
  const limpio: Record<string, Exclude<Valor, undefined>> = {};
  for (const [k, v] of Object.entries(detalle)) {
    if (v === undefined) continue;
    limpio[k] = typeof v === 'string' ? v.replace(/\S+@\S+/g, '[correo]').slice(0, 200) : v;
  }
  return limpio;
}

// ---------- Registro y envío ----------
/**
 * Registra un evento. No hace falta esperarla (`void registrarEvento(...)`), salvo justo
 * antes de cerrar sesión, para que el evento quede a nombre del usuario.
 * @param evento minúsculas y guiones bajos, p. ej. 'inicio_sesion'
 * @param ruta por defecto, la ruta actual (sin ?query ni #hash, que pueden traer tokens)
 */
export async function registrarEvento(categoria: CategoriaEvento, evento: string, detalle: DetalleEvento = {}, ruta?: string) {
  try {
    const ocurrido = new Date().toISOString();
    const { data } = await supabase.auth.getSession();
    const ev: NuevoEventoLog = {
      id: nuevoId(),
      categoria,
      evento,
      ruta: (ruta ?? window.location.pathname).slice(0, 200),
      detalle: limpiar(detalle),
      usuario_id: data.session?.user.id ?? null,
      sesion_id: idVisita(),
      dispositivo: dispositivo(),
      navegador: navigator.userAgent.slice(0, 300),
      ocurrido_en: ocurrido,
    };
    guardarCola([...leerCola(), ev]);
    programarEnvio();
  } catch { /* un log nunca debe romper la app */ }
}

let temporizador: ReturnType<typeof setTimeout> | undefined;
function programarEnvio(espera = ESPERA_MS) {
  clearTimeout(temporizador);
  temporizador = setTimeout(() => void enviarLogs(), espera);
}

let enviando: Promise<void> | null = null;

/** Envía los eventos pendientes de la cola. Se puede llamar las veces que sea. */
export function enviarLogs(): Promise<void> {
  if (!enviando) enviando = enviarPendientes().catch(() => { /* se reintenta luego */ }).finally(() => { enviando = null; });
  return enviando;
}

async function enviarPendientes() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const { data } = await supabase.auth.getSession();
  const usuario = data.session?.user.id ?? null;
  const limite = Date.now() - VIGENCIA_MS;

  for (let vuelta = 0; vuelta < 5; vuelta++) {
    // Los eventos muy antiguos ya no se aceptarían: se descartan.
    const cola = leerCola().filter((e) => new Date(e.ocurrido_en).getTime() > limite);
    // Solo se envían los del usuario actual o de visitantes sin sesión. Los de otra cuenta
    // del mismo equipo esperan a que esa persona vuelva a ingresar.
    const lote = cola.filter((e) => e.usuario_id === null || e.usuario_id === usuario).slice(0, LOTE);
    if (!lote.length) { guardarCola(cola); return; }

    const { error } = await supabase.rpc('registrar_eventos', { p_eventos: lote });
    if (error) return;   // se reintenta con el próximo evento o al volver la conexión

    const enviados = new Set(lote.map((e) => e.id));
    guardarCola(leerCola().filter((e) => !enviados.has(e.id)));
    if (lote.length < LOTE) return;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void enviarLogs());
  // Al cambiar de pestaña o cerrar la página se intenta enviar lo pendiente;
  // si no alcanza, queda en la cola y se envía en la próxima visita.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void enviarLogs();
  });
  programarEnvio(5000);   // pendientes de visitas anteriores
}

// ---------- Páginas visitadas ----------
const NOMBRES_PANTALLA: Record<string, string> = {
  '/': 'Landing',
  '/ingresar': 'Iniciar sesión',
  '/recuperar': 'Recuperar contraseña',
  '/registro': 'Registro',
  '/app': 'Inicio SOS',
  '/app/alerta/nueva': 'Nueva alerta',
  '/app/alertas': 'Mis alertas',
  '/app/alertas/:id': 'Estado de la alerta',
  '/app/alertas/:id/evidencia': 'Agregar evidencia',
  '/app/sin-conexion': 'Sin conexión',
  '/app/notificaciones': 'Notificaciones',
  '/app/perfil': 'Perfil',
  '/central': 'Central 105 · Bandeja',
  '/central/alertas/:id': 'Central 105 · Detalle de alerta',
  '/dashboard': 'Dashboard',
  '/dashboard/observabilidad': 'Dashboard de observabilidad',
};
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** '/app/alertas/3f2a…' → { patron: '/app/alertas/:id', nombre: 'Estado de la alerta' } */
export function pantallaDe(ruta: string) {
  const patron = ruta.replace(UUID, ':id').replace(/\/+$/, '') || '/';
  return { patron, nombre: NOMBRES_PANTALLA[patron] ?? 'Página no encontrada' };
}

const TIPO_NAVEGACION = { PUSH: 'enlace', POP: 'atras_adelante', REPLACE: 'redireccion' } as const;

/**
 * Registra cada pantalla que abre el usuario (evento 'pagina' / 'visita'), con la pantalla
 * de la que venía y cuántos segundos estuvo en ella. Devuelve la función para dejar de escuchar.
 */
export function iniciarRegistroPaginas(router: Router) {
  let ultimaClave: string | null = null;
  let anterior: { nombre: string; desde: number } | null = null;

  function alCambiar(location: Router['state']['location'], navegacion: string) {
    if (location.key === ultimaClave) return;
    ultimaClave = location.key;
    const { patron, nombre } = pantallaDe(location.pathname);
    const ahora = Date.now();
    void registrarEvento('pagina', 'visita', {
      pantalla: nombre,
      patron,
      navegacion,
      anterior: anterior?.nombre,
      segundos_en_anterior: anterior ? Math.round((ahora - anterior.desde) / 1000) : undefined,
    }, location.pathname);
    anterior = { nombre, desde: ahora };
  }

  alCambiar(router.state.location, 'carga');
  return router.subscribe((estado) => {
    if (estado.navigation.state !== 'idle') return;
    alCambiar(estado.location, TIPO_NAVEGACION[String(estado.historyAction) as keyof typeof TIPO_NAVEGACION] ?? 'enlace');
  });
}
