/**
 * Scores the catalog with the ML service (plan.md §3, "Scoring and storing predictions").
 * Express asks Flask in batches and does all the writing, so Flask never needs database access.
 */
import { AnyBulkWriteOperation } from 'mongoose';
import { AppError } from '../../middleware/error-handler';
import { Label, Prediction, SpaceObject } from '../models/space-object.model';
import * as mlService from './ml.service';
import { clearObjectCache } from './object.service';

const BATCH_SIZE = 1_000;

/** The catalog fields a prediction is compared with. */
interface Scorable extends mlService.OrbitValues {
  noradId: number;
  label: Label | null;
}

/** label != null && label != prediction: the Data page's "Model disagrees" filter. */
export const disagrees = (label: Label | null, isTrash: boolean) => label !== null && (label === 'trash') !== isTrash;

/** Score a picked catalog row. The batch endpoint includes the exact release that produced the verdict. */
export const scoreCatalogObject = async (noradId: number, orbit: mlService.OrbitValues) => {
  const { modelVersion, releaseId, predictions } = await mlService.predictBatch([{ noradId, ...orbit }]);
  if (predictions.length !== 1 || predictions[0].noradId !== noradId) {
    throw new AppError(502, 'The ML service returned a prediction for the wrong object');
  }
  const { isTrash, confidence } = predictions[0];
  const verdict = { isTrash, confidence, modelVersion };
  const prediction: Prediction = { ...verdict, releaseId, scoredAt: new Date() };

  // Match all four inputs at write time so a stale form or a custom orbit can't overwrite another orbit's score.
  const object = await SpaceObject.findOneAndUpdate(
    { noradId, inOrbit: true, hasOrbitalValues: true, ...orbit },
    [
      {
        $set: {
          prediction: { $literal: prediction },
          disagrees: { $and: [{ $ne: ['$label', null] }, { $ne: ['$label', isTrash ? 'trash' : 'not_trash'] }] },
        },
      },
    ],
    { updatePipeline: true, projection: { _id: 0, noradId: 1, name: 1, label: 1 } }
  ).lean();
  if (!object) {
    throw new AppError(409, 'The orbit no longer matches the catalog. Reload and select the object again.');
  }
  clearObjectCache();
  return { verdict, object };
};

/** The write for one scored object. */
export const predictionUpdate = (
  object: Pick<Scorable, 'noradId' | 'label'>,
  verdict: mlService.Verdict,
  release: { modelVersion: string; releaseId: string },
  scoredAt: Date
): AnyBulkWriteOperation => {
  const prediction: Prediction = { isTrash: verdict.isTrash, confidence: verdict.confidence, ...release, scoredAt };
  return {
    updateOne: {
      filter: { noradId: object.noradId },
      update: { $set: { prediction, disagrees: disagrees(object.label, verdict.isTrash) } },
    },
  };
};

export interface ScoreResult {
  modelVersion: string;
  releaseId: string;
  scored: number;
  cleared: number;
}

/**
 * Scores every in-orbit object with all four orbital values that the loaded release hasn't scored yet:
 * new objects, and everything after a new release. It compares release IDs, since two releases can both be v1.
 * Clears predictions from objects that can't be scored any more (decayed, or lost their orbital values), and
 * recomputes `disagrees` everywhere in case labels changed in a reload.
 */
export const scoreObjects = async (onProgress?: (done: number, total: number) => void): Promise<ScoreResult> => {
  const { modelVersion, releaseId } = await mlService.modelInfo();
  if (!modelVersion || !releaseId) {
    throw new Error('The ML service has no model loaded');
  }

  const todo = await SpaceObject.find(
    { inOrbit: true, hasOrbitalValues: true, 'prediction.releaseId': { $ne: releaseId } },
    { _id: 0, noradId: 1, label: 1, perigee: 1, apogee: 1, inclination: 1, period: 1 }
  ).lean<Scorable[]>();

  const scoredAt = new Date();
  let scored = 0;
  for (let start = 0; start < todo.length; start += BATCH_SIZE) {
    const batch = todo.slice(start, start + BATCH_SIZE);
    const result = await mlService.predictBatch(
      batch.map(({ noradId, perigee, apogee, inclination, period }) => ({ noradId, perigee, apogee, inclination, period }))
    );
    const byId = new Map(batch.map((object) => [object.noradId, object]));
    await SpaceObject.bulkWrite(
      result.predictions.map((verdict) =>
        // The response's version, not the one read at the start, in case a new model was promoted mid-run
        predictionUpdate(
          byId.get(verdict.noradId)!,
          verdict,
          { modelVersion: result.modelVersion, releaseId: result.releaseId },
          scoredAt
        )
      ),
      { ordered: false }
    );
    scored += result.predictions.length;
    onProgress?.(scored, todo.length);
  }

  const { modifiedCount: cleared } = await SpaceObject.updateMany(
    { prediction: { $ne: null }, $or: [{ inOrbit: false }, { hasOrbitalValues: false }] },
    { $set: { prediction: null, disagrees: false } }
  );
  // An update pipeline (an array), so it can read other fields; Mongoose 9 only accepts one with updatePipeline set
  await SpaceObject.updateMany(
    { prediction: { $ne: null } },
    [
      {
        $set: {
          disagrees: {
            $and: [{ $ne: ['$label', null] }, { $ne: [{ $eq: ['$label', 'trash'] }, '$prediction.isTrash'] }],
          },
        },
      },
    ],
    { updatePipeline: true }
  );

  clearObjectCache();
  return { modelVersion, releaseId, scored, cleared };
};
