/** Reads behind /objects and /summary. Writes to `objects` live in catalog.service.ts. */
import { AppError } from '../../middleware/error-handler';
import { Snapshot } from '../models/snapshot.model';
import { Prediction, REGIMES, SpaceObject } from '../models/space-object.model';

/** The columns the Data grid gets. Orbit elements stay out: they're big and only the globe needs them. */
const GRID_FIELDS = [
  'noradId',
  'name',
  'objectId',
  'type',
  'opsStatus',
  'owner',
  'launchDate',
  'decayDate',
  'perigee',
  'apogee',
  'inclination',
  'period',
  'rcs',
  'regime',
  'inOrbit',
  'hasOrbitalValues',
  'label',
  'prediction',
  'disagrees',
] as const;

const GRID_PROJECTION = { _id: 0, ...Object.fromEntries(GRID_FIELDS.map((f) => [f, 1])), 'orbit.group': 1 };

/** The part of a prediction the pages show. */
const publicPrediction = (p: Prediction | null | undefined) => (p ? { isTrash: p.isTrash, confidence: p.confidence } : null);

/** The most recent finished catalog load (seed or pull), or null before the first seed. Orbit-only loads don't count. */
const latestSnapshot = () =>
  Snapshot.findOne({ status: 'done', kind: { $ne: 'orbits' } }, { _id: 1, kind: 1, source: 1, dataAsOf: 1, finishedAt: 1 })
    .sort({ finishedAt: -1 })
    .lean();

// ---------------------------------------------------------------------------
// Cache for the big list responses
// ---------------------------------------------------------------------------

/**
 * Include the latest object write so scoring in another process invalidates this API's cached lists too.
 */
const cache = new Map<string, Promise<string>>();

export const clearObjectCache = () => cache.clear();

const cachedJson = async (name: string, build: () => Promise<unknown>): Promise<string> => {
  const [snapshot, latest] = await Promise.all([
    Snapshot.findOne({ status: { $in: ['done', 'failed'] } }, { _id: 1 }).sort({ finishedAt: -1 }).lean(),
    SpaceObject.findOne({}, { _id: 0, updatedAt: 1 }).sort({ updatedAt: -1 }).lean(),
  ]);
  const key = `${name}@${snapshot?._id ?? 'none'}:${latest?.updatedAt?.getTime() ?? 0}`;
  let json = cache.get(key);
  if (!json) {
    // Drop this response's copy from an older snapshot
    for (const old of cache.keys()) {
      if (old.startsWith(`${name}@`)) {
        cache.delete(old);
      }
    }
    json = build().then((value) => JSON.stringify(value));
    cache.set(key, json);
    // A failed build isn't cached; the caller still gets the error
    json.catch(() => cache.delete(key));
  }
  return json;
};

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** GET /objects: in-orbit objects (or every object with `all`), grid columns only, as JSON text. */
export const listObjectsJson = (all: boolean) =>
  cachedJson(all ? 'objects-all' : 'objects', async () => {
    const docs = await SpaceObject.find(all ? {} : { inOrbit: true }, GRID_PROJECTION).sort({ noradId: 1 }).lean();
    return docs.map(({ orbit, prediction, ...fields }) => ({
      ...fields,
      prediction: publicPrediction(prediction),
      // Which globe layer has the object, so the grid can offer "show on globe"
      orbitGroup: orbit?.group ?? null,
    }));
  });

// ---------------------------------------------------------------------------
// Approximate orbits for unknowns
// ---------------------------------------------------------------------------

/** Earth's equatorial radius in km, as SGP4 uses it (WGS-72). */
const EARTH_RADIUS_KM = 6378.135;

/** A repeatable number in [0, 360) per object and angle, so an approximate dot stays put between page loads. */
const angleFor = (noradId: number, salt: number) => {
  let h = Math.imul(noradId ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) / 2 ** 32) * 360;
};

export interface ShapeOnly {
  noradId: number;
  name: string;
  objectId: string | null;
  perigee: number;
  apogee: number;
  inclination: number;
  period: number;
}

/**
 * GP elements built from the catalog's orbit shape alone, for objects CelesTrak has no position for.
 * Height, shape, tilt and period are real (perigee, apogee, inclination, period). Which way the orbit faces
 * and where the object is along it aren't in the catalog, so those three angles are made up, repeatably,
 * from the NORAD ID. No drag, so the dot just circles its orbit.
 */
export const approximateElements = (o: ShapeOnly, epoch: Date) => {
  const apogeeRadius = o.apogee + EARTH_RADIUS_KM;
  const perigeeRadius = o.perigee + EARTH_RADIUS_KM;
  return {
    OBJECT_NAME: o.name,
    OBJECT_ID: o.objectId ?? '',
    // GP epochs are UTC without a zone
    EPOCH: epoch.toISOString().replace('Z', ''),
    MEAN_MOTION: 1440 / o.period,
    ECCENTRICITY: (apogeeRadius - perigeeRadius) / (apogeeRadius + perigeeRadius),
    INCLINATION: o.inclination,
    RA_OF_ASC_NODE: angleFor(o.noradId, 0),
    ARG_OF_PERICENTER: angleFor(o.noradId, 1),
    MEAN_ANOMALY: angleFor(o.noradId, 2),
    NORAD_CAT_ID: o.noradId,
    ELEMENT_SET_NO: 999,
    BSTAR: 0,
    MEAN_MOTION_DOT: 0,
    MEAN_MOTION_DDOT: 0,
  };
};

/**
 * GET /objects/orbits: objects with CelesTrak GP elements, in the shape the globe expects (plan.md §5),
 * plus unknowns that have no public position, placed approximately (`group: 'approximate'`).
 */
export const listOrbitsJson = () =>
  cachedJson('orbits', async () => {
    const [docs, unknowns, snapshot] = await Promise.all([
      SpaceObject.find({ orbit: { $ne: null } }, { _id: 0, noradId: 1, name: 1, label: 1, prediction: 1, orbit: 1 })
        .sort({ noradId: 1 })
        .lean(),
      SpaceObject.find(
        { inOrbit: true, label: null, hasOrbitalValues: true, orbit: null },
        { _id: 0, noradId: 1, name: 1, objectId: 1, prediction: 1, perigee: 1, apogee: 1, inclination: 1, period: 1 }
      )
        .sort({ noradId: 1 })
        .lean(),
      latestSnapshot(),
    ]);
    // Approximate dots start from the catalog's date; without drag the date only shifts where they are on their orbit
    const epoch = snapshot?.dataAsOf ?? new Date();
    return [
      ...docs.map((doc) => ({
        noradId: doc.noradId,
        name: doc.name,
        group: doc.orbit!.group,
        label: doc.label ?? null,
        prediction: publicPrediction(doc.prediction),
        elements: doc.orbit!.elements,
      })),
      ...unknowns.map((doc) => ({
        noradId: doc.noradId,
        name: doc.name,
        group: 'approximate',
        label: null,
        prediction: publicPrediction(doc.prediction),
        elements: approximateElements(doc as ShapeOnly, epoch),
      })),
    ];
  });

/** GET /objects/:noradId: everything stored for one object, or a 404. */
export const getObject = async (noradId: number) => {
  const doc = await SpaceObject.findOne({ noradId }, { _id: 0, __v: 0 }).lean();
  if (!doc) {
    throw new AppError(404, `No object with NORAD ID ${noradId}`);
  }
  return doc;
};

interface Count {
  _id: string | null;
  n: number;
}

interface SummaryFacets {
  byLabel: Count[];
  byType: Count[];
  byRegime: { _id: { regime: string; label: string | null }; n: number }[];
  noOrbitalValues: { n: number }[];
  withPositions: { n: number }[];
}

/** Turns grouped label counts into { trash, notTrash, unknown }. */
const labelCounts = (counts: { label: string | null; n: number }[]) => {
  const result = { trash: 0, notTrash: 0, unknown: 0 };
  for (const { label, n } of counts) {
    if (label === 'trash') {
      result.trash += n;
    } else if (label === 'not_trash') {
      result.notTrash += n;
    } else {
      result.unknown += n;
    }
  }
  return result;
};

/**
 * GET /summary: the Overview tiles. Every count is about in-orbit objects except `catalog` (the whole catalog,
 * decayed included). Counts only: the page works out shares, so there's one rounding rule.
 */
export const summary = async () => {
  const [snapshot, catalog, [facets]] = await Promise.all([
    latestSnapshot(),
    SpaceObject.countDocuments(),
    SpaceObject.aggregate<SummaryFacets>([
      { $match: { inOrbit: true } },
      {
        $facet: {
          byLabel: [{ $group: { _id: '$label', n: { $sum: 1 } } }],
          byType: [{ $group: { _id: '$type', n: { $sum: 1 } } }],
          byRegime: [
            { $match: { regime: { $ne: null } } },
            { $group: { _id: { regime: '$regime', label: '$label' }, n: { $sum: 1 } } },
          ],
          noOrbitalValues: [{ $match: { hasOrbitalValues: false } }, { $count: 'n' }],
          withPositions: [{ $match: { orbit: { $ne: null } } }, { $count: 'n' }],
        },
      },
    ]),
  ]);

  const labels = labelCounts(facets.byLabel.map(({ _id, n }) => ({ label: _id, n })));

  return {
    snapshot: snapshot && {
      kind: snapshot.kind,
      source: snapshot.source,
      dataAsOf: snapshot.dataAsOf,
      finishedAt: snapshot.finishedAt,
    },
    catalog,
    inOrbit: labels.trash + labels.notTrash + labels.unknown,
    labels,
    types: Object.fromEntries(facets.byType.map(({ _id, n }) => [_id, n])),
    /** Missing perigee, apogee, inclination or period: shown, never scored */
    noOrbitalValues: facets.noOrbitalValues[0]?.n ?? 0,
    /** Has GP elements, so it's on the globe */
    withPositions: facets.withPositions[0]?.n ?? 0,
    regimes: REGIMES.map((regime) => {
      const counts = labelCounts(
        facets.byRegime.filter(({ _id }) => _id.regime === regime).map(({ _id, n }) => ({ label: _id.label, n }))
      );
      return { regime, total: counts.trash + counts.notTrash + counts.unknown, ...counts };
    }),
  };
};
