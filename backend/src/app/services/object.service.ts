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
 * JSON text of the big list responses, rebuilt when a newer snapshot finishes.
 * Anything that writes to `objects` outside a snapshot (scoring, plan.md §9 step 7) must call clearObjectCache.
 */
const cache = new Map<string, Promise<string>>();

export const clearObjectCache = () => cache.clear();

const cachedJson = async (name: string, build: () => Promise<unknown>): Promise<string> => {
  const snapshot = await Snapshot.findOne({ status: { $in: ['done', 'failed'] } }, { _id: 1 })
    .sort({ finishedAt: -1 })
    .lean();
  const key = `${name}@${snapshot?._id ?? 'none'}`;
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

/** GET /objects/orbits: objects with CelesTrak GP elements, in the shape the globe expects (plan.md §5). */
export const listOrbitsJson = () =>
  cachedJson('orbits', async () => {
    const docs = await SpaceObject.find(
      { orbit: { $ne: null } },
      { _id: 0, noradId: 1, name: 1, label: 1, prediction: 1, orbit: 1 }
    )
      .sort({ noradId: 1 })
      .lean();
    return docs.map((doc) => ({
      noradId: doc.noradId,
      name: doc.name,
      group: doc.orbit!.group,
      label: doc.label ?? null,
      prediction: publicPrediction(doc.prediction),
      elements: doc.orbit!.elements,
    }));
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
