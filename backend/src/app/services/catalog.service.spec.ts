import fs from 'fs';
import path from 'path';
import { CatalogFields } from '../models/space-object.model';
import { isOrbitGroup, parseGp, parseSatcat, regimeFor } from './catalog.service';

const COLUMNS = [
  'OBJECT_NAME',
  'OBJECT_ID',
  'NORAD_CAT_ID',
  'OBJECT_TYPE',
  'OPS_STATUS_CODE',
  'OWNER',
  'LAUNCH_DATE',
  'LAUNCH_SITE',
  'DECAY_DATE',
  'PERIOD',
  'INCLINATION',
  'APOGEE',
  'PERIGEE',
  'RCS',
  'DATA_STATUS_CODE',
  'ORBIT_CENTER',
  'ORBIT_TYPE',
];

type Row = Record<string, string>;

/** ENVISAT as the SATCAT lists it: an in-orbit, nonoperational payload in LEO. Each test overrides what it's about. */
const ENVISAT: Row = {
  OBJECT_NAME: 'ENVISAT',
  OBJECT_ID: '2002-009A',
  NORAD_CAT_ID: '27386',
  OBJECT_TYPE: 'PAY',
  OPS_STATUS_CODE: '-',
  OWNER: 'ESA',
  LAUNCH_DATE: '2002-03-01',
  LAUNCH_SITE: 'FRGUI',
  DECAY_DATE: '',
  PERIOD: '100.12',
  INCLINATION: '98.20',
  APOGEE: '766',
  PERIGEE: '764',
  RCS: '18.2010',
  DATA_STATUS_CODE: '',
  ORBIT_CENTER: 'EA',
  ORBIT_TYPE: 'ORB',
};

/** A SATCAT CSV with one row per argument. Rows get distinct NORAD IDs unless they set their own. */
const satcat = (...rows: Partial<Row>[]) =>
  [
    COLUMNS.join(','),
    ...rows.map((row, i) => {
      const full: Row = { ...ENVISAT, NORAD_CAT_ID: String(i + 1), ...row };
      return COLUMNS.map((column) => full[column]).join(',');
    }),
  ].join('\n');

const parseOne = (row: Partial<Row> = {}) => parseSatcat(satcat(row))[0];

describe('parseSatcat: labels from shared/trash-definition.json', () => {
  test.each([
    ['debris', { OBJECT_TYPE: 'DEB', OPS_STATUS_CODE: '' }, 'trash'],
    ['rocket body', { OBJECT_TYPE: 'R/B', OPS_STATUS_CODE: '' }, 'trash'],
    ['rocket body marked operational', { OBJECT_TYPE: 'R/B', OPS_STATUS_CODE: '+' }, 'trash'],
    ['nonoperational payload', { OPS_STATUS_CODE: '-' }, 'trash'],
    ['operational payload', { OPS_STATUS_CODE: '+' }, 'not_trash'],
    ['partially operational payload', { OPS_STATUS_CODE: 'P' }, 'not_trash'],
    ['backup payload', { OPS_STATUS_CODE: 'B' }, 'not_trash'],
    ['spare payload', { OPS_STATUS_CODE: 'S' }, 'not_trash'],
    ['extended-mission payload', { OPS_STATUS_CODE: 'X' }, 'not_trash'],
    ['payload with a blank status', { OPS_STATUS_CODE: '' }, null],
    ['payload with status "?"', { OPS_STATUS_CODE: '?' }, null],
    ['unknown type', { OBJECT_TYPE: 'UNK', OPS_STATUS_CODE: '' }, null],
  ])('%s → %s', (_name, row, label) => {
    expect(parseOne(row).label).toBe(label);
  });
});

describe('parseSatcat: in orbit', () => {
  it('counts a live Earth-orbit object as in orbit', () => {
    expect(parseOne().inOrbit).toBe(true);
  });

  it('counts a decayed payload as out of orbit, with an unknown label', () => {
    const doc = parseOne({ OPS_STATUS_CODE: 'D', DECAY_DATE: '2012-05-09', ORBIT_TYPE: 'IMP' });
    expect(doc.inOrbit).toBe(false);
    expect(doc.decayDate).toEqual(new Date('2012-05-09T00:00:00Z'));
    expect(doc.label).toBeNull();
  });

  it('still labels decayed debris by type (training filters on inOrbit, not on label)', () => {
    const doc = parseOne({ OBJECT_TYPE: 'DEB', OPS_STATUS_CODE: 'D', DECAY_DATE: '2001-01-01' });
    expect(doc.inOrbit).toBe(false);
    expect(doc.label).toBe('trash');
  });

  it('counts an object orbiting the Moon as out of Earth orbit', () => {
    expect(parseOne({ ORBIT_CENTER: 'MO' }).inOrbit).toBe(false);
  });
});

describe('parseSatcat: values', () => {
  it('types every column and derives launchGroup', () => {
    const expected: CatalogFields = {
      noradId: 27386,
      name: 'ENVISAT',
      objectId: '2002-009A',
      launchGroup: '2002-009',
      type: 'PAY',
      opsStatus: '-',
      owner: 'ESA',
      launchDate: new Date('2002-03-01T00:00:00Z'),
      launchSite: 'FRGUI',
      decayDate: null,
      period: 100.12,
      inclination: 98.2,
      apogee: 766,
      perigee: 764,
      rcs: 18.201,
      dataStatus: null,
      orbitCenter: 'EA',
      orbitType: 'ORB',
      inOrbit: true,
      hasOrbitalValues: true,
      regime: 'LEO',
      label: 'trash',
    };
    expect(parseOne({ NORAD_CAT_ID: '27386' })).toEqual(expected);
  });

  it('takes the launch group from a three-letter piece designator', () => {
    expect(parseOne({ OBJECT_ID: '1999-025ABC' }).launchGroup).toBe('1999-025');
  });

  it('keeps an object with no orbital values, flagged and without a regime', () => {
    const doc = parseOne({ PERIOD: '', INCLINATION: '', APOGEE: '', PERIGEE: '', DATA_STATUS_CODE: 'NEA' });
    expect(doc).toMatchObject({
      period: null,
      inclination: null,
      apogee: null,
      perigee: null,
      dataStatus: 'NEA',
      hasOrbitalValues: false,
      regime: null,
      inOrbit: true,
      label: 'trash',
    });
  });

  it('flags an object missing only one of the four model inputs', () => {
    const doc = parseOne({ INCLINATION: '' });
    expect(doc.hasOrbitalValues).toBe(false);
    expect(doc.regime).toBe('LEO');
  });

  it('stores blank text and numbers as null', () => {
    expect(parseOne({ RCS: '', OWNER: '', LAUNCH_SITE: '' })).toMatchObject({ rcs: null, owner: null, launchSite: null });
  });
});

describe('parseSatcat: refuses bad files', () => {
  it('refuses a file with no rows', () => {
    expect(() => parseSatcat(COLUMNS.join(','))).toThrow('no rows');
  });

  it('refuses a file missing a column', () => {
    const csv = satcat({}).replace('PERIGEE', 'PERIGEE_KM');
    expect(() => parseSatcat(csv)).toThrow('missing columns: PERIGEE');
  });

  it('refuses a value that should be a number', () => {
    expect(() => parseOne({ PERIOD: 'n/a' })).toThrow('SATCAT row 1: PERIOD should be a number, got "n/a"');
  });

  it('refuses a value that should be a date', () => {
    expect(() => parseOne({ DECAY_DATE: '05/09/2012' })).toThrow('DECAY_DATE should be a date');
  });

  it('refuses a NORAD ID that is not a whole number', () => {
    expect(() => parseOne({ NORAD_CAT_ID: '27386A' })).toThrow('NORAD_CAT_ID should be a whole number');
  });

  it('refuses the same NORAD ID twice', () => {
    expect(() => parseSatcat(satcat({ NORAD_CAT_ID: '5' }, { NORAD_CAT_ID: '5' }))).toThrow('NORAD ID 5 more than once');
  });
});

describe('regimeFor', () => {
  test.each([
    ['ENVISAT', 764, 766, 'LEO'],
    ['LEO at the 2,000 km line', 1_990, 2_000, 'LEO'],
    ['GPS', 20_100, 20_300, 'MEO'],
    ['GEO', 35_780, 35_795, 'GEO'],
    ['GEO graveyard', 36_050, 36_100, 'GEO'],
    ['GTO rocket body', 200, 35_800, 'HEO'],
    ['Molniya', 500, 39_800, 'HEO'],
    ['beyond GEO', 56_374, 641_287, 'HEO'],
  ])('%s (%d × %d km) → %s', (_name, perigee, apogee, regime) => {
    expect(regimeFor(perigee, apogee)).toBe(regime);
  });

  it('has no regime without perigee and apogee', () => {
    expect(regimeFor(null, 766)).toBeNull();
  });
});

/** The counts profiled from this file in plan.md §4, so the seed matches what the team trains on. */
describe('the frozen snapshot, satcat-2026-11-03.csv', () => {
  let docs: CatalogFields[];
  let inOrbit: CatalogFields[];
  const count = (list: CatalogFields[], pick: (d: CatalogFields) => unknown) => {
    const counts: Record<string, number> = {};
    for (const d of list) {
      const key = String(pick(d));
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  };

  beforeAll(() => {
    const file = path.resolve(__dirname, '../../../../ml/data/satcat-2026-11-03.csv');
    docs = parseSatcat(fs.readFileSync(file, 'utf8'));
    inOrbit = docs.filter((d) => d.inOrbit);
  });

  it('has every object, 35,141 of them in Earth orbit', () => {
    expect(docs).toHaveLength(71_231);
    expect(inOrbit).toHaveLength(35_141);
  });

  it('labels the in-orbit objects as plan.md §4 counts them', () => {
    expect(count(inOrbit, (d) => d.label)).toEqual({ trash: 16_295, not_trash: 17_354, null: 1_492 });
  });

  it('has the in-orbit types plan.md §4 counts', () => {
    expect(count(inOrbit, (d) => d.type)).toEqual({ PAY: 20_253, DEB: 12_534, 'R/B': 2_301, UNK: 53 });
  });

  it('flags in-orbit objects without all four model inputs', () => {
    // 332 have no orbital values at all; 12 more lack only an inclination
    expect(inOrbit.filter((d) => d.regime === null)).toHaveLength(332);
    expect(inOrbit.filter((d) => !d.hasOrbitalValues)).toHaveLength(344);
  });

  it('groups Fengyun-1C debris into one launch group', () => {
    expect(inOrbit.filter((d) => d.launchGroup === '1999-025')).toHaveLength(2_316);
  });
});

/** ENVISAT as a CelesTrak GP record (JSON / OMM). Each test overrides what it's about. */
const ENVISAT_GP = {
  OBJECT_NAME: 'ENVISAT',
  OBJECT_ID: '2002-009A',
  EPOCH: '2026-11-02T06:12:34.567',
  MEAN_MOTION: 14.38,
  ECCENTRICITY: 0.0001,
  INCLINATION: 98.2,
  RA_OF_ASC_NODE: 120.5,
  ARG_OF_PERICENTER: 90.1,
  MEAN_ANOMALY: 270,
  NORAD_CAT_ID: 27386,
  ELEMENT_SET_NO: 999,
  BSTAR: 0.0001,
  MEAN_MOTION_DOT: 0,
  MEAN_MOTION_DDOT: 0,
};

const gp = (...records: Record<string, unknown>[]) => JSON.stringify(records);

describe('parseGp', () => {
  it('keeps the record unchanged and reads the epoch as UTC', () => {
    const [entry] = parseGp(gp({ ...ENVISAT_GP, EXTRA_FIELD: 'kept' }), 'active');
    expect(entry.noradId).toBe(27386);
    expect(entry.orbit.group).toBe('active');
    expect(entry.orbit.epoch).toEqual(new Date('2026-11-02T06:12:34.567Z'));
    expect(entry.orbit.elements).toEqual({ ...ENVISAT_GP, EXTRA_FIELD: 'kept' });
  });

  it('refuses an empty group', () => {
    expect(() => parseGp('[]', 'active')).toThrow('no records');
  });

  it('refuses a record missing a field satellite.js needs', () => {
    const { MEAN_ANOMALY, ...record } = ENVISAT_GP;
    expect(() => parseGp(gp(record), 'active')).toThrow('missing MEAN_ANOMALY');
  });

  it('refuses a bad NORAD ID or epoch', () => {
    expect(() => parseGp(gp({ ...ENVISAT_GP, NORAD_CAT_ID: '27386' }), 'active')).toThrow('NORAD_CAT_ID');
    expect(() => parseGp(gp({ ...ENVISAT_GP, EPOCH: 'yesterday' }), 'active')).toThrow('EPOCH');
  });

  it('knows the globe groups', () => {
    expect(isOrbitGroup('fengyun-1c')).toBe(true);
    expect(isOrbitGroup('starlink')).toBe(false);
  });
});

describe('the frozen GP elements, gp-2026-11-15', () => {
  const dir = path.resolve(__dirname, '../../../../ml/data/gp-2026-11-15');
  const load = (group: 'active' | 'fengyun-1c' | 'cosmos-2251' | 'iridium-33') =>
    parseGp(fs.readFileSync(path.join(dir, `${group}.json`), 'utf8'), group);

  it('parses every group, with no object in two groups', () => {
    const groups = (['active', 'fengyun-1c', 'cosmos-2251', 'iridium-33'] as const).map(load);
    expect(groups.map((g) => g.length)).toEqual([16_894, 1_988, 581, 109]);
    const ids = groups.flat().map((e) => e.noradId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
