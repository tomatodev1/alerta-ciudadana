import type { EstadoAlerta, TipoIncidente } from '@/types/database.types';

/* ---------------------------------------------------------------------------
   Tipos de emergencia
   La tabla tipos_incidente solo guarda id, nombre, icono y prioridad. La guía
   (qué hacer, canal oficial, color) vive en el frontend y se cruza por id.
--------------------------------------------------------------------------- */

/** Respaldo cuando no hay sesión (RLS solo permite leer el catálogo a usuarios autenticados). */
export const TIPOS_RESPALDO: TipoIncidente[] = [
  { id: 1, nombre: 'Robo / Asalto', icono: 'wallet', prioridad: 1, institucion_id: 1 },
  { id: 2, nombre: 'Violencia', icono: 'user-x', prioridad: 1, institucion_id: 1 },
  { id: 3, nombre: 'Accidente', icono: 'car', prioridad: 2, institucion_id: 1 },
  { id: 4, nombre: 'Persona en peligro', icono: 'alert', prioridad: 1, institucion_id: 1 },
  { id: 5, nombre: 'Perturbación pública', icono: 'megaphone', prioridad: 3, institucion_id: 1 },
  { id: 6, nombre: 'Otro', icono: 'more', prioridad: 3, institucion_id: 1 },
  { id: 7, nombre: 'Incendio', icono: 'flame', prioridad: 1, institucion_id: 2 },
  { id: 8, nombre: 'Rescate', icono: 'lifebuoy', prioridad: 1, institucion_id: 2 },
  { id: 9, nombre: 'Fuga de gas', icono: 'wind', prioridad: 1, institucion_id: 2 },
  { id: 10, nombre: 'Emergencia médica', icono: 'heart-pulse', prioridad: 1, institucion_id: 3 },
  { id: 11, nombre: 'Persona inconsciente', icono: 'bed', prioridad: 1, institucion_id: 3 },
  { id: 12, nombre: 'Herido grave', icono: 'bandage', prioridad: 1, institucion_id: 3 },
  { id: 13, nombre: 'Violencia familiar', icono: 'home-alert', prioridad: 1, institucion_id: 4 },
  { id: 14, nombre: 'Violencia sexual', icono: 'shield-alert', prioridad: 1, institucion_id: 4 },
  { id: 15, nombre: 'Maltrato infantil', icono: 'baby', prioridad: 1, institucion_id: 4 },
];

/** Nombre de ícono guardado en la BD → clase de Bootstrap Icons. */
const ICONOS: Record<string, string> = {
  wallet: 'bi-wallet2',
  'user-x': 'bi-person-x-fill',
  car: 'bi-car-front-fill',
  alert: 'bi-exclamation-triangle-fill',
  megaphone: 'bi-megaphone-fill',
  more: 'bi-three-dots',
  flame: 'bi-fire',
  lifebuoy: 'bi-life-preserver',
  wind: 'bi-wind',
  'heart-pulse': 'bi-heart-pulse-fill',
  bed: 'bi-person-fill-down',
  bandage: 'bi-bandaid-fill',
  'home-alert': 'bi-house-exclamation-fill',
  'shield-alert': 'bi-shield-exclamation',
  baby: 'bi-person-hearts',
};

export interface Canal { numero: string; nombre: string }

export interface GuiaTipo {
  color: string;
  descripcion: string;
  canal: Canal;
  pasos: string[];
}

const POLICIA: Canal = { numero: '105', nombre: 'Policía Nacional' };
const BOMBEROS: Canal = { numero: '116', nombre: 'Bomberos' };
const SAMU: Canal = { numero: '106', nombre: 'SAMU' };
const LINEA100: Canal = { numero: '100', nombre: 'Línea 100' };

const GUIAS: Record<number, GuiaTipo> = {
  1: {
    color: '#c8102e',
    descripcion: 'Robo en la vía pública, asalto a mano armada o arrebato.',
    canal: POLICIA,
    pasos: [
      'Ponte a salvo; no persigas ni enfrentes al agresor.',
      'Memoriza rasgos, ropa, vehículo y dirección de huida.',
      'Llama al 105 y luego registra la alerta con la ubicación exacta.',
    ],
  },
  2: {
    color: '#7c3aed',
    descripcion: 'Agresiones físicas, peleas o violencia familiar y de género.',
    canal: POLICIA,
    pasos: [
      'Busca un lugar seguro y aléjate del agresor.',
      'Si es violencia familiar o de género, también puedes llamar a la Línea 100.',
      'No borres mensajes ni fotos: sirven como evidencia.',
    ],
  },
  3: {
    color: '#d97706',
    descripcion: 'Choques, atropellos o vehículos que bloquean la vía.',
    canal: POLICIA,
    pasos: [
      'Señaliza la zona y no muevas a los heridos.',
      'Si hay heridos, llama también al SAMU (106).',
      'Anota placas y toma fotos solo si es seguro.',
    ],
  },
  4: {
    color: '#b91c1c',
    descripcion: 'Una persona amenazada, desaparecida o en riesgo inmediato.',
    canal: POLICIA,
    pasos: [
      'Llama al 105 de inmediato y describe a la persona.',
      'Indica la ubicación con referencias claras.',
      'No te expongas: espera a la unidad en un lugar seguro.',
    ],
  },
  5: {
    color: '#0b3a6e',
    descripcion: 'Ruidos molestos, disturbios o personas en estado de ebriedad.',
    canal: POLICIA,
    pasos: [
      'Mantén la distancia y evita confrontaciones.',
      'Indica la dirección y desde qué hora ocurre.',
      'Registra la alerta para que la comisaría de tu zona la atienda.',
    ],
  },
  6: {
    color: '#4a5568',
    descripcion: 'Cualquier otra situación que requiera presencia policial.',
    canal: POLICIA,
    pasos: [
      'Describe la situación de forma breve y clara.',
      'Incluye la ubicación exacta y si hay personas en riesgo.',
      'Ante incendios llama al 116; ante urgencias médicas, al 106.',
    ],
  },
  7: {
    color: '#dc2626',
    descripcion: 'Fuego en viviendas, locales, vehículos o pastizales.',
    canal: BOMBEROS,
    pasos: [
      'Sal del lugar de inmediato y no uses ascensores.',
      'Si hay humo, avanza agachado y cubre tu nariz y boca.',
      'Llama al 116 e indica si hay personas atrapadas.',
    ],
  },
  8: {
    color: '#ea580c',
    descripcion: 'Personas atrapadas, caídas en altura, derrumbes o rescate acuático.',
    canal: BOMBEROS,
    pasos: [
      'No intentes el rescate si te pones en riesgo.',
      'Mantén contacto verbal con la persona y tranquilízala.',
      'Indica el acceso más rápido al lugar para la unidad de rescate.',
    ],
  },
  9: {
    color: '#ca8a04',
    descripcion: 'Olor a gas, balón de GLP con fuga o derrame de materiales peligrosos.',
    canal: BOMBEROS,
    pasos: [
      'No enciendas luces, fósforos ni aparatos eléctricos.',
      'Abre puertas y ventanas y cierra la llave del gas si es seguro.',
      'Aléjate del lugar y llama al 116 desde afuera.',
    ],
  },
  10: {
    color: '#059669',
    descripcion: 'Dolor de pecho, dificultad para respirar, convulsiones u otra urgencia de salud.',
    canal: SAMU,
    pasos: [
      'Llama al 106 y describe los síntomas.',
      'No le des comida, bebida ni medicinas sin indicación.',
      'Sigue las instrucciones del médico por teléfono.',
    ],
  },
  11: {
    color: '#0d9488',
    descripcion: 'Persona desmayada que no responde.',
    canal: SAMU,
    pasos: [
      'Comprueba si respira; si no respira, inicia RCP si sabes hacerlo.',
      'Si respira, colócala de costado (posición de seguridad).',
      'No la dejes sola hasta que llegue la ambulancia.',
    ],
  },
  12: {
    color: '#16a34a',
    descripcion: 'Heridas con sangrado abundante, fracturas o quemaduras graves.',
    canal: SAMU,
    pasos: [
      'Presiona la herida con un paño limpio para detener el sangrado.',
      'No muevas a la persona si pudo golpearse la cabeza o la columna.',
      'Llama al 106 e indica cuántos heridos hay.',
    ],
  },
  13: {
    color: '#9333ea',
    descripcion: 'Agresión física, psicológica o económica dentro del hogar.',
    canal: LINEA100,
    pasos: [
      'Si estás en peligro inmediato, sal del lugar o pide ayuda a un vecino.',
      'La Línea 100 es gratuita, confidencial y atiende las 24 horas.',
      'Un equipo del Centro Emergencia Mujer puede acudir a ayudarte.',
    ],
  },
  14: {
    color: '#7e22ce',
    descripcion: 'Acoso, tocamientos o violación.',
    canal: LINEA100,
    pasos: [
      'Busca un lugar seguro y una persona de confianza.',
      'Si es posible, no te bañes ni cambies de ropa: sirve como evidencia.',
      'Acude a un establecimiento de salud: la atención es gratuita.',
    ],
  },
  15: {
    color: '#a21caf',
    descripcion: 'Violencia o abandono contra niñas, niños o adolescentes.',
    canal: LINEA100,
    pasos: [
      'Pon al niño o niña a salvo si puedes hacerlo sin riesgo.',
      'Describe lo que viste y dónde ocurre.',
      'La denuncia puede ser anónima y confidencial.',
    ],
  },
};

const GUIA_GENERICA: GuiaTipo = GUIAS[6];

export interface TipoConGuia extends TipoIncidente, GuiaTipo { iconoBi: string }

export function conGuia(tipo: TipoIncidente): TipoConGuia {
  return {
    ...tipo,
    ...(GUIAS[tipo.id] ?? GUIA_GENERICA),
    iconoBi: ICONOS[tipo.icono] ?? 'bi-exclamation-circle-fill',
  };
}

/* ---------------------------------------------------------------------------
   Alertas de ejemplo (RLS no permite leer alertas sin sesión)
--------------------------------------------------------------------------- */

export const ESTADOS: { valor: EstadoAlerta; etiqueta: string; badge: string; significado: string }[] = [
  { valor: 'enviada', etiqueta: 'Enviada', badge: 'text-bg-secondary', significado: 'La alerta salió del dispositivo del ciudadano.' },
  { valor: 'recibida', etiqueta: 'Recibida', badge: 'text-bg-info', significado: 'La Central 105 recibió la alerta.' },
  { valor: 'en_evaluacion', etiqueta: 'En evaluación', badge: 'text-bg-primary', significado: 'Un operador revisa la alerta y la prioriza.' },
  { valor: 'en_atencion', etiqueta: 'En atención', badge: 'text-bg-warning', significado: 'Se asignó una unidad policial que se dirige al lugar.' },
  { valor: 'finalizada', etiqueta: 'Finalizada', badge: 'text-bg-success', significado: 'La unidad llegó al lugar y cerró la intervención.' },
];

export function infoEstado(valor: EstadoAlerta) {
  return ESTADOS.find((e) => e.valor === valor)
    ?? { valor, etiqueta: 'Cancelada', badge: 'text-bg-dark', significado: 'La alerta fue cancelada.' };
}

export interface AlertaEjemplo {
  codigo: string;
  fecha: string;      // ISO
  tipo: string;
  zona: string;
  estado: EstadoAlerta;
  unidad?: string;
  /** Hora (HH:MM) en que se alcanzó cada estado. */
  horas: Partial<Record<EstadoAlerta, string>>;
}

export const ALERTAS_EJEMPLO: AlertaEjemplo[] = [
  { codigo: 'INC-2026-000207', fecha: '2026-11-10T21:42:00', tipo: 'Robo / Asalto', zona: 'San Isidro', estado: 'en_evaluacion',
    horas: { enviada: '21:42', recibida: '21:42', en_evaluacion: '21:43' } },
  { codigo: 'INC-2026-000206', fecha: '2026-11-10T21:15:00', tipo: 'Accidente', zona: 'Miraflores', estado: 'en_atencion', unidad: 'Alfa-201',
    horas: { enviada: '21:15', recibida: '21:15', en_evaluacion: '21:16', en_atencion: '21:19' } },
  { codigo: 'INC-2026-000205', fecha: '2026-11-10T20:58:00', tipo: 'Perturbación pública', zona: 'Surquillo', estado: 'recibida',
    horas: { enviada: '20:58', recibida: '20:58' } },
  { codigo: 'INC-2026-000200', fecha: '2026-11-10T19:30:00', tipo: 'Violencia', zona: 'Lince', estado: 'en_atencion', unidad: 'Delta-110',
    horas: { enviada: '19:30', recibida: '19:30', en_evaluacion: '19:31', en_atencion: '19:35' } },
  { codigo: 'INC-2026-000188', fecha: '2026-11-10T17:05:00', tipo: 'Persona en peligro', zona: 'San Isidro', estado: 'finalizada', unidad: 'Delta-105',
    horas: { enviada: '17:05', recibida: '17:05', en_evaluacion: '17:06', en_atencion: '17:09', finalizada: '17:23' } },
  { codigo: 'INC-2026-000171', fecha: '2026-11-09T23:12:00', tipo: 'Robo / Asalto', zona: 'Miraflores', estado: 'finalizada', unidad: 'Alfa-202',
    horas: { enviada: '23:12', recibida: '23:12', en_evaluacion: '23:13', en_atencion: '23:17', finalizada: '23:40' } },
  { codigo: 'INC-2026-000150', fecha: '2026-11-09T14:48:00', tipo: 'Accidente', zona: 'Surquillo', estado: 'finalizada', unidad: 'Alfa-201',
    horas: { enviada: '14:48', recibida: '14:48', en_evaluacion: '14:49', en_atencion: '14:52', finalizada: '15:10' } },
  { codigo: 'INC-2026-000125', fecha: '2026-11-08T10:20:00', tipo: 'Robo / Asalto', zona: 'Lince', estado: 'finalizada', unidad: 'Delta-105',
    horas: { enviada: '10:20', recibida: '10:20', en_evaluacion: '10:21', en_atencion: '10:24', finalizada: '10:38' } },
];

export const CODIGOS_EJEMPLO = ['INC-2026-000125', 'INC-2026-000200'];

export function buscarAlerta(codigo: string) {
  const c = codigo.trim().toUpperCase();
  return ALERTAS_EJEMPLO.find((a) => a.codigo === c);
}

export function formatearFecha(iso: string) {
  return new Date(iso).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Indicadores de la franja de estadísticas (ejemplo). */
export const INDICADORES = { total: 1248, pct: 87, tiempo: 18 };
