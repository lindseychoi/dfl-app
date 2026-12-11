import { Injectable, inject, Injector } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { PreloadingStrategy, Route } from '@angular/router';
import { Observable, filter, switchMap, take } from 'rxjs';
import { AuthService } from './services/auth.service';

/**
 * Downloads the lazy pages (the globe's Cesium, the Data page's grid) in the background once someone is logged in,
 * so clicking their links doesn't stall on a multi-MB download. Nothing extra loads on the login page.
 */
@Injectable({ providedIn: 'root' })
export class PreloadAfterLogin implements PreloadingStrategy {
  private readonly loggedIn$ = toObservable(inject(AuthService).isLoggedIn, { injector: inject(Injector) });

  preload(_route: Route, load: () => Observable<unknown>): Observable<unknown> {
    return this.loggedIn$.pipe(filter(Boolean), take(1), switchMap(load));
  }
}
