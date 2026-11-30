import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Categorization, MlHealth, ModelReport, OrbitValues, Verdict } from '../models/ml.model';
import { API_URL } from './auth.service';

/** Calls the ML routes on the Express API, which pass them on to the Python ML service. */
@Injectable({ providedIn: 'root' })
export class MlService {
  private readonly http = inject(HttpClient);

  health() {
    return this.http.get<MlHealth>(`${API_URL}/ml/health`);
  }

  /** noradId: the catalog object the orbit came from, if any. The API saves every run for Overview. */
  predict(orbit: OrbitValues, noradId?: number) {
    return this.http.post<Verdict>(`${API_URL}/ml/predict`, { ...orbit, noradId });
  }

  /** The newest runs of the Categorize dialog, from the whole team. */
  recentCategorizations(limit = 8) {
    return this.http.get<Categorization[]>(`${API_URL}/categorizations`, { params: { limit } });
  }

  /** The live model's report.json (Findings, Overview). */
  report() {
    return this.http.get<ModelReport>(`${API_URL}/report`);
  }
}
