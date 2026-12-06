import React, { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import { Landing } from './Landing.jsx';
import './style.css';

const app = window.location.pathname === '/app' || window.location.pathname.startsWith('/app/');
const Market = lazy(() => import('./Market.jsx').then((module) => ({ default: module.Market })));
if (app) document.title = 'Market workspace — BasisBond';

createRoot(document.getElementById('root')).render(
  <StrictMode>{app
    ? <Suspense fallback={<main className="wrap app-main" aria-busy="true">Loading market…</main>}><Market /></Suspense>
    : <Landing />}</StrictMode>,
);
