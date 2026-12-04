import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/Button';
import { Cargando } from '@/components/ui/Cargando';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { ETIQUETA_UNIDAD, iconoTipo, useInstituciones } from '@/features/alertas/comun';
import type { Personal, Unidad } from '@/types/database.types';

type Edicion = { unidadId: number; persona?: Personal } | null;

/** Central 105 · Unidades de cada institución y el personal que va en ellas (gestión de tripulaciones). */
export default function UnidadesPage() {
  const instituciones = useInstituciones();
  const [unidades, setUnidades] = useState<Unidad[] | null>(null);
  const [personal, setPersonal] = useState<Personal[]>([]);
  const [filtro, setFiltro] = useState<number | 'todas'>('todas');
  const [edicion, setEdicion] = useState<Edicion>(null);
  const [borrando, setBorrando] = useState<number | null>(null);
  const [error, setError] = useState('');

  const cargar = useCallback(async () => {
    const [{ data: u }, { data: p }] = await Promise.all([
      supabase.from('unidades').select('*').order('institucion_id').order('codigo'),
      supabase.from('personal').select('*').order('es_jefe', { ascending: false }).order('apellidos'),
    ]);
    setUnidades(u ?? []);
    setPersonal(p ?? []);
  }, []);

  useEffect(() => { void cargar(); }, [cargar]);

  async function borrar(id: number) {
    setError('');
    const { error: e } = await supabase.from('personal').delete().eq('id', id);
    setBorrando(null);
    if (e) { setError('No se pudo quitar a la persona. Inténtalo de nuevo.'); return; }
    void cargar();
  }

  if (!unidades) return <Cargando texto="Cargando unidades…" />;

  const visibles = unidades.filter((u) => filtro === 'todas' || u.institucion_id === filtro);

  return (
    <div className="contenedor unidades-central">
      <div className="bandeja-cabecera">
        <div>
          <h1>Unidades y personal</h1>
          <p className="texto-chico">Patrulleros, autobombas, ambulancias y equipos de intervención con el personal que va en cada uno.</p>
        </div>
      </div>

      <div className="filtros" role="group" aria-label="Filtrar por institución">
        <button type="button" aria-pressed={filtro === 'todas'} className={filtro === 'todas' ? 'on' : ''} onClick={() => setFiltro('todas')}>
          Todas ({unidades.length})
        </button>
        {instituciones.map((i) => (
          <button key={i.id} type="button" aria-pressed={filtro === i.id} className={filtro === i.id ? 'on' : ''} onClick={() => setFiltro(i.id)}>
            {i.nombre_corto} ({unidades.filter((u) => u.institucion_id === i.id).length})
          </button>
        ))}
      </div>

      {error && <p className="alerta-form" role="alert">{error}</p>}

      <ul className="grilla-unidades">
        {visibles.map((u) => {
          const inst = instituciones.find((i) => i.id === u.institucion_id);
          const tripulacion = personal.filter((p) => p.unidad_id === u.id);
          return (
            <li key={u.id} className="card tarjeta-unidad">
              <div className="fila-entre">
                <div className="fila-icono">
                  <span className="icono-tipo" aria-hidden="true"><Icon name={iconoTipo(inst?.icono ?? 'shield')} size={20} /></span>
                  <div>
                    <h2 className="h-chico">{ETIQUETA_UNIDAD[u.tipo]} {u.codigo}</h2>
                    <p className="texto-chico">{inst?.nombre_corto} · Placa {u.placa} · {u.sede ?? '—'}</p>
                  </div>
                </div>
                <span className={`insignia estado-unidad-${u.estado}`}>{u.estado.replace(/_/g, ' ')}</span>
              </div>

              <p className="lbl" style={{ margin: '12px 0 6px' }}>PERSONAL ({tripulacion.length})</p>
              <ul className="tripulacion">
                {tripulacion.map((p) => (
                  <li key={p.id}>
                    <span className={`avatar-chico${p.es_jefe ? ' jefe' : ''}`} aria-hidden="true">{(p.nombres[0] ?? '') + (p.apellidos[0] ?? '')}</span>
                    <span className="tripulacion-texto">
                      <strong>{p.nombres} {p.apellidos}</strong>
                      <small>{p.cargo} · {p.funcion}{p.es_jefe ? ' (a cargo)' : ''}</small>
                      {(p.codigo_institucional || p.telefono) && <small>{[p.codigo_institucional, p.telefono].filter(Boolean).join(' · ')}</small>}
                    </span>
                    {borrando === p.id ? (
                      <span className="acciones-fila confirmar-borrar">
                        <Button variante="contorno" className="btn-chico" onClick={() => void borrar(p.id)}>Quitar</Button>
                        <Button variante="texto" className="btn-chico" onClick={() => setBorrando(null)}>No</Button>
                      </span>
                    ) : (
                      <span className="acciones-dato">
                        <button type="button" className="btn-icono" onClick={() => setEdicion({ unidadId: u.id, persona: p })}
                          aria-label={`Editar a ${p.nombres} ${p.apellidos}`}><Icon name="pencil" size={18} /></button>
                        <button type="button" className="btn-icono" onClick={() => setBorrando(p.id)}
                          aria-label={`Quitar a ${p.nombres} ${p.apellidos} de la unidad`}><Icon name="trash" size={18} /></button>
                      </span>
                    )}
                  </li>
                ))}
                {tripulacion.length === 0 && <li className="texto-chico">Sin personal asignado.</li>}
              </ul>

              {edicion?.unidadId === u.id ? (
                <FormPersonal unidadId={u.id} persona={edicion.persona}
                  onListo={() => { setEdicion(null); void cargar(); }} onCancelar={() => setEdicion(null)} />
              ) : (
                <button type="button" className="btn btn-contorno btn-chico" onClick={() => setEdicion({ unidadId: u.id })}>
                  <Icon name="plus" size={18} /> Agregar integrante
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FormPersonal({ unidadId, persona, onListo, onCancelar }: {
  unidadId: number; persona?: Personal; onListo: () => void; onCancelar: () => void;
}) {
  const [f, setF] = useState({
    nombres: persona?.nombres ?? '', apellidos: persona?.apellidos ?? '', cargo: persona?.cargo ?? '',
    funcion: persona?.funcion ?? '', es_jefe: persona?.es_jefe ?? false, telefono: persona?.telefono ?? '',
    codigo_institucional: persona?.codigo_institucional ?? '',
  });
  const [errores, setErrores] = useState<Partial<Record<keyof typeof f | 'general', string>>>({});
  const [guardando, setGuardando] = useState(false);
  const campo = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const n: typeof errores = {};
    if (f.nombres.trim().length < 2) n.nombres = 'Escribe los nombres.';
    if (f.apellidos.trim().length < 2) n.apellidos = 'Escribe los apellidos.';
    if (f.cargo.trim().length < 2) n.cargo = 'Indica el grado o especialidad.';
    if (f.funcion.trim().length < 2) n.funcion = 'Indica su función en la unidad.';
    setErrores(n);
    if (Object.keys(n).length) return;
    setGuardando(true);
    const datos = {
      unidad_id: unidadId, nombres: f.nombres.trim(), apellidos: f.apellidos.trim(), cargo: f.cargo.trim(),
      funcion: f.funcion.trim(), es_jefe: f.es_jefe, telefono: f.telefono.trim() || null,
      codigo_institucional: f.codigo_institucional.trim() || null,
    };
    const { error } = persona
      ? await supabase.from('personal').update(datos).eq('id', persona.id)
      : await supabase.from('personal').insert(datos);
    setGuardando(false);
    if (error) { setErrores({ general: 'No se pudo guardar. Inténtalo de nuevo.' }); return; }
    onListo();
  }

  return (
    <form onSubmit={guardar} noValidate className="form-edicion">
      <p className="h-chico" style={{ margin: 0 }}>{persona ? 'Editar integrante' : 'Nuevo integrante'}</p>
      <div className="grilla-2">
        <Field label="Nombres" value={f.nombres} onChange={campo('nombres')} error={errores.nombres} autoFocus />
        <Field label="Apellidos" value={f.apellidos} onChange={campo('apellidos')} error={errores.apellidos} />
        <Field label="Grado o especialidad" placeholder="S.O. 3ra PNP, Paramédico, Psicóloga…" value={f.cargo} onChange={campo('cargo')} error={errores.cargo} />
        <Field label="Función en la unidad" placeholder="Jefe, Conductor, Apoyo…" value={f.funcion} onChange={campo('funcion')} error={errores.funcion} />
        <Field label="Teléfono (opcional)" type="tel" inputMode="tel" value={f.telefono} onChange={campo('telefono')} />
        <Field label="Código institucional (opcional)" placeholder="CIP, código CBP, CMP…" value={f.codigo_institucional} onChange={campo('codigo_institucional')} />
      </div>
      <label className="casilla">
        <input type="checkbox" checked={f.es_jefe} onChange={(e) => setF((x) => ({ ...x, es_jefe: e.target.checked }))} />
        Está a cargo de la unidad
      </label>
      {errores.general && <p className="alerta-form" role="alert">{errores.general}</p>}
      <div className="acciones-fila">
        <Button type="submit" cargando={guardando}>Guardar</Button>
        <Button type="button" variante="contorno" onClick={onCancelar}>Cancelar</Button>
      </div>
    </form>
  );
}
