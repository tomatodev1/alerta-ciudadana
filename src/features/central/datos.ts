import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Alerta, Configuracion, Efectivo, EstadoUnidad, Perfil, RolEfectivo, Unidad } from '@/types/database.types';
import { esActiva } from '@/features/alertas/comun';

export type Ciudadano = Pick<Perfil, 'id' | 'nombres' | 'apellidos' | 'dni' | 'celular' | 'estado_verificacion'>;
export type AlertaBandeja = Alerta & { ciudadano: Ciudadano | null };

const CAMPOS_CIUDADANO = 'id, nombres, apellidos, dni, celular, estado_verificacion';

export const PRIORIDAD: Record<number, string> = { 1: 'Alta', 2: 'Media', 3: 'Baja' };

/** "No atendida": alerta abierta que todavía no tiene un patrullero asignado. */
export const esNoAtendida = (a: Pick<Alerta, 'estado' | 'unidad_id'>) => esActiva(a.estado) && a.unidad_id === null;

/**
 * El patrullero tiene 2 estados para el operador: Disponible / No disponible.
 * En la base, 'en_ruta', 'en_atencion' y 'fuera_de_servicio' son "No disponible".
 */
export const estaDisponible = (estado: EstadoUnidad) => estado === 'disponible';
export const textoDisponibilidad = (estado: EstadoUnidad) => (estaDisponible(estado) ? 'Disponible' : 'No disponible');
export const MOTIVO_NO_DISPONIBLE: Record<EstadoUnidad, string> = {
  disponible: '',
  en_ruta: 'atendiendo una emergencia',
  en_atencion: 'atendiendo una emergencia',
  fuera_de_servicio: 'fuera de servicio',
};

/** Marca un patrullero como Disponible o No disponible (la base impide cambiarlo si está atendiendo). */
export async function cambiarDisponibilidad(unidadId: number, disponible: boolean) {
  const { error } = await supabase.from('unidades')
    .update({ estado: disponible ? 'disponible' : 'fuera_de_servicio' })
    .eq('id', unidadId);
  if (!error) return null;
  return error.message.includes('atendiendo') ? error.message : 'No se pudo cambiar el estado del patrullero.';
}

/** Radio y activación de la asignación automática; se actualiza en tiempo real. */
export function useConfiguracion() {
  const [config, setConfig] = useState<Configuracion | null>(null);

  useEffect(() => {
    void supabase.from('configuracion').select('*').maybeSingle().then(({ data }) => setConfig(data));
    const canal = supabase.channel('central-configuracion')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'configuracion' }, (p) => setConfig(p.new as Configuracion))
      .subscribe();
    return () => { void supabase.removeChannel(canal); };
  }, []);

  const guardar = useCallback(async (cambios: Partial<Pick<Configuracion, 'asignacion_automatica' | 'radio_asignacion_m'>>) => {
    const { data, error } = await supabase.from('configuracion').update(cambios).eq('id', true).select('*').maybeSingle();
    if (error || !data) return 'No se pudo guardar la configuración.';
    setConfig(data);
    return null;
  }, []);

  return { config, guardar };
}

export const ROL_EFECTIVO: Record<RolEfectivo, string> = { jefe: 'Jefe de patrulla', conductor: 'Conductor', apoyo: 'Apoyo' };
const ORDEN_ROL: Record<RolEfectivo, number> = { jefe: 0, conductor: 1, apoyo: 2 };
export const nombreEfectivo = (e: Pick<Efectivo, 'grado' | 'nombres' | 'apellidos'>) => `${e.grado} ${e.nombres} ${e.apellidos}`;
export const ordenarPorRol = <T extends { rol: RolEfectivo | null }>(lista: T[]) =>
  [...lista].sort((a, b) => ORDEN_ROL[a.rol ?? 'apoyo'] - ORDEN_ROL[b.rol ?? 'apoyo']);

/** Tripulación actual de cada unidad (efectivos activos), agrupada por unidad_id. */
export function useTripulaciones() {
  const [porUnidad, setPorUnidad] = useState<Map<number, Efectivo[]>>(new Map());
  useEffect(() => {
    void supabase.from('efectivos').select('*').eq('activo', true).not('unidad_id', 'is', null).then(({ data }) => {
      const m = new Map<number, Efectivo[]>();
      (data ?? []).forEach((e) => m.set(e.unidad_id!, [...(m.get(e.unidad_id!) ?? []), e]));
      m.forEach((lista, k) => m.set(k, ordenarPorRol(lista)));
      setPorUnidad(m);
    });
  }, []);
  return porUnidad;
}

export const textoRadio =(m: number) => (m >= 1000 ? `${(m / 1000).toLocaleString('es-PE', { maximumFractionDigits: 1 })} km` : `${m} m`);

/**
 * Acuse de recibo: cuando la alerta llega a la pantalla de un operador conectado pasa a
 * "recibida". El filtro estado = 'enviada' evita pisar cambios si dos operadores la ven a la vez.
 */
export async function acusarRecibo(id: string) {
  await supabase.from('alertas').update({ estado: 'recibida' }).eq('id', id).eq('estado', 'enviada');
}

export async function ciudadanosDe(ids: string[]): Promise<Map<string, Ciudadano>> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return new Map();
  const { data } = await supabase.from('perfiles').select(CAMPOS_CIUDADANO).in('id', unicos);
  return new Map((data ?? []).map((c) => [c.id, c as Ciudadano]));
}

/** Pitido corto con Web Audio (sin archivos). El navegador lo permite tras la primera interacción. */
export function sonarAviso() {
  try {
    const ctx = new AudioContext();
    [0, 0.22].forEach((t, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = i ? 660 : 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.2);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch { /* sin audio */ }
}

/** Bandeja en tiempo real: alertas (con su ciudadano) y unidades. */
export function useBandeja({ sonido }: { sonido: boolean }) {
  const [alertas, setAlertas] = useState<AlertaBandeja[] | null>(null);
  const [unidades, setUnidades] = useState<Unidad[]>([]);
  const [enVivo, setEnVivo] = useState(false);
  const [nuevas, setNuevas] = useState<Set<string>>(new Set());
  const sonidoRef = useRef(sonido);
  sonidoRef.current = sonido;

  const cargar = useCallback(async () => {
    const [{ data: a }, { data: u }] = await Promise.all([
      supabase.from('alertas').select('*').order('recibida_en', { ascending: false }).limit(200),
      supabase.from('unidades').select('*').order('codigo'),
    ]);
    const lista = a ?? [];
    const ciudadanos = await ciudadanosDe(lista.map((x) => x.ciudadano_id));
    setAlertas(lista.map((x) => ({ ...x, ciudadano: ciudadanos.get(x.ciudadano_id) ?? null })));
    setUnidades(u ?? []);
    lista.filter((x) => x.estado === 'enviada').forEach((x) => void acusarRecibo(x.id));
  }, []);

  useEffect(() => { void cargar(); }, [cargar]);

  useEffect(() => {
    const canal = supabase
      .channel('central-bandeja')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alertas' }, async (p) => {
        const nueva = p.new as Alerta;
        const ciudadanos = await ciudadanosDe([nueva.ciudadano_id]);
        setAlertas((prev) => (prev?.some((x) => x.id === nueva.id) ? prev
          : [{ ...nueva, ciudadano: ciudadanos.get(nueva.ciudadano_id) ?? null }, ...(prev ?? [])]));
        setNuevas((s) => new Set(s).add(nueva.id));
        if (sonidoRef.current) sonarAviso();
        void acusarRecibo(nueva.id);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'alertas' }, (p) => {
        const act = p.new as Alerta;
        setAlertas((prev) => prev?.map((x) => (x.id === act.id ? { ...x, ...act } : x)) ?? prev);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'unidades' }, (p) => {
        const act = p.new as Unidad;
        setUnidades((prev) => prev.map((x) => (x.id === act.id ? act : x)));
      })
      .subscribe((s) => setEnVivo(s === 'SUBSCRIBED'));
    return () => { void supabase.removeChannel(canal); };
  }, []);

  const marcarVista = useCallback((id: string) => {
    setNuevas((s) => { if (!s.has(id)) return s; const n = new Set(s); n.delete(id); return n; });
  }, []);

  return { alertas, unidades, enVivo, nuevas, marcarVista, recargar: cargar };
}
