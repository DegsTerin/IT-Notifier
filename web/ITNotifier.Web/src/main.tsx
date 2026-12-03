import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import AuthenticationGate from './auth/AuthenticationGate';
import './styles.css';

registerSW({ immediate: true });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><AuthenticationGate><App /></AuthenticationGate></React.StrictMode>
);