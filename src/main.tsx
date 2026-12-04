import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/global.css';
import './styles/auth.css';
import './styles/app.css';
import './styles/central.css';
import './styles/evidencias.css';
import './styles/voz-offline.css';

/*
 * Tras publicar una versión nueva, una pestaña abierta con la versión anterior pide archivos
 * (p. ej. DashboardPage-<hash>.js) que ya no existen. Vite avisa con "vite:preloadError":
 * se recarga la página una sola vez para tomar la versión nueva (sin bucles si el error persiste).
 */
window.addEventListener('vite:preloadError', (evento) => {
  const CLAVE = 'ac-recarga-por-version';
  let ultima = 0;
  try { ultima = Number(sessionStorage.getItem(CLAVE) ?? 0); } catch { /* sin almacenamiento */ }
  if (Date.now() - ultima < 15_000) return;   // ya se intentó hace poco: dejar que se muestre el error
  try { sessionStorage.setItem(CLAVE, String(Date.now())); } catch { /* sin almacenamiento */ }
  evento.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
