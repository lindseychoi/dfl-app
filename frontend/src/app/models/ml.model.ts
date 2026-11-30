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

/** GET /categorizations: one run of the Categorize dialog, from anyone on the team. */
export interface Categorization {
  perigee: number;
  apogee: number;
  inclination: number;
  period: number;
  /** Set when the orbit came from a catalog object */
  noradId: number | null;
  name: string | null;
  catalogLabel: 'trash' | 'not_trash' | null;
  isTrash: boolean;
  confidence: number;
  modelVersion: string;
  userEmail: string;
  createdAt: string;
}

/** Scores for one slice of the test set (training/train.py `scores()`). A score is null when the slice can't support it. */
export interface SliceScores {
  balancedAccuracy: number | null;
  trashRecall: number | null;
  notTrashRecall: number | null;
  trashPrecision: number | null;
  support: { notTrash: number; trash: number };
}

/** An object in the report's ranked lists (held-out test objects). */
export interface RankedObject {
  noradId: number;
  name: string;
  kind: string;
  label: 'trash' | 'not trash';
  predicted: 'trash' | 'not trash';
  confidence: number;
  perigee: number;
  apogee: number;
  inclination: number;
  period: number;
}

/**
 * GET /report: the live model's report.json, written by ml/training/train.py and checked against
 * ml/training/report_schema.json. Only the fields the pages read are listed.
 */
export interface ModelReport {
  modelVersion: string;
  releaseId: string;
  trainedAt: string;
  snapshot: { source: string; file: string; rows: number };
  population: {
    snapshotRows: number;
    inEarthOrbit: number;
    labeled: { total: number; training: number; missingOrbitValues: number };
    unknown: { total: number; scoreable: number; missingOrbitValues: number };
  };
  definition: string;
  features: string[];
  model: { label: string; trees: number; params: { max_depth: number | null; min_samples_leaf: number } };
  split: string;
  splitDetails: { trainRows: number; testRows: number; trainLaunches: number; testLaunches: number };
  metrics: {
    /** On the held-out test set */
    balancedAccuracy: number;
    baselineBalancedAccuracy: number;
    /** Mean over 5-fold cross-validation grouped by launch: the headline number (decided Nov 29) */
    groupedCvBalancedAccuracy: number;
    groupedCvBalancedAccuracyStd: number;
    /** Mean over 5-fold cross-validation on a random split: leaky, for comparison */
    randomSplitBalancedAccuracy: number;
    launchWeightedBalancedAccuracy: number;
    launchYearBalancedAccuracy: number | null;
    trashRecall: number;
    notTrashRecall: number;
    trashPrecision: number;
    support: { notTrash: number; trash: number };
    /** Rows are the catalog label, columns the prediction; not trash first, then trash */
    confusionMatrix: [[number, number], [number, number]];
    /** Share right per kind: debris, rocketBody, deadPayload, workingPayload */
    recallByKind: Record<string, number>;
    excludingStarlink: SliceScores;
    excludingFengyun1c: SliceScores;
  };
  sensitivity: { launchYear: { trainedOn?: string; scoredOn?: string; skipped?: string } };
  /** Drop in balanced accuracy when each input is shuffled on the test set */
  permutationImportances: Record<string, { mean: number; std: number }>;
  unknowns: {
    count: number;
    predictedTrash: number;
    byType: Record<string, { rows: number; predictedTrash: number }>;
  };
  mostConfidentMistakes: RankedObject[];
  comparison: Record<string, { label: string; groupedCv: { balancedAccuracy: { mean: number; std: number } | null } }>;
}
