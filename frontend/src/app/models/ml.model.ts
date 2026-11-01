/** What the ML service sends back. */
export interface MlHealth {
  status: string;
  timestamp: string;
}

export interface Prediction {
  prediction: number;
}
