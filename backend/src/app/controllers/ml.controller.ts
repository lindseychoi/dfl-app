/** ML handlers: pass requests through to the Python ML service. */
import { Request, Response, NextFunction } from 'express';
import * as categorizationService from '../services/categorization.service';
import * as mlService from '../services/ml.service';
import { scoreCatalogObject } from '../services/scoring.service';
import { AuthRequest } from '../../middleware/auth';
import { AppError } from '../../middleware/error-handler';

export const health = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await mlService.health());
  } catch (error) {
    next(error);
  }
};

const ORBIT_FIELDS = ['perigee', 'apogee', 'inclination', 'period'] as const;

/**
 * Rejects a request without the four orbital values as numbers. Range checks happen in the ML service (a 422).
 * Only a picked catalog orbit gets a stored score. Both kinds of runs go to Overview's history.
 */
export const predict = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const body = req.body ?? {};
    const missing = ORBIT_FIELDS.filter((field) => typeof body[field] !== 'number' || !Number.isFinite(body[field]));
    if (missing.length > 0) {
      throw new AppError(400, `${missing.join(', ')} must be numbers`);
    }
    const noradId = body.noradId ?? null;
    if (noradId !== null && (!Number.isInteger(noradId) || noradId <= 0)) {
      throw new AppError(400, 'noradId must be a positive whole number');
    }
    const [perigee, apogee, inclination, period] = ORBIT_FIELDS.map((field) => body[field] as number);
    const orbit = { perigee, apogee, inclination, period };
    const { verdict, object } = noradId === null
      ? { verdict: await mlService.predict(orbit), object: null }
      : await scoreCatalogObject(noradId, orbit);
    try {
      await categorizationService.recordCategorization(orbit, verdict, req.user!.id, object);
    } catch (error) {
      console.error('Could not save the categorization:', error);
    }
    res.json(verdict);
  } catch (error) {
    next(error);
  }
};

/** The newest runs of the Categorize dialog, from the whole team. `?limit=` (default 8, at most 50). */
export const recentCategorizations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const limit = Number(req.query.limit ?? 8);
    if (!Number.isInteger(limit)) {
      throw new AppError(400, 'limit must be a whole number');
    }
    res.json(await categorizationService.recentCategorizations(limit));
  } catch (error) {
    next(error);
  }
};

/** The live model's report.json, for Findings and Overview. */
export const report = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await mlService.modelReport());
  } catch (error) {
    next(error);
  }
};
