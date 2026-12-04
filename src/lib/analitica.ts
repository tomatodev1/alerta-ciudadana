/**
 * Google Analytics 4 (capa Frontend).
 *
 * - Se activa solo si existe VITE_GA_MEASUREMENT_ID (p. ej. G-ABC123XYZ). Sin él, todo es un no-op.
 * - Las páginas de la SPA se envían a mano en cada cambio de ruta (send_page_view: false).
 * - Nunca se envían datos personales: ni DNI, ni correo, ni celular, ni coordenadas, ni nombres.
 *   Las rutas con identificadores se normalizan (/app/alertas/:id).
 * - Se respeta "Do Not Track" del navegador.
 */
type Valor = string | number | boolean;
type Params = Record<string, Valor | undefined>;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const ID = (import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined)?.trim();
let activo = false;

/** Claves que nunca deben llegar a GA (por si alguien las pasa por error). */
const PROHIBIDAS = /dni|correo|email|celular|telefono|nombre|apellido|lat|lng|longitud|latitud|direccion/i;

export function iniciarAnalitica() {
  if (activo || !ID || typeof window === 'undefined') return;
  if (navigator.doNotTrack === '1') return;

  window.dataLayer = window.dataLayer ?? [];
  // gtag debe empujar el objeto `arguments`, no un arreglo.
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', ID, {
    send_page_view: false,
    // Contexto útil para segmentar (no identifica a la persona)
    app_version: '1.0.0',
  });

  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ID)}`;
  document.head.appendChild(s);
  activo = true;

  // PWA instalada
  window.addEventListener('appinstalled', () => evento('pwa_instalada'));
}

/** "/app/alertas/3f2c…-…" → "/app/alertas/:id" (evita enviar identificadores únicos). */
export function normalizarRuta(path: string) {
  return path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

/** Área del sistema según la ruta (dimensión para los reportes). */
export function areaDe(path: string) {
  if (path.startsWith('/app')) return 'ciudadano';
  if (path.startsWith('/central')) return 'central';
  if (path.startsWith('/dashboard')) return 'dashboard';
  if (path === '/' ) return 'landing';
  return 'acceso';
}

export function vistaPagina(path: string) {
  if (!activo) return;
  const ruta = normalizarRuta(path);
  window.gtag?.('event', 'page_view', {
    page_path: ruta,
    page_location: window.location.origin + ruta,
    page_title: document.title,
    area: areaDe(path),
  });
}

/** Evento personalizado. Los nombres van en snake_case (convención de GA4). */
export function evento(nombre: string, params: Params = {}) {
  if (!activo) return;
  const limpios: Record<string, Valor> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || PROHIBIDAS.test(k)) continue;
    limpios[k] = typeof v === 'string' ? v.slice(0, 100) : v;   // GA4 corta los valores en 100 caracteres
  }
  window.gtag?.('event', nombre, limpios);
}

export const analiticaActiva = () => activo;
