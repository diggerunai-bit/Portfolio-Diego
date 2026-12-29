import '@fontsource-variable/inter';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { z } from 'zod';
import { App } from './App';
import { toast } from './ui/base';
import './ui/install';

// La política de seguridad de la página no permite generar código al vuelo.
z.config({ jitless: true });

createRoot(document.getElementById('root')!).render(<App />);

const update = registerSW({
  onNeedRefresh: () => toast('Hay una versión nueva', { label: 'Actualizar', run: () => void update(true) }),
});
