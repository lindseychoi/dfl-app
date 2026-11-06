import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { OrbitObject } from '../models/orbit.model';
import { API_URL } from './auth.service';

/** Calls the catalog routes on the Express API. */
@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly http = inject(HttpClient);

  orbits() {
    return this.http.get<OrbitObject[]>(`${API_URL}/objects/orbits`);
  }
}
