import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './assets/styles/tailwind.min.css';
import './assets/styles/global.css';
import { registerServiceWorker } from './registerServiceWorker';

// Auto-recover once if an older tab requests a deleted JS chunk after a new deploy
const triggerChunkRecoveryReload = () => {
  try {
    const key = 'yash_chunk_reload_guard';
    const last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last > 15000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  } catch { }
};

window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault();
  triggerChunkRecoveryReload();
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

registerServiceWorker();

