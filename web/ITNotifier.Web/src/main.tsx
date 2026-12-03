import React from 'react';
import ReactDOM from 'react-dom/client';
import { isTauri } from '@tauri-apps/api/core';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import AuthenticationGate from './auth/AuthenticationGate';
import './styles.css';

if (!isTauri())
  registerSW({ immediate: true });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <AuthenticationGate><React.StrictMode><App /></React.StrictMode></AuthenticationGate>
);