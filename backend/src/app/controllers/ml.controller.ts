/** ML handlers: pass requests through to the Python ML service. */
import { Request, Response, NextFunction } from 'express';
import * as mlService from '../services/ml.service';
import { AppError } from '../../middleware/error-handler';

export const health = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await mlService.health());
  } catch (error) {
    next(error);
  }
};

const ORBIT_FIELDS = ['perigee', 'apogee', 'inclination', 'period'] as const;

/** Rejects a request without the four orbital values as numbers. Range checks happen in the ML service (a 422). */
export const predict = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body ?? {};
    const missing = ORBIT_FIELDS.filter((field) => typeof body[field] !== 'number' || !Number.isFinite(body[field]));
    if (missing.length > 0) {
      throw new AppError(400, `${missing.join(', ')} must be numbers`);
    }
    const [perigee, apogee, inclination, period] = ORBIT_FIELDS.map((field) => body[field] as number);
    res.json(await mlService.predict({ perigee, apogee, inclination, period }));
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
