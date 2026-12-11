import { Routes } from '@angular/router';
import { adminGuard, authGuard, guestGuard } from './guards/auth.guard';
import { Login } from './pages/login/login';
import { Overview } from './pages/overview/overview';

/** The login page at the root. Every other page needs a login. */
export const routes: Routes = [
  { path: '', component: Login, pathMatch: 'full', canActivate: [guestGuard] },
  { path: 'overview', component: Overview, canActivate: [authGuard] },
  // Lazy-loaded so Cesium (several MB) only downloads when someone opens the globe.
  { path: 'categorize', loadComponent: () => import('./pages/globe/globe').then((m) => m.Globe), canActivate: [authGuard] },
  // Lazy-loaded so AG Grid only downloads when someone opens the table.
  { path: 'data', loadComponent: () => import('./pages/data/data').then((m) => m.Data), canActivate: [authGuard] },
  // Lazy-loaded: the long report page; preloaded after login (preload-after-login.ts)
  { path: 'findings', loadComponent: () => import('./pages/findings/findings').then((m) => m.Findings), canActivate: [authGuard] },
  // Lazy-loaded like Findings, and preloaded after login too
  { path: 'glossary', loadComponent: () => import('./pages/glossary/glossary').then((m) => m.Glossary), canActivate: [authGuard] },
  // Lazy-loaded: only admins open it
  { path: 'admin', loadComponent: () => import('./pages/admin/admin').then((m) => m.Admin), canActivate: [authGuard, adminGuard] },
  { path: '**', redirectTo: '' },
];
