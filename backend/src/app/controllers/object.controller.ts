/** Catalog handlers: the object list, one object, globe positions, and the Overview summary. */
import { Request, Response, NextFunction } from 'express';
import * as objectService from '../services/object.service';
import { AppError } from '../../middleware/error-handler';

/**
 * Sends prebuilt JSON text. Express adds an ETag, and no-cache makes the browser check it every time,
 * so an unchanged list comes back as an empty 304 instead of several MB.
 */
const sendJsonText = (res: Response, json: string) => {
  res.set('Cache-Control', 'private, no-cache').type('json').send(json);
};

/** In-orbit objects; `?all=true` adds decayed and non-Earth objects. */
export const list = async (req: Request, res: Response, next: NextFunction) => {
  try {
    sendJsonText(res, await objectService.listObjectsJson(req.query.all === 'true'));
  } catch (error) {
    next(error);
  }
};

export const orbits = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    sendJsonText(res, await objectService.listOrbitsJson());
  } catch (error) {
    next(error);
  }
};

/** Rejects a NORAD ID that isn't a positive whole number. */
export const get = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { noradId } = req.params;
    if (typeof noradId !== 'string' || !/^\d+$/.test(noradId) || Number(noradId) === 0) {
      throw new AppError(400, 'NORAD ID must be a positive whole number');
    }
    res.json(await objectService.getObject(Number(noradId)));
  } catch (error) {
    next(error);
  }
};

export const summary = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await objectService.summary());
  } catch (error) {
    next(error);
  }
};
