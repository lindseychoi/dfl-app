import { Routes } from '@angular/router';
import { adminGuard, authGuard, guestGuard } from './guards/auth.guard';
import { Admin } from './pages/admin/admin';
import { Classify } from './pages/classify/classify';
import { Findings } from './pages/findings/findings';
import { Login } from './pages/login/login';
import { Overview } from './pages/overview/overview';

/** The login page at the root. Every other page needs a login. */
export const routes: Routes = [
  { path: '', component: Login, pathMatch: 'full', canActivate: [guestGuard] },
  { path: 'overview', component: Overview, canActivate: [authGuard] },
  // Lazy-loaded so Cesium (several MB) only downloads when someone opens the globe.
  { path: 'globe', loadComponent: () => import('./pages/globe/globe').then((m) => m.Globe), canActivate: [authGuard] },
  { path: 'classify', component: Classify, canActivate: [authGuard] },
  // Lazy-loaded so AG Grid only downloads when someone opens the table.
  { path: 'data', loadComponent: () => import('./pages/data/data').then((m) => m.Data), canActivate: [authGuard] },
  { path: 'findings', component: Findings, canActivate: [authGuard] },
  { path: 'admin', component: Admin, canActivate: [authGuard, adminGuard] },
  { path: '**', redirectTo: '' },
];
