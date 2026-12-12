import { SpaceObject } from '../models/space-object.model';
import * as mlService from './ml.service';
import { disagrees, predictionUpdate, scoreCatalogObject } from './scoring.service';

describe('scoreCatalogObject', () => {
  const orbit = { perigee: 553, apogee: 2893, inclination: 32.87, period: 120.94 };
  const object = { noradId: 11, name: 'VANGUARD 2', label: null };
  const result = {
    modelVersion: 'v1',
    releaseId: 'v1-abc',
    predictions: [{ noradId: 11, isTrash: true, confidence: 0.992 }],
  };

  afterEach(() => jest.restoreAllMocks());

  it('saves the release and verdict only against the exact catalog orbit', async () => {
    const predict = jest.spyOn(mlService, 'predictBatch').mockResolvedValue(result);
    const update = jest.spyOn(SpaceObject, 'findOneAndUpdate').mockReturnValue({
      lean: async () => object,
    } as ReturnType<typeof SpaceObject.findOneAndUpdate>);
    const verdict = { modelVersion: 'v1', isTrash: true, confidence: 0.992 };
    await expect(scoreCatalogObject(11, orbit)).resolves.toEqual({ object, verdict });
    expect(predict).toHaveBeenCalledWith([{ noradId: 11, ...orbit }]);
    expect(update).toHaveBeenCalledWith(
      { noradId: 11, inOrbit: true, hasOrbitalValues: true, ...orbit },
      [
        {
          $set: {
            prediction: { $literal: { ...verdict, releaseId: 'v1-abc', scoredAt: expect.any(Date) } },
            disagrees: expect.any(Object),
          },
        },
      ],
      expect.objectContaining({ updatePipeline: true })
    );
  });

  it('rejects a stale selection if the catalog row no longer matches', async () => {
    jest.spyOn(mlService, 'predictBatch').mockResolvedValue(result);
    jest.spyOn(SpaceObject, 'findOneAndUpdate').mockReturnValue({
      lean: async () => null,
    } as ReturnType<typeof SpaceObject.findOneAndUpdate>);
    await expect(scoreCatalogObject(11, orbit)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('never writes a score returned for a different object', async () => {
    jest.spyOn(mlService, 'predictBatch').mockResolvedValue(result);
    const update = jest.spyOn(SpaceObject, 'findOneAndUpdate');
    await expect(scoreCatalogObject(5, orbit)).rejects.toMatchObject({ statusCode: 502 });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('disagrees', () => {
  it('is true only when the catalog has a label and the model says the opposite', () => {
    expect(disagrees('trash', false)).toBe(true);
    expect(disagrees('not_trash', true)).toBe(true);
    expect(disagrees('trash', true)).toBe(false);
    expect(disagrees('not_trash', false)).toBe(false);
  });

  it('is false for unknowns: there is nothing to disagree with', () => {
    expect(disagrees(null, true)).toBe(false);
    expect(disagrees(null, false)).toBe(false);
  });
});

describe('predictionUpdate', () => {
  it('sets the prediction with the scoring model version and the disagreement', () => {
    const scoredAt = new Date('2026-11-29T00:00:00Z');
    const release = { modelVersion: 'v2', releaseId: 'v2-abc123' };
    expect(
      predictionUpdate({ noradId: 27386, label: 'trash' }, { isTrash: false, confidence: 0.62 }, release, scoredAt)
    ).toEqual({
      updateOne: {
        filter: { noradId: 27386 },
        update: {
          $set: {
            prediction: { isTrash: false, confidence: 0.62, modelVersion: 'v2', releaseId: 'v2-abc123', scoredAt },
            disagrees: true,
          },
        },
      },
    });
  });
});
