import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { Mapa } from '@/components/map/Mapa';
import { ETIQUETA_CORTA, ETIQUETA_ESTADO, fechaHora } from '@/features/alertas/comun';
import { PRIORIDAD, ROL_EFECTIVO, esNoAtendida, nombreEfectivo, ordenarPorRol, textoDisponibilidad } from '@/features/central/datos';
import type { Alerta, AlertaEstado, CanalEnvio, Comisaria, Efectivo, Evidencia, Perfil, RolEfectivo, TipoIncidente, Unidad } from '@/types/database.types';
import { zonaDe } from './zonas';

type Ciudadano = Pick<Perfil, 'nombres' | 'apellidos' | 'dni' | 'celular' | 'correo' | 'estado_verificacion'>;
type EvidenciaUrl = Evidencia & { url: string | null };
interface Detalle {
  alerta: Alerta;
  historial: AlertaEstado[];
  ciudadano: Ciudadano | null;
  unidad: Unidad | null;
  comisaria: Pick<Comisaria, 'nombre' | 'distrito' | 'telefono'> | null;
  operador: string | null;
  evidencias: EvidenciaUrl[];
  tripulacion: Tripulante[];
}
/** Efectivo con el rol que tuvo en esta atención. */
type Tripulante = Efectivo & { rol: RolEfectivo };

const CANAL: Record<CanalEnvio, string> = {
  web: 'Aplicación web',
  reintento_sin_conexion: 'Reintento automático (se envió sin conexión)',
  sms_asistido: 'SMS asistido',
};

const minutosEntre = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 60_000;
const duracion = (min: number) => (min < 1 ? `${Math.round(min * 60)} s` : min < 60 ? `${min.toFixed(1)} min` : `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`);

/** Efectivos que atendieron la alerta (con el rol que tenían en ese momento). */
async function cargarTripulacion(alertaId: string): Promise<Tripulante[]> {
  const { data: atenciones, error } = await supabase.from('alerta_efectivos').select('efectivo_id, rol').eq('alerta_id', alertaId);
  if (error || !atenciones?.length) return [];
  const { data: efectivos } = await supabase.from('efectivos').select('*').in('id', atenciones.map((x) => x.efectivo_id));
  return ordenarPorRol((efectivos ?? []).map((e) => ({ ...e, rol: atenciones.find((x) => x.efectivo_id === e.id)!.rol })));
}

async function cargarDetalle(id: string): Promise<Detalle | null> {
  const [{ data: alerta }, { data: historial }, { data: evidencias }] = await Promise.all([
    supabase.from('alertas').select('*').eq('id', id).maybeSingle(),
    supabase.from('alerta_estados').select('*').eq('alerta_id', id).order('creado_en'),
    supabase.from('evidencias').select('*').eq('alerta_id', id).order('creado_en'),
  ]);
  if (!alerta) return null;

  const [{ data: ciudadano }, { data: unidad }, { data: operador }, firmadas] = await Promise.all([
    supabase.from('perfiles').select('nombres, apellidos, dni, celular, correo, estado_verificacion').eq('id', alerta.ciudadano_id).maybeSingle(),
    alerta.unidad_id ? supabase.from('unidades').select('*').eq('id', alerta.unidad_id).maybeSingle() : Promise.resolve({ data: null }),
    alerta.operador_id ? supabase.from('perfiles').select('nombres, apellidos').eq('id', alerta.operador_id).maybeSingle() : Promise.resolve({ data: null }),
    evidencias?.length
      ? supabase.storage.from('evidencias').createSignedUrls(evidencias.map((e) => e.ruta_storage), 3600)
      : Promise.resolve({ data: [] as { path: string | null; signedUrl: string }[] }),
  ]);
  const [{ data: comisaria }, tripulacion] = await Promise.all([
    unidad
      ? supabase.from('comisarias').select('nombre, distrito, telefono').eq('id', unidad.comisaria_id).maybeSingle()
      : Promise.resolve({ data: null }),
    cargarTripulacion(id),
  ]);

  return {
    tripulacion,
    alerta,
    historial: historial ?? [],
    ciudadano: ciudadano as Ciudadano | null,
    unidad: unidad as Unidad | null,
    comisaria,
    operador: operador ? `${operador.nombres} ${operador.apellidos}` : null,
    evidencias: (evidencias ?? []).map((e) => ({ ...e, url: firmadas.data?.find((f) => f.path === e.ruta_storage)?.signedUrl ?? null })),
  };
}

interface Props {
  alertaId: string;
  tipo: TipoIncidente | undefined;
  onCerrar: () => void;
}

/**
 * Detalle completo de una alerta del dashboard: tiempos, ubicación, ciudadano,
 * patrullero, evidencias e historial. Ventana modal accesible (Esc cierra, foco atrapado).
 */
export function DetalleAlertaModal({ alertaId, tipo, onCerrar }: Props) {
  const [detalle, setDetalle] = useState<Detalle | null | 'error'>(null);
  const caja = useRef<HTMLDivElement>(null);
  const cerrarRef = useRef<HTMLButtonElement>(null);
  const alCerrar = useRef(onCerrar);
  alCerrar.current = onCerrar;

  useEffect(() => {
    let vigente = true;
    setDetalle(null);
    cargarDetalle(alertaId)
      .then((d) => { if (vigente) setDetalle(d ?? 'error'); })
      .catch(() => { if (vigente) setDetalle('error'); });
    return () => { vigente = false; };
  }, [alertaId]);

  // Foco, Esc, foco atrapado dentro del modal y bloqueo del scroll de la página.
  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    cerrarRef.current?.focus();
    document.body.classList.add('modal-open');
    const teclado = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); alCerrar.current(); return; }
      if (e.key !== 'Tab' || !caja.current) return;
      const focos = [...caja.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), video, audio, [tabindex]:not([tabindex="-1"])')];
      if (!focos.length) return;
      const [primero, ultimo] = [focos[0], focos[focos.length - 1]];
      if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
    };
    document.addEventListener('keydown', teclado);
    return () => {
      document.removeEventListener('keydown', teclado);
      document.body.classList.remove('modal-open');
      anterior?.focus();
    };
  }, []);

  const d = detalle && detalle !== 'error' ? detalle : null;
  const a = d?.alerta;
  const asignacion = d?.historial.find((h) => h.estado === 'en_atencion');
  const cierre = d?.historial.find((h) => h.estado === 'finalizada' || h.estado === 'cancelada');
  const automatica = asignacion?.nota?.includes('automática') ?? false;
  const zona = a ? zonaDe(a.direccion) : null;
  const prioridad = tipo?.prioridad ?? 2;

  return (
    <>
      <div className="modal fade show d-block" role="dialog" aria-modal="true" aria-labelledby="tDetalleAlerta"
        onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
        <div className="modal-dialog modal-xl modal-dialog-scrollable modal-fullscreen-lg-down" ref={caja}>
          <div className="modal-content">
            <div className="modal-header">
              <div>
                <h2 className="modal-title h5 fw-bold mb-1" id="tDetalleAlerta">
                  {tipo?.nombre ?? 'Alerta'} <span className="font-monospace fw-normal text-muted-ac">{a?.codigo ?? ''}</span>
                </h2>
                {a && (
                  <div className="d-flex flex-wrap gap-2">
                    <EstadoDetalle alerta={a} />
                    <span className={`badge badge-prioridad p${prioridad}`}>Prioridad {PRIORIDAD[prioridad].toLowerCase()}</span>
                    {a.activada_por_voz && <span className="badge text-bg-light border"><i className="bi bi-mic" aria-hidden="true"></i> Activada por voz</span>}
                  </div>
                )}
              </div>
              <button ref={cerrarRef} type="button" className="btn btn-cerrar-modal" onClick={onCerrar} aria-label="Cerrar el detalle">
                <i className="bi bi-x-lg" aria-hidden="true"></i>
              </button>
            </div>

            <div className="modal-body" aria-live="polite">
              {detalle === null && <p className="text-muted-ac mb-0"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Cargando el detalle…</p>}
              {detalle === 'error' && <p className="alert alert-danger mb-0" role="alert">No se pudo cargar esta alerta. Inténtalo de nuevo.</p>}

              {d && a && zona && (
                <div className="row g-3">
                  {/* Tiempos */}
                  <div className="col-12">
                    <section className="detalle-bloque" aria-labelledby="tTiempos">
                      <h3 id="tTiempos" className="detalle-titulo"><i className="bi bi-stopwatch" aria-hidden="true"></i> Tiempos de la atención</h3>
                      <div className="row g-2 detalle-tiempos">
                        <Tiempo titulo="Generada en el celular" valor={fechaHora(a.generada_en)} />
                        <Tiempo titulo="Recibida por el sistema" valor={fechaHora(a.recibida_en)} />
                        <Tiempo titulo="Patrullero asignado" valor={asignacion ? fechaHora(asignacion.creado_en) : '—'}
                          sub={asignacion ? `a los ${duracion(minutosEntre(a.recibida_en, asignacion.creado_en))}` : esNoAtendida(a) ? 'Aún sin patrullero' : undefined} />
                        <Tiempo titulo={a.estado === 'cancelada' ? 'Cancelada' : 'Finalizada'}
                          valor={a.finalizada_en ? fechaHora(a.finalizada_en) : cierre ? fechaHora(cierre.creado_en) : '—'}
                          sub={a.estado === 'finalizada' && a.finalizada_en ? `Respuesta total: ${duracion(minutosEntre(a.recibida_en, a.finalizada_en))}` : undefined} />
                      </div>
                    </section>
                  </div>

                  {/* Ubicación */}
                  <div className="col-lg-7">
                    <section className="detalle-bloque h-100" aria-labelledby="tUbicacion">
                      <h3 id="tUbicacion" className="detalle-titulo"><i className="bi bi-geo-alt" aria-hidden="true"></i> Ubicación</h3>
                      <dl className="detalle-lista">
                        <Fila t="Dirección aproximada" v={a.direccion ?? 'Sin dirección'} />
                        <Fila t="Zona / distrito" v={`${zona.zona}${zona.distrito !== '—' ? ` · ${zona.distrito}` : ''}`} />
                        <Fila t="Coordenadas" v={`${a.latitud.toFixed(5)}, ${a.longitud.toFixed(5)}`} />
                        <Fila t="Precisión" v={a.ubicacion_manual ? 'Ajustada a mano por el ciudadano' : a.precision_m ? `GPS ±${Math.round(a.precision_m)} m` : 'GPS'} />
                      </dl>
                      <Mapa pin={{ lat: a.latitud, lng: a.longitud }} zoom={15}
                        unidad={d.unidad?.latitud != null && d.unidad.longitud != null ? { lat: d.unidad.latitud, lng: d.unidad.longitud } : null}
                        precision={a.ubicacion_manual ? null : a.precision_m}
                        etiqueta="Mapa con la ubicación de la alerta y del patrullero asignado" className="mapa-detalle" />
                      <a className="small d-inline-flex align-items-center gap-1 mt-2 enlace-ac" target="_blank" rel="noreferrer"
                        href={`https://www.openstreetmap.org/?mlat=${a.latitud}&mlon=${a.longitud}#map=17/${a.latitud}/${a.longitud}`}>
                        <i className="bi bi-box-arrow-up-right" aria-hidden="true"></i> Abrir en OpenStreetMap (pestaña nueva)
                      </a>
                    </section>
                  </div>

                  <div className="col-lg-5 d-flex flex-column gap-3">
                    {/* Ciudadano */}
                    <section className="detalle-bloque" aria-labelledby="tCiudadano">
                      <h3 id="tCiudadano" className="detalle-titulo"><i className="bi bi-person" aria-hidden="true"></i> Ciudadano</h3>
                      {d.ciudadano ? (
                        <dl className="detalle-lista">
                          <Fila t="Nombre" v={`${d.ciudadano.nombres} ${d.ciudadano.apellidos}`} />
                          <Fila t="DNI" v={d.ciudadano.dni} />
                          <Fila t="Celular" v={d.ciudadano.celular.replace(/^\+51(\d{3})(\d{3})(\d{3})$/, '+51 $1 $2 $3')} />
                          <Fila t="Identidad" v={d.ciudadano.estado_verificacion === 'verificada' ? 'Verificada (DNI, SMS y selfie)' : 'Sin verificar'} />
                          <Fila t="Canal de envío" v={CANAL[a.canal]} />
                        </dl>
                      ) : <p className="small text-muted-ac mb-0">Sin datos del ciudadano.</p>}
                    </section>

                    {/* Patrullero */}
                    <section className="detalle-bloque" aria-labelledby="tPatrullero">
                      <h3 id="tPatrullero" className="detalle-titulo"><i className="bi bi-car-front" aria-hidden="true"></i> Patrullero y atención</h3>
                      {d.unidad ? (
                        <dl className="detalle-lista">
                          <Fila t="Unidad" v={`${d.unidad.codigo} · Patrullero ${d.unidad.placa}`} />
                          <Fila t="Efectivo a cargo" v={d.unidad.efectivo_cargo} />
                          {d.comisaria && <Fila t="Comisaría" v={`${d.comisaria.nombre} (${d.comisaria.distrito})`} />}
                          <Fila t="Asignación" v={asignacion ? (automatica ? 'Automática (patrullero más cercano dentro del radio)' : 'Manual, por un operador') : '—'} />
                          <Fila t="Estado actual del patrullero" v={textoDisponibilidad(d.unidad.estado)} />
                          {d.operador && <Fila t="Operador de la central" v={d.operador} />}
                        </dl>
                      ) : (
                        <p className={`small mb-0 ${esNoAtendida(a) ? 'text-danger fw-semibold' : 'text-muted-ac'}`}>
                          {esNoAtendida(a) ? 'No atendida: ningún patrullero ha sido asignado todavía.' : 'La alerta se cerró sin patrullero asignado.'}
                          {d.operador && <span className="d-block fw-normal text-muted-ac">Operador: {d.operador}</span>}
                        </p>
                      )}
                      {d.tripulacion.length > 0 && (
                        <>
                          <h4 className="detalle-subtitulo">Efectivos que atendieron</h4>
                          <ul className="detalle-tripulacion">
                            {d.tripulacion.map((e) => (
                              <li key={e.id}>
                                <strong>{nombreEfectivo(e)}</strong>
                                <span className="small text-muted-ac">{ROL_EFECTIVO[e.rol]} · CIP {e.cip}</span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </section>
                  </div>

                  {/* Evidencias */}
                  <div className="col-lg-7">
                    <section className="detalle-bloque h-100" aria-labelledby="tEvidencias">
                      <h3 id="tEvidencias" className="detalle-titulo"><i className="bi bi-camera" aria-hidden="true"></i> Evidencias ({d.evidencias.length})</h3>
                      {d.evidencias.length === 0 ? <p className="small text-muted-ac mb-0">El ciudadano no adjuntó evidencias.</p> : (
                        <ul className="detalle-evidencias">
                          {d.evidencias.map((e) => (
                            <li key={e.id}>
                              {!e.url ? <span className="small text-muted-ac">No disponible</span>
                                : e.tipo === 'foto' ? <a href={e.url} target="_blank" rel="noreferrer" aria-label={`Abrir foto de las ${fechaHora(e.creado_en)} en una pestaña nueva`}><img src={e.url} alt="" loading="lazy" /></a>
                                : e.tipo === 'video' ? <video src={e.url} controls preload="metadata" aria-label={`Video del ${fechaHora(e.creado_en)}`} />
                                : <audio src={e.url} controls preload="metadata" aria-label={`Audio del ${fechaHora(e.creado_en)}`} />}
                              <small>{e.tipo === 'foto' ? 'Foto' : e.tipo === 'video' ? 'Video' : 'Audio'} · {fechaHora(e.creado_en)}</small>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>

                  {/* Historial */}
                  <div className="col-lg-5">
                    <section className="detalle-bloque h-100" aria-labelledby="tHistorial">
                      <h3 id="tHistorial" className="detalle-titulo"><i className="bi bi-clock-history" aria-hidden="true"></i> Historial de estados</h3>
                      {d.historial.length === 0 ? <p className="small text-muted-ac mb-0">Sin registros.</p> : (
                        <ol className="detalle-historial">
                          {d.historial.map((h) => (
                            <li key={h.id}>
                              <strong>{ETIQUETA_ESTADO[h.estado]}</strong>
                              <span className="small text-muted-ac">{fechaHora(h.creado_en)}</span>
                              {h.nota && <span className="small d-block">{h.nota}</span>}
                            </li>
                          ))}
                        </ol>
                      )}
                    </section>
                  </div>
                </div>
              )}
            </div>

            <div className="modal-footer">
              {a && (
                <Link to={`/central/alertas/${a.id}`} className="btn btn-ac-outline">
                  <i className="bi bi-headset" aria-hidden="true"></i> {esNoAtendida(a) || a.estado === 'en_atencion' ? 'Gestionar en la Central 105' : 'Ver en la Central 105'}
                </Link>
              )}
              <button type="button" className="btn btn-ac-azul" onClick={onCerrar}>Cerrar</button>
            </div>
          </div>
        </div>
      </div>
      <div className="modal-backdrop fade show" aria-hidden="true"></div>
    </>
  );
}

/** Insignia de estado; "No atendida" cuando la alerta sigue abierta sin patrullero. */
export function EstadoDetalle({ alerta }: { alerta: Pick<Alerta, 'estado' | 'unidad_id'> }) {
  if (alerta.estado === 'finalizada') return <span className="badge text-bg-success"><i className="bi bi-check-circle" aria-hidden="true"></i> Atendida</span>;
  if (alerta.estado === 'cancelada') return <span className="badge text-bg-secondary"><i className="bi bi-x-circle" aria-hidden="true"></i> Cancelada</span>;
  if (esNoAtendida(alerta)) return <span className="badge text-bg-danger"><i className="bi bi-exclamation-octagon" aria-hidden="true"></i> No atendida</span>;
  return <span className="badge text-bg-warning"><i className="bi bi-hourglass-split" aria-hidden="true"></i> {ETIQUETA_CORTA[alerta.estado]}</span>;
}

function Tiempo({ titulo, valor, sub }: { titulo: string; valor: string; sub?: string }) {
  return (
    <div className="col-6 col-md-3">
      <div className="detalle-tiempo">
        <span className="small text-muted-ac d-block">{titulo}</span>
        <strong>{valor}</strong>
        {sub && <span className="small d-block">{sub}</span>}
      </div>
    </div>
  );
}

function Fila({ t, v }: { t: string; v: string }) {
  return <div className="detalle-fila"><dt>{t}</dt><dd>{v}</dd></div>;
}
