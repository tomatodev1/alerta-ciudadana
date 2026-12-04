import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { evento } from '@/lib/analitica';
import { Mapa } from '@/components/map/Mapa';
import { Button } from '@/components/ui/Button';
import { Cargando } from '@/components/ui/Cargando';
import { Icon } from '@/components/ui/Icon';
import { transcurrido, useAhora } from '@/hooks/useAhora';
import type { Alerta, AlertaEstado, Efectivo, TipoUnidad, Unidad } from '@/types/database.types';
import {
  ETIQUETA_CORTA, ETIQUETA_ESTADO, ETIQUETA_UNIDAD, esActiva, fechaHora, iconoTipo, institucionDe, useInstituciones, useTipos,
} from '@/features/alertas/comun';
import { Dato, LineaTiempo, Tripulacion } from '@/features/alertas/componentes';
import {
  acusarRecibo, ciudadanosDe, esNoAtendida, MOTIVO_NO_DISPONIBLE, PRIORIDAD, textoDisponibilidad, textoRadio, useConfiguracion,
  useTripulaciones, nombreEfectivo, ROL_EFECTIVO, type Ciudadano,
} from './datos';
import { ListaEvidencias } from '@/features/evidencias/ListaEvidencias';

interface Cercana { unidad_id: number; codigo: string; placa: string; base: string; tipo: TipoUnidad; distancia_m: number }

/** Detalle de una alerta para el operador: datos, ciudadano, unidades cercanas y cambio de estado. */
export default function DetalleAlertaCentralPage() {
  const { id = '' } = useParams();
  const { tipos } = useTipos();
  const instituciones = useInstituciones();
  const ahora = useAhora(15_000);
  const { config } = useConfiguracion();
  const tripulaciones = useTripulaciones();

  const [alerta, setAlerta] = useState<Alerta | null>(null);
  const [historial, setHistorial] = useState<AlertaEstado[]>([]);
  const [ciudadano, setCiudadano] = useState<Ciudadano | null>(null);
  const [unidad, setUnidad] = useState<Unidad | null>(null);
  const [cercanas, setCercanas] = useState<Cercana[] | null>(null);
  const [estado, setEstado] = useState<'cargando' | 'ok' | 'no-encontrada'>('cargando');
  const [ocupado, setOcupado] = useState<string | null>(null);   // acción en curso
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [confirmarCancelar, setConfirmarCancelar] = useState(false);

  const cargarUnidades = useCallback(async (a: Alerta) => {
    if (a.unidad_id) {
      const { data } = await supabase.from('unidades').select('*').eq('id', a.unidad_id).maybeSingle();
      setUnidad(data);
    } else setUnidad(null);
    if (esActiva(a.estado)) {
      const { data } = await supabase.rpc('unidades_cercanas', { p_alerta: a.id, p_limite: 5 });
      setCercanas(data ?? []);
    } else setCercanas([]);
  }, []);

  const cargar = useCallback(async () => {
    const [{ data: a }, { data: h }] = await Promise.all([
      supabase.from('alertas').select('*').eq('id', id).maybeSingle(),
      supabase.from('alerta_estados').select('*').eq('alerta_id', id).order('creado_en'),
    ]);
    if (!a) { setEstado('no-encontrada'); return; }
    setAlerta(a);
    setHistorial(h ?? []);
    const c = await ciudadanosDe([a.ciudadano_id]);
    setCiudadano(c.get(a.ciudadano_id) ?? null);
    await cargarUnidades(a);
    setEstado('ok');
    if (a.estado === 'enviada') void acusarRecibo(a.id);
  }, [id, cargarUnidades]);

  useEffect(() => { void cargar(); }, [cargar]);

  // Tiempo real: otro operador (o el sistema) puede cambiar la alerta
  useEffect(() => {
    if (!id) return;
    const canal = supabase
      .channel(`central-alerta-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'alertas', filter: `id=eq.${id}` }, (p) => {
        const a = p.new as Alerta;
        setAlerta(a);
        void cargarUnidades(a);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alerta_estados', filter: `alerta_id=eq.${id}` }, (p) => {
        const fila = p.new as AlertaEstado;
        setHistorial((h) => (h.some((x) => x.id === fila.id) ? h : [...h, fila]));
      })
      .subscribe();
    return () => { void supabase.removeChannel(canal); };
  }, [id, cargarUnidades]);

  async function cambiar(accion: string, cambios: Partial<Pick<Alerta, 'estado' | 'unidad_id'>>, mensaje: string) {
    if (!alerta) return;
    setOcupado(accion);
    setError('');
    setAviso('');
    const { data, error: e } = await supabase.from('alertas').update(cambios).eq('id', alerta.id).select('*').maybeSingle();
    setOcupado(null);
    setConfirmarCancelar(false);
    if (e || !data) {
      setError(/cerrada|disponible|institución/.test(e?.message ?? '') ? e!.message : 'No se pudo actualizar la alerta. Inténtalo de nuevo.');
      if (e?.message.includes('disponible')) void cargarUnidades(alerta);
      return;
    }
    setAlerta(data);
    evento('central_cambio_alerta', {
      accion,
      estado: data.estado,
      institucion: instituciones.find((i) => i.id === institucionDe(tipos?.find((t) => t.id === data.tipo_id)))?.codigo,
      minutos_desde_recepcion: Math.round((Date.now() - new Date(data.recibida_en).getTime()) / 60_000),
    });
    void cargarUnidades(data);
    setAviso(mensaje);
  }

  if (estado === 'cargando') return <Cargando texto="Cargando la alerta…" />;
  if (estado === 'no-encontrada' || !alerta) {
    return (
      <div className="contenedor">
        <div className="card"><h1>No encontramos esta alerta</h1><Link to="/central" className="btn btn-primario">Volver a la bandeja</Link></div>
      </div>
    );
  }

  const tipo = tipos?.find((t) => t.id === alerta.tipo_id);
  const institucion = instituciones.find((i) => i.id === institucionDe(tipo)) ?? instituciones[0];
  const p = tipo?.prioridad ?? 2;
  const activa = esActiva(alerta.estado);
  const posUnidad = unidad?.latitud != null && unidad.longitud != null ? { lat: unidad.latitud, lng: unidad.longitud } : null;

  return (
    <div className="contenedor detalle-central">
      <div className="detalle-cabecera">
        <Link to="/central" className="enlace"><Icon name="arrow-left" size={16} />&nbsp;Bandeja</Link>
        <div className="fila-entre">
          <div className="fila-icono">
            <span className="icono-tipo" aria-hidden="true"><Icon name={iconoTipo(tipo?.icono ?? '')} size={22} /></span>
            <div>
              <h1 className="h-titulo">{tipo?.nombre ?? 'Alerta'} <span className="codigo-chico">{alerta.codigo}</span></h1>
              <p className="texto-chico">
                <span className="insignia institucion"><Icon name={iconoTipo(institucion.icono)} size={14} /> {institucion.nombre_corto} · {institucion.telefono}</span>{' '}
                <span className={`insignia prioridad p${p}`}>Prioridad {PRIORIDAD[p].toLowerCase()}</span>
                {' '}Recibida {transcurrido(alerta.recibida_en, ahora)} · {fechaHora(alerta.recibida_en)}
                {alerta.activada_por_voz && ' · activada por voz'}
              </p>
            </div>
          </div>
          <span className="fila-icono">
            {esNoAtendida(alerta) && <span className="insignia grande no-atendida">No atendida</span>}
            <span className={`insignia grande estado-${alerta.estado}`}>{ETIQUETA_CORTA[alerta.estado]}</span>
          </span>
        </div>
      </div>

      <div aria-live="polite">
        {aviso && <p className="caja caja-ok" role="status"><Icon name="check-circle" /> {aviso}</p>}
        {error && <p className="alerta-form" role="alert">{error}</p>}
      </div>

      <div className="detalle-grilla">
        <div className="detalle-col">
          <section className="card" aria-labelledby="t-ciudadano">
            <h2 id="t-ciudadano" className="lbl">CIUDADANO</h2>
            {ciudadano ? (
              <dl className="detalle">
                <Dato icono="user" etiqueta="Nombre" valor={`${ciudadano.nombres} ${ciudadano.apellidos}`}
                  extra={ciudadano.estado_verificacion === 'verificada' ? 'Identidad verificada (DNI, SMS y selfie)' : 'Sin verificar'} />
                <Dato icono="id" etiqueta="DNI" valor={ciudadano.dni} />
                <Dato icono="phone" etiqueta="Celular" valor={ciudadano.celular.replace(/^\+51(\d{3})(\d{3})(\d{3})$/, '+51 $1 $2 $3')} />
              </dl>
            ) : <p className="texto-chico">Sin datos del ciudadano.</p>}
            {ciudadano && <a href={`tel:${ciudadano.celular}`} className="btn btn-contorno btn-bloque"><Icon name="phone" /> Llamar al ciudadano</a>}
          </section>

          <section className="card" aria-labelledby="t-ubicacion">
            <h2 id="t-ubicacion" className="lbl">UBICACIÓN</h2>
            <dl className="detalle">
              <Dato icono="map-pin" etiqueta="Dirección aproximada" valor={alerta.direccion ?? 'Sin dirección'}
                extra={`${alerta.latitud.toFixed(5)}, ${alerta.longitud.toFixed(5)} · ${alerta.ubicacion_manual ? 'ajustada manualmente por el ciudadano' : alerta.precision_m ? `GPS ±${Math.round(alerta.precision_m)} m` : 'GPS'}`} />
              <Dato icono="clock" etiqueta="Generada en el dispositivo" valor={fechaHora(alerta.generada_en)} />
            </dl>
          </section>

          <section className="card" aria-labelledby="t-evidencias">
            <h2 id="t-evidencias" className="lbl">EVIDENCIAS DEL CIUDADANO</h2>
            <ListaEvidencias alertaId={alerta.id} vacio="El ciudadano aún no adjuntó evidencias." />
          </section>

          <section className="card" aria-labelledby="t-historial">
            <h2 id="t-historial" className="lbl">HISTORIAL</h2>
            <LineaTiempo alerta={alerta} historial={historial} />
          </section>
        </div>

        <div className="detalle-col">
          <section className="card tarjeta-mapa" aria-label="Mapa de la alerta">
            <Mapa pin={{ lat: alerta.latitud, lng: alerta.longitud }} unidad={posUnidad}
              precision={alerta.ubicacion_manual ? null : alerta.precision_m}
              etiqueta="Mapa con la ubicación de la alerta y la unidad asignada" className="mapa-estado" />
          </section>

          {activa ? (
            <section className="card acciones-central" aria-labelledby="t-acciones">
              <h2 id="t-acciones" className="lbl">GESTIONAR ALERTA</h2>

              {unidad && <UnidadAsignada unidad={unidad} efectivos={tripulaciones.get(unidad.id)} />}

              {!unidad && config && (
                <p className="caja" style={{ margin: 0 }}>
                  <Icon name="alert" />
                  <span>
                    <strong>No atendida: sin patrullero asignado.</strong>{' '}
                    {config.asignacion_automatica
                      ? `No hay patrulleros disponibles dentro de ${textoRadio(config.radio_asignacion_m)}. Se asignará solo en cuanto uno del radio quede disponible, o asígnalo a mano.`
                      : 'La asignación automática está desactivada: asígnalo a mano.'}
                  </span>
                </p>
              )}

              {(alerta.estado === 'enviada' || alerta.estado === 'recibida') && (
                <Button variante="contorno" className="btn-bloque" cargando={ocupado === 'evaluar'}
                  onClick={() => cambiar('evaluar', { estado: 'en_evaluacion' }, 'La alerta pasó a "En evaluación".')}>
                  <Icon name="search" /> Pasar a evaluación
                </Button>
              )}

              <div>
                <h3 className="h-chico">{unidad ? 'Cambiar unidad' : 'Asignar unidad'} <small className="texto-chico">({institucion.nombre_corto}, disponibles más cercanas)</small></h3>
                {!cercanas ? <p className="texto-chico"><span className="spinner spinner-sm" /> Buscando unidades…</p>
                  : cercanas.length === 0 ? <p className="texto-chico">No hay unidades de {institucion.nombre_corto} disponibles en este momento.</p>
                  : (
                    <ul className="lista-unidades">
                      {cercanas.map((u) => (
                        <li key={u.unidad_id}>
                          <div className="fila-entre">
                            <span>
                              <strong>{ETIQUETA_UNIDAD[u.tipo]} {u.codigo} · {u.placa}</strong>
                              <small>
                                {u.base} · a {(u.distancia_m / 1000).toFixed(1)} km
                                {config && u.distancia_m > config.radio_asignacion_m ? ' (fuera del radio automático)' : ''}
                              </small>
                            </span>
                            <Button className="btn-chico" cargando={ocupado === `unidad-${u.unidad_id}`} disabled={!!ocupado}
                              onClick={() => cambiar(`unidad-${u.unidad_id}`, { unidad_id: u.unidad_id, estado: 'en_atencion' }, `${ETIQUETA_UNIDAD[u.tipo]} ${u.codigo} asignada. El ciudadano ya ve a su personal.`)}>
                              Asignar
                            </Button>
                          </div>
                          <details className="ver-tripulacion">
                            <summary>Ver personal</summary>
                            <ListaTripulacion unidadId={u.unidad_id} efectivos={tripulaciones.get(u.unidad_id)} />
                          </details>
                        </li>
                      ))}
                    </ul>
                  )}
              </div>

              {alerta.estado === 'en_atencion' && (
                <Button className="btn-bloque" cargando={ocupado === 'finalizar'} disabled={!!ocupado}
                  onClick={() => cambiar('finalizar', { estado: 'finalizada' }, 'Atención finalizada. La unidad quedó disponible.')}>
                  <Icon name="check-circle" /> Finalizar atención
                </Button>
              )}

              {!confirmarCancelar ? (
                <Button variante="texto" onClick={() => setConfirmarCancelar(true)} disabled={!!ocupado}>
                  Cancelar alerta (falsa o duplicada)
                </Button>
              ) : (
                <div className="caja caja-error" role="alertdialog" aria-labelledby="t-cancelar">
                  <Icon name="alert" />
                  <div>
                    <strong id="t-cancelar">¿Cancelar la alerta {alerta.codigo}?</strong>
                    <p>El ciudadano verá que fue cancelada. Esta acción no se puede deshacer.</p>
                    <div className="acciones-fila" style={{ marginTop: 12 }}>
                      <Button variante="contorno" className="btn-chico" cargando={ocupado === 'cancelar'} autoFocus
                        onClick={() => cambiar('cancelar', { estado: 'cancelada' }, 'La alerta fue cancelada.')}>Sí, cancelar</Button>
                      <Button variante="texto" className="btn-chico" onClick={() => setConfirmarCancelar(false)}>No</Button>
                    </div>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <section className="card">
              <p className="lbl">ALERTA CERRADA</p>
              <p className="muted" style={{ margin: 0 }}>
                {ETIQUETA_ESTADO[alerta.estado]}{alerta.finalizada_en ? ` · ${fechaHora(alerta.finalizada_en)}` : ''}. Ya no se puede modificar.
              </p>
              {unidad && <div style={{ marginTop: 12 }}><UnidadAsignada unidad={unidad} /></div>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Unidad asignada con su tipo, sede y el personal que va en ella. */
function UnidadAsignada({ unidad, efectivos }: { unidad: Unidad; efectivos?: Efectivo[] }) {
  return (
    <div className="unidad-asignada">
      <div className="fila-icono">
        <Icon name="car" />
        <div>
          <strong>{ETIQUETA_UNIDAD[unidad.tipo]} {unidad.codigo} · Placa {unidad.placa}</strong>
          <p className="texto-chico">
            {unidad.sede ?? '—'} · {textoDisponibilidad(unidad.estado)}
            {MOTIVO_NO_DISPONIBLE[unidad.estado] && ` (${MOTIVO_NO_DISPONIBLE[unidad.estado]})`}
          </p>
        </div>
      </div>
      <p className="lbl" style={{ margin: '10px 0 4px' }}>PERSONAL EN LA UNIDAD</p>
      <ListaTripulacion unidadId={unidad.id} efectivos={efectivos} />
    </div>
  );
}

/**
 * Tripulación de una unidad. Las unidades policiales usan los efectivos (con CIP) que registra la
 * asignación automática en alerta_efectivos; Bomberos, SAMU y Línea 100 usan la tabla `personal`.
 */
function ListaTripulacion({ unidadId, efectivos }: { unidadId: number; efectivos?: Efectivo[] }) {
  if (efectivos?.length) {
    return (
      <ul className="tripulacion" aria-label="Efectivos de la unidad">
        {efectivos.map((e) => (
          <li key={e.id}>
            <span className={`avatar-chico${e.rol === 'jefe' ? ' jefe' : ''}`} aria-hidden="true">{(e.nombres[0] ?? '') + (e.apellidos[0] ?? '')}</span>
            <span className="tripulacion-texto">
              <strong>{nombreEfectivo(e)}</strong>
              <small>{e.rol ? ROL_EFECTIVO[e.rol] : 'Sin rol'} · CIP {e.cip}</small>
            </span>
          </li>
        ))}
      </ul>
    );
  }
  return <Tripulacion unidadId={unidadId} />;
}
