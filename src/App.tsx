import { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { AuthProvider } from '@/hooks/useAuth';
import { Cargando } from '@/components/ui/Cargando';
import { iniciarAnalitica, vistaPagina } from '@/lib/analitica';
import { router } from '@/router';

export default function App() {
  // Google Analytics: página inicial + cada cambio de ruta de la SPA.
  useEffect(() => {
    iniciarAnalitica();
    let ultima = router.state.location.pathname;
    vistaPagina(ultima);
    return router.subscribe((estado) => {
      const actual = estado.location.pathname;
      if (actual !== ultima && estado.navigation.state === 'idle') {
        ultima = actual;
        // Se espera un instante para que la pantalla ponga su título.
        setTimeout(() => vistaPagina(actual), 50);
      }
    });
  }, []);

  return (
    <AuthProvider>
      {/* fallbackElement: se muestra mientras carga una ruta diferida (la landing). */}
      <RouterProvider router={router} fallbackElement={<Cargando />} />
    </AuthProvider>
  );
}
