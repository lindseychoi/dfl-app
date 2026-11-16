import { approximateElements, ShapeOnly } from './object.service';

/** VANGUARD 1 as the SATCAT lists it: a 1958 payload with a blank status, so its label is unknown. */
const VANGUARD_1: ShapeOnly = {
  noradId: 5,
  name: 'VANGUARD 1',
  objectId: '1958-002B',
  perigee: 651,
  apogee: 3819,
  inclination: 34.24,
  period: 132.59,
};
const EPOCH = new Date('2026-11-03T00:00:00Z');

describe('approximateElements', () => {
  it('keeps the real orbit shape', () => {
    const elements = approximateElements(VANGUARD_1, EPOCH);
    expect(elements.INCLINATION).toBe(34.24);
    expect(elements.MEAN_MOTION).toBeCloseTo(1440 / 132.59, 6);
    // (apogee - perigee) / (apogee + perigee + 2 Earth radii)
    expect(elements.ECCENTRICITY).toBeCloseTo((3819 - 651) / (3819 + 651 + 2 * 6378.135), 9);
    expect(elements.EPOCH).toBe('2026-11-03T00:00:00.000');
    expect(elements.BSTAR).toBe(0);
  });

  it('gives an object the same made-up angles every time, and different objects different ones', () => {
    const angles = (o: ShapeOnly) => {
      const e = approximateElements(o, EPOCH);
      return [e.RA_OF_ASC_NODE, e.ARG_OF_PERICENTER, e.MEAN_ANOMALY];
    };
    expect(angles(VANGUARD_1)).toEqual(angles({ ...VANGUARD_1 }));
    expect(angles(VANGUARD_1)).not.toEqual(angles({ ...VANGUARD_1, noradId: 11 }));
  });

  it('keeps every made-up angle between 0 and 360 degrees', () => {
    for (let noradId = 1; noradId <= 2_000; noradId++) {
      const e = approximateElements({ ...VANGUARD_1, noradId }, EPOCH);
      for (const angle of [e.RA_OF_ASC_NODE, e.ARG_OF_PERICENTER, e.MEAN_ANOMALY]) {
        expect(angle).toBeGreaterThanOrEqual(0);
        expect(angle).toBeLessThan(360);
      }
    }
  });
});
