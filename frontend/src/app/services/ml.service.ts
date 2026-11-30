import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { MlHealth, ModelReport, OrbitValues, Verdict } from '../models/ml.model';
import { API_URL } from './auth.service';

/** Calls the ML routes on the Express API, which pass them on to the Python ML service. */
@Injectable({ providedIn: 'root' })
export class MlService {
  private readonly http = inject(HttpClient);

  health() {
    return this.http.get<MlHealth>(`${API_URL}/ml/health`);
  }

  predict(orbit: OrbitValues) {
    return this.http.post<Verdict>(`${API_URL}/ml/predict`, orbit);
  }

  /** The live model's report.json (Findings, Overview). */
  report() {
    return this.http.get<ModelReport>(`${API_URL}/report`);
  }
}
