import { disagrees, predictionUpdate } from './scoring.service';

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
    expect(predictionUpdate({ noradId: 27386, label: 'trash' }, { isTrash: false, confidence: 0.62 }, release, scoredAt)).toEqual({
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
