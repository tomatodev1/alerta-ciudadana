import { useId, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Interruptor } from '@/components/ui/Interruptor';
import type { Unidad } from '@/types/database.types';
import type { AlertaBandeja } from './datos';
import { MOTIVO_NO_DISPONIBLE, cambiarDisponibilidad, estaDisponible, textoDisponibilidad, textoRadio, useConfiguracion, useTripulaciones } from './datos';

const RADIOS = [1000, 2000, 3000, 5000, 10000];

/**
 * Patrulleros de la central: cada uno está Disponible o No disponible.
 * Un patrullero No disponible no recibe alertas (ni manual ni automáticamente).
 * También se configura la asignación automática por radio.
 */
export function PanelPatrulleros({ unidades, alertas }: { unidades: Unidad[]; alertas: AlertaBandeja[] }) {
  const { config, guardar } = useConfiguracion();
  const tripulaciones = useTripulaciones();
  const [ocupado, setOcupado] = useState<number | 'config' | null>(null);
  const [error, setError] = useState('');
  const idRadio = useId();

  async function cambiar(u: Unidad, disponible: boolean) {
    setOcupado(u.id);
    setError('');
    const e = await cambiarDisponibilidad(u.id, disponible);
    setOcupado(null);
    if (e) setError(e);
  }

  async function guardarConfig(cambios: Parameters<typeof guardar>[0]) {
    setOcupado('config');
    setError('');
    const e = await guardar(cambios);
    setOcupado(null);
    if (e) setError(e);
  }

  /** Alerta abierta que atiende la unidad (para explicar por qué no está disponible). */
  const atendiendo = (u: Unidad) => alertas.find((a) => a.unidad_id === u.id && a.estado === 'en_atencion');

  return (
    <section className="card panel-patrulleros" aria-labelledby="t-patrulleros">
      <h2 id="t-patrulleros" className="lbl">PATRULLEROS</h2>

      {config && (
        <div className="asignacion-auto">
          <Interruptor
            etiqueta="Asignación automática"
            descripcion={config.asignacion_automatica
              ? `Cada alerta nueva se asigna al patrullero disponible más cercano dentro de ${textoRadio(config.radio_asignacion_m)}.`
              : 'Desactivada: los operadores asignan cada alerta a mano.'}
            icono="car"
            activo={config.asignacion_automatica}
            deshabilitado={ocupado === 'config'}
            onCambiar={(v) => void guardarConfig({ asignacion_automatica: v })}
          />
          <div className="campo-radio">
            <label htmlFor={idRadio}>Radio de búsqueda</label>
            <select id={idRadio} className="select" value={config.radio_asignacion_m}
              disabled={ocupado === 'config' || !config.asignacion_automatica}
              onChange={(e) => void guardarConfig({ radio_asignacion_m: Number(e.target.value) })}>
              {[...new Set([...RADIOS, config.radio_asignacion_m])].sort((a, b) => a - b).map((m) => (
                <option key={m} value={m}>{textoRadio(m)}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div aria-live="polite">{error && <p className="alerta-form" role="alert">{error}</p>}</div>

      <ul className="lista-patrulleros">
        {unidades.map((u) => {
          const disponible = estaDisponible(u.estado);
          const alerta = atendiendo(u);
          const ocupada = u.estado === 'en_ruta' || u.estado === 'en_atencion';
          return (
            <li key={u.id}>
              <Interruptor
                etiqueta={`${u.codigo} · ${u.placa}`}
                descripcion={<>
                  <span className={`insignia disp-${disponible ? 'si' : 'no'}`}>{textoDisponibilidad(u.estado)}</span>
                  {!disponible && ` ${MOTIVO_NO_DISPONIBLE[u.estado]}${alerta?.codigo ? ` (${alerta.codigo})` : ''}`}
                  <span className="tripulacion">
                    {tripulaciones.get(u.id)?.length
                      ? tripulaciones.get(u.id)!.map((e) => `${e.grado} ${e.apellidos.split(' ')[0]}`).join(' · ')
                      : u.efectivo_cargo}
                  </span>
                </>}
                activo={disponible}
                // Mientras atiende una alerta no se puede cambiar a mano: se libera al finalizarla o reasignarla.
                deshabilitado={ocupada || ocupado === u.id}
                onCambiar={(v) => void cambiar(u, v)}
              />
            </li>
          );
        })}
      </ul>
      <p className="texto-chico" style={{ margin: 0 }}>
        <Icon name="alert" size={14} /> Un patrullero <strong>No disponible</strong> no puede atender emergencias.
        Mientras atiende una alerta queda No disponible y vuelve a Disponible al finalizarla.
      </p>
    </section>
  );
}
