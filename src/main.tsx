import '@fontsource-variable/inter';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import { App } from './App';
import './ui/install';
import { watchUpdates } from './ui/update';

// La política de seguridad de la página no permite generar código al vuelo.
z.config({ jitless: true });

createRoot(document.getElementById('root')!).render(<App />);

watchUpdates();
