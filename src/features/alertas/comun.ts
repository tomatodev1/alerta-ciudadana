import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { IconName } from '@/components/ui/Icon';
import type { EstadoAlerta, Institucion, TipoIncidente, TipoUnidad } from '@/types/database.types';

/** Ícono guardado en tipos_incidente.icono / instituciones.icono → ícono del sistema. */
export function iconoTipo(icono: string): IconName {
  const mapa: Record<string, IconName> = {
    wallet: 'wallet', 'user-x': 'user-x', car: 'car', alert: 'alert', megaphone: 'megaphone', more: 'more',
    flame: 'flame', lifebuoy: 'lifebuoy', wind: 'wind', 'heart-pulse': 'heart-pulse', bed: 'bed', bandage: 'bandage',
    'home-alert': 'home-alert', 'shield-alert': 'shield-alert', baby: 'baby', shield: 'shield', users: 'users',
  };
  return mapa[icono] ?? 'alert';
}

/** Nombre de cada tipo de unidad ("Patrullero", "Ambulancia"…). */
export const ETIQUETA_UNIDAD: Record<TipoUnidad, string> = {
  patrullero: 'Patrullero',
  motorizado: 'Motorizado',
  autobomba: 'Autobomba',
  unidad_rescate: 'Unidad de rescate',
  ambulancia: 'Ambulancia',
  equipo_intervencion: 'Equipo de intervención',
};

/** Institución de un tipo (los tipos guardados antes de esta versión no la traen: son de la Policía). */
export const institucionDe = (tipo?: Pick<TipoIncidente, 'institucion_id'> | null) => tipo?.institucion_id ?? 1;

/* Instituciones: Policía, Bomberos, SAMU y Línea 100. Respaldo si no hay conexión. */
export const INSTITUCIONES_RESPALDO: Institucion[] = [
  { id: 1, codigo: 'pnp', nombre: 'Policía Nacional del Perú', nombre_corto: 'Policía', telefono: '105', icono: 'shield', orden: 1 },
  { id: 2, codigo: 'bomberos', nombre: 'Cuerpo General de Bomberos Voluntarios del Perú', nombre_corto: 'Bomberos', telefono: '116', icono: 'flame', orden: 2 },
  { id: 3, codigo: 'samu', nombre: 'SAMU – Sistema de Atención Móvil de Urgencias', nombre_corto: 'SAMU', telefono: '106', icono: 'heart-pulse', orden: 3 },
  { id: 4, codigo: 'linea100', nombre: 'Línea 100 – Programa Nacional Warmi Ñan (MIMP)', nombre_corto: 'Línea 100', telefono: '100', icono: 'users', orden: 4 },
];
let cacheInstituciones: Institucion[] | null = null;

export function useInstituciones() {
  const [instituciones, setInstituciones] = useState<Institucion[]>(cacheInstituciones ?? INSTITUCIONES_RESPALDO);
  useEffect(() => {
    if (cacheInstituciones) return;
    supabase.from('instituciones').select('*').order('orden').then(({ data }) => {
      if (!data?.length) return;
      cacheInstituciones = data;
      setInstituciones(data);
    });
  }, []);
  return instituciones;
}

/** Orden de la línea de tiempo (RF-10). "cancelada" se muestra aparte. */
export const ORDEN_ESTADOS: EstadoAlerta[] = ['enviada', 'recibida', 'en_evaluacion', 'en_atencion', 'finalizada'];

export const ETIQUETA_ESTADO: Record<EstadoAlerta, string> = {
  enviada: 'Enviada',
  recibida: 'Recibida por la central',
  en_evaluacion: 'En evaluación',
  en_atencion: 'En atención',
  finalizada: 'Finalizada',
  cancelada: 'Cancelada',
};

/** Etiqueta corta para listas e insignias. */
export const ETIQUETA_CORTA: Record<EstadoAlerta, string> = { ...ETIQUETA_ESTADO, recibida: 'Recibida' };

export const esActiva = (e: EstadoAlerta) => e !== 'finalizada' && e !== 'cancelada';

const ZONA = 'America/Lima';
export const hora = (iso: string, segundos = false) =>
  new Date(iso).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', ...(segundos ? { second: '2-digit' } : {}), hour12: false, timeZone: ZONA });
export const fechaCorta = (iso: string) =>
  new Date(iso).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', timeZone: ZONA });
export const fechaLarga = (iso: string) =>
  new Date(iso).toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: ZONA });
export const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: ZONA });

/* Catálogo de tipos: se lee una vez por sesión y se guarda en el navegador para usarlo sin conexión. */
const CLAVE_TIPOS = 'ac-tipos-incidente';
let cacheTipos: TipoIncidente[] | null = null;

function tiposGuardados(): TipoIncidente[] | null {
  try { return JSON.parse(localStorage.getItem(CLAVE_TIPOS) ?? 'null'); } catch { return null; }
}

export function useTipos() {
  const [tipos, setTipos] = useState<TipoIncidente[] | null>(cacheTipos ?? tiposGuardados());
  const [error, setError] = useState(false);

  useEffect(() => {
    if (cacheTipos) return;
    supabase.from('tipos_incidente').select('*').order('id').then(({ data, error: e }) => {
      if (e || !data?.length) {
        const guardados = tiposGuardados();
        if (guardados?.length) setTipos(guardados); else setError(true);
        return;
      }
      cacheTipos = data;
      try { localStorage.setItem(CLAVE_TIPOS, JSON.stringify(data)); } catch { /* sin almacenamiento */ }
      setTipos(data);
    });
  }, []);

  return { tipos, error };
}
