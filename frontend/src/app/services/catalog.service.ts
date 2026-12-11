import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject } from '@angular/core';
import { Observable, catchError, shareReplay, throwError } from 'rxjs';
import { CatalogRow, CatalogSummary } from '../models/catalog.model';
import { OrbitObject } from '../models/orbit.model';
import { API_URL, AuthService } from './auth.service';

/**
 * Calls the catalog routes on the Express API. The two big lists (several MB each) are fetched once per login and
 * shared, so going back to the Data page or the globe doesn't download and parse them again.
 */
@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly http = inject(HttpClient);
  private objects$?: Observable<CatalogRow[]>;
  private orbits$?: Observable<OrbitObject[]>;

  constructor() {
    const auth = inject(AuthService);
    // A new login starts fresh, so the next person never sees the last one's cached lists
    effect(() => {
      if (!auth.isLoggedIn()) {
        this.clear();
      }
    });
  }

  /** Every in-orbit object, for the Data grid and the Categorize dialog's search. Cached for the session. */
  objects() {
    return (this.objects$ ??= this.cached(this.http.get<CatalogRow[]>(`${API_URL}/objects`), () => (this.objects$ = undefined)));
  }

  /** One object by NORAD ID, including objects not in orbit. */
  object(noradId: number) {
    return this.http.get<CatalogRow>(`${API_URL}/objects/${noradId}`);
  }

  /** Objects with globe positions. Cached for the session. */
  orbits() {
    return (this.orbits$ ??= this.cached(this.http.get<OrbitObject[]>(`${API_URL}/objects/orbits`), () => (this.orbits$ = undefined)));
  }

  /** Small and changes with every load, so never cached. */
  summary() {
    return this.http.get<CatalogSummary>(`${API_URL}/summary`);
  }

  /** Drops the cached lists, e.g. after scoring or a catalog pull, so the next visit fetches fresh ones. */
  clear() {
    this.objects$ = undefined;
    this.orbits$ = undefined;
  }

  /** Shares one request between every subscriber. A failed request isn't kept, so the next visit retries. */
  private cached<T>(request: Observable<T>, forget: () => void) {
    return request.pipe(
      catchError((error) => {
        forget();
        return throwError(() => error);
      }),
      shareReplay(1),
    );
  }
}
