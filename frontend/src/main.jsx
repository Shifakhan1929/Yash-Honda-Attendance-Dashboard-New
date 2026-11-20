import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './assets/styles/tailwind.min.css';
import './assets/styles/global.css';
import { registerServiceWorker } from './registerServiceWorker';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

registerServiceWorker();

