import { AppError } from '../../middleware/error-handler';

/** How long to wait for the ML service before giving up. */
const TIMEOUT_MS = 30_000;

/**
 * Calls the Python ML service and returns its JSON. Sends ML_API_KEY so the service knows the call came from here.
 * A 4xx from the service keeps its status and message; anything else (down, timeout, 5xx) becomes a 502.
 * A 401/403 means ML_API_KEY doesn't match, which is a server setup problem, so it also becomes a 502:
 * passing a 401 on would make the frontend log the user out.
 */
const callMl = async <T>(path: string, body?: unknown): Promise<T> => {
  const baseUrl = process.env.ML_URL || 'http://localhost:8000';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.ML_API_KEY) {
    headers['X-API-Key'] = process.env.ML_API_KEY;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new AppError(502, 'ML service is unavailable');
  }

  const data = await response.json().catch(() => null);
  if (response.ok) {
    return data as T;
  }
  if (response.status === 401 || response.status === 403) {
    console.error('ML service rejected the API key. Check that ML_API_KEY matches in backend/.env and ml/.env.');
    throw new AppError(502, 'ML service error');
  }
  if (response.status >= 400 && response.status < 500) {
    throw new AppError(response.status, mlErrorMessage(data));
  }
  console.error('ML service error:', response.status, data);
  throw new AppError(502, 'ML service error');
};

/** The ML service sends { detail: "..." }, or for a validation failure { detail: [{ msg, loc }, ...] } (see ml/app/errors.py). */
const mlErrorMessage = (data: unknown): string => {
  const detail = (data as { detail?: unknown } | null)?.detail;
  if (typeof detail === 'string') {
    return detail;
  }
  if (Array.isArray(detail)) {
    // loc is the path to the bad field, e.g. ["features", 0] becomes "features.0"
    return detail.map((d: { msg?: string; loc?: unknown[] }) => `${d.loc?.join('.') || 'input'}: ${d.msg}`).join(', ');
  }
  return 'Invalid request to ML service';
};

/** The four model inputs, in the catalog's units (km, km, degrees, minutes). */
export interface OrbitValues {
  perigee: number;
  apogee: number;
  inclination: number;
  period: number;
}

export interface Verdict {
  isTrash: boolean;
  /** Share of the forest's votes for the answer given, 0.5 to 1. Not calibrated. */
  confidence: number;
}

export const health = () =>
  callMl<{ status: string; timestamp: string; modelVersion: string | null }>('/health');

export const predict = (orbit: OrbitValues) => callMl<Verdict & { modelVersion: string }>('/predict', orbit);

/** Up to 2,000 objects per call (ml/app/schemas.py). The version comes back so the caller stores the one that scored. */
export const predictBatch = (items: (OrbitValues & { noradId: number })[]) =>
  callMl<{ modelVersion: string; releaseId: string; predictions: (Verdict & { noradId: number })[] }>('/predict/batch', items);

/** releaseId identifies the exact trained release; two releases can share a display version like v1. */
export const modelInfo = () => callMl<{ modelVersion: string | null; releaseId: string | null }>('/model/info');

/** The loaded model's report.json (plan.md §4). Its shape is owned by ml/training/train.py (schema: ml/training/report_schema.json). */
export const modelReport = () => callMl<Record<string, unknown>>('/model/report');
