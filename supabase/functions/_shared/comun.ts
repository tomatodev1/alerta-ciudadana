// Utilidades compartidas por las Edge Functions (Deno).
import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2.45.4';

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-request-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'x-request-id',
};

export function json(cuerpo: unknown, status = 200) {
  return new Response(JSON.stringify(cuerpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

/** Error con mensaje pensado para mostrarse al usuario. */
export class ErrorUsuario extends Error {
  constructor(mensaje: string, public status = 400) { super(mensaje); }
}

const URL = Deno.env.get('SUPABASE_URL')!;
// Supabase inyecta estas variables en todas las Edge Functions; la secret key nunca sale del servidor.
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;

/** Cliente con service_role: ignora RLS. Solo para el servidor. */
export function clienteAdmin(): SupabaseClient {
  return createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Cliente público (como el navegador), útil para iniciar sesión en nombre del usuario. */
export function clientePublico(): SupabaseClient {
  return createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Devuelve el usuario dueño del token Authorization o lanza 401. */
export async function usuarioDeLaPeticion(req: Request, admin: SupabaseClient): Promise<User> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new ErrorUsuario('Inicia sesión para continuar.', 401);
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new ErrorUsuario('Tu sesión expiró. Vuelve a iniciar sesión.', 401);
  return data.user;
}

/* ---------------------------------------------------------------------------
   Logging del Backend (práctica de observabilidad, semana 15).

   Cada llamada a una Edge Function genera dos eventos de negocio:
     <funcion>_inicio                       al recibir la solicitud
     <funcion>_exitosa | _rechazada | _error al terminar
   "rechazada" = validación fallida (4xx) o rechazo de negocio aunque el HTTP sea 200
   (p. ej. una verificación de identidad que no pasó). "error" = excepción inesperada (5xx).

   Destinos:
     1. console.log/warn/error con una línea JSON → "Edge Function Logs" de Supabase
        (herramienta existente, Log Explorer).
     2. Tabla public.logs_backend (repositorio propio, migración 20261205000000_logs_backend.sql).

   request_id: lo envía el navegador en la cabecera x-request-id (src/lib/funciones.ts) para
   correlacionar Frontend → Servidor → Backend → SGBD. Si no llega, se genera aquí.
   Nunca se registran DNI, contraseñas, códigos, correos ni nombres.
--------------------------------------------------------------------------- */
type ValorLog = string | number | boolean;

/** Datos que el handler puede completar para el log final. */
export interface ContextoLog {
  requestId: string;
  /** Sufijo del evento final si difiere del que se deduce del HTTP (p. ej. 'rechazada' con HTTP 200). */
  resultado?: 'exitosa' | 'rechazada';
  /** Datos no personales que ayudan a analizar (motivos, acción…). */
  detalle: Record<string, ValorLog>;
}

interface FilaLog {
  ocurrido_en: string;
  funcion: string;
  evento: string;
  nivel: 'info' | 'warning' | 'error';
  status: number | null;
  duracion_ms: number | null;
  request_id: string;
  detalle: Record<string, ValorLog>;
}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const ID_VALIDO = /^[A-Za-z0-9-]{8,64}$/;
/** Quita correos (aunque vengan enmascarados) y números largos (DNI, celular) de los textos. */
const sinDatosPersonales = (s: string) =>
  s.replace(/\S+@\S+/g, '[correo]').replace(/\d{6,}/g, '[número]').slice(0, 200);

function escribirConsola(f: FilaLog) {
  const linea = JSON.stringify({ source: 'backend', ...f });
  if (f.nivel === 'error') console.error(linea);
  else if (f.nivel === 'warning') console.warn(linea);
  else console.log(linea);
}

async function guardarLogs(filas: FilaLog[]) {
  try {
    const { error } = await clienteAdmin().from('logs_backend').insert(filas);
    if (error) console.error(JSON.stringify({ source: 'backend', evento: 'log_no_guardado', motivo: error.message }));
  } catch { /* un log nunca debe romper la función */ }
}

/** Envuelve el handler: CORS, solo POST, JSON, manejo de errores y logging. */
export function servir(
  nombre: string,
  handler: (req: Request, cuerpo: Record<string, unknown>, ctx: ContextoLog) => Promise<Response>,
) {
  const base = nombre.replace(/-/g, '_');

  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

    const recibido = req.headers.get('x-request-id') ?? '';
    const ctx: ContextoLog = { requestId: ID_VALIDO.test(recibido) ? recibido : crypto.randomUUID(), detalle: {} };
    const inicio = Date.now();
    const filaInicio: FilaLog = {
      ocurrido_en: new Date(inicio).toISOString(), funcion: nombre, evento: `${base}_inicio`, nivel: 'info',
      status: null, duracion_ms: null, request_id: ctx.requestId, detalle: {},
    };
    escribirConsola(filaInicio);

    let respuesta: Response;
    let motivo: string | undefined;
    if (req.method !== 'POST') {
      respuesta = json({ error: 'Método no permitido' }, 405);
      motivo = 'Método no permitido';
    } else {
      try {
        const cuerpo = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        if (typeof cuerpo.accion === 'string' && /^[a-z_]{1,30}$/.test(cuerpo.accion)) ctx.detalle.accion = cuerpo.accion;
        respuesta = await handler(req, cuerpo, ctx);
      } catch (e) {
        if (e instanceof ErrorUsuario) {
          respuesta = json({ error: e.message }, e.status);
          motivo = e.message;
        } else {
          console.error(e);
          respuesta = json({ error: 'Ocurrió un error inesperado. Inténtalo de nuevo.' }, 500);
          motivo = e instanceof Error ? e.name : 'Error';   // solo el tipo: el mensaje podría traer datos
        }
      }
    }

    const status = respuesta.status;
    const sufijo = status >= 500 ? 'error' : status >= 400 ? 'rechazada' : (ctx.resultado ?? 'exitosa');
    const filaFin: FilaLog = {
      ocurrido_en: new Date().toISOString(),
      funcion: nombre,
      evento: `${base}_${sufijo}`,
      nivel: sufijo === 'error' ? 'error' : sufijo === 'rechazada' ? 'warning' : 'info',
      status,
      duracion_ms: Date.now() - inicio,
      request_id: ctx.requestId,
      detalle: { ...ctx.detalle, ...(motivo ? { motivo: sinDatosPersonales(motivo) } : {}) },
    };
    escribirConsola(filaFin);

    // Se guarda en segundo plano para no demorar la respuesta.
    const guardado = guardarLogs([filaInicio, filaFin]);
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(guardado);
    else await guardado;

    respuesta.headers.set('x-request-id', ctx.requestId);
    return respuesta;
  });
}

export async function sha256(texto: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const esDni = (v: unknown): v is string => typeof v === 'string' && /^[0-9]{8}$/.test(v);

/* ---------------------------------------------------------------------------
   Padrón de demostración (simula la consulta a RENIEC).
   Los DNIs que no están aquí se aceptan si el formato es válido y el usuario
   escribe sus nombres a mano. Datos ficticios.
--------------------------------------------------------------------------- */
export interface Ciudadano { nombres: string; apellidos: string; fecha_nacimiento: string; fecha_emision: string }

export const PADRON_DEMO: Record<string, Ciudadano> = {
  '12345678': { nombres: 'JUAN CARLOS', apellidos: 'PÉREZ RAMOS', fecha_nacimiento: '1995-08-12', fecha_emision: '2019-03-14' },
  '87654321': { nombres: 'MARÍA ELENA', apellidos: 'QUISPE HUAMÁN', fecha_nacimiento: '1988-02-25', fecha_emision: '2021-07-02' },
  '45678912': { nombres: 'ROSA', apellidos: 'TORRES VILLANUEVA', fecha_nacimiento: '1957-11-03', fecha_emision: '2017-05-20' },
};
