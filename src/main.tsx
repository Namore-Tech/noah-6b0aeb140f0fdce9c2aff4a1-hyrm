// MUST be the first import to ensure Buffer is available globally
import './polyfills';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './index.css';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';

import App from './App.tsx';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Failed to find the root element');

// VITE_ROUTER=memory is used for sandboxed static previews where the URL path can't be controlled.
const Router = import.meta.env.VITE_ROUTER === 'memory' ? MemoryRouter : BrowserRouter;

createRoot(rootElement).render(
    <Router>
        <App />
    </Router>,
);
