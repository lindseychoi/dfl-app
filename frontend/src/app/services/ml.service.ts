import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { MlHealth, Prediction } from '../models/ml.model';
import { API_URL } from './auth.service';

/** Calls the ML routes on the Express API, which pass them on to the Python ML service. */
@Injectable({ providedIn: 'root' })
export class MlService {
  private readonly http = inject(HttpClient);

  health() {
    return this.http.get<MlHealth>(`${API_URL}/ml/health`);
  }

  predict(features: number[]) {
    return this.http.post<Prediction>(`${API_URL}/ml/predict`, { features });
  }
}
