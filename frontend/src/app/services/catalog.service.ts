import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { CatalogRow, CatalogSummary } from '../models/catalog.model';
import { OrbitObject } from '../models/orbit.model';
import { API_URL } from './auth.service';

/** Calls the catalog routes on the Express API. */
@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly http = inject(HttpClient);

  /** Every in-orbit object, for the Data grid. Several MB, so the page loads it once. */
  objects() {
    return this.http.get<CatalogRow[]>(`${API_URL}/objects`);
  }

  orbits() {
    return this.http.get<OrbitObject[]>(`${API_URL}/objects/orbits`);
  }

  summary() {
    return this.http.get<CatalogSummary>(`${API_URL}/summary`);
  }
}
