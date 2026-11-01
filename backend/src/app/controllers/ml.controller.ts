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

/** Rejects a request whose features aren't a non-empty list of numbers. */
export const predict = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { features } = req.body ?? {};
    if (!Array.isArray(features) || features.length === 0 || !features.every((f) => typeof f === 'number')) {
      throw new AppError(400, 'features must be a non-empty list of numbers');
    }
    res.json(await mlService.predict(features));
  } catch (error) {
    next(error);
  }
};
