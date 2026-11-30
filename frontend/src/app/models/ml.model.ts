/** What the ML service sends back. */
export interface MlHealth {
  status: string;
  timestamp: string;
  /** null when the ML service has no model loaded */
  modelVersion: string | null;
}

/** The four model inputs, in the catalog's units (km, km, degrees, minutes). */
export interface OrbitValues {
  perigee: number;
  apogee: number;
  inclination: number;
  period: number;
}

/** POST /ml/predict. confidence is the share of the forest's votes for the answer given (0.5 to 1), not calibrated. */
export interface Verdict {
  isTrash: boolean;
  confidence: number;
  modelVersion: string;
}

/** GET /report: the loaded model's report.json, written by ml/app/training.py (plan.md §4). */
export interface ModelReport {
  modelVersion: string;
  trainedAt: string;
  snapshot: { source: string; file: string; rows: number };
  definition: string;
  features: string[];
  settings: { starlink: 'include' | 'exclude'; blank_status: 'unknown' | 'trash'; trees: number; test_share: number };
  split: string;
  counts: {
    rows: number;
    inOrbit: number;
    withOrbitalValues: number;
    labeled: number;
    trash: number;
    notTrash: number;
    unknown: number;
    train: number;
    test: number;
    testLaunches: number;
    /** Starlink objects among the not-trash ones, counted before any are left out */
    starlinkNotTrash: number;
    starlinkLeftOut?: number;
  };
  metrics: {
    balancedAccuracy: number;
    baselineBalancedAccuracy: number;
    randomSplitBalancedAccuracy: number;
    noStarlinkBalancedAccuracy: number;
    trashRecall: number;
    notTrashRecall: number;
    trashPrecision: number;
    /** Rows are the catalog label, columns the prediction; not trash first, then trash */
    confusionMatrix: [[number, number], [number, number]];
    /** debris, rocketBody, deadPayload, and blankStatusPayload when those are trained as trash */
    recallByKind: Record<string, number>;
  };
  featureImportances: Record<string, number>;
  unknowns: { count: number; predictedTrash: number };
  mostConfidentTrash: { noradId: number; name: string; confidence: number }[];
}
