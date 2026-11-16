/**
 * Getting CelesTrak SATCAT data into the `objects` collection (plan.md §3, "Getting data in").
 * The seed and the admin pull both go through here, so they parse and label identically.
 */
import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse/sync';
import { CatalogFields, Label, Orbit, ORBIT_GROUPS, OrbitGroup, Regime, SpaceObject } from '../models/space-object.model';
import { Snapshot, SnapshotKind } from '../models/snapshot.model';

// ---------------------------------------------------------------------------
// The trash rule
// ---------------------------------------------------------------------------

/** The trash rule, shared with the training script so the two can't drift apart. */
export interface TrashDefinition {
  definition: string;
  trashTypes: string[];
  deadPayloadStatus: string[];
  workingPayloadStatus: string[];
}

// src/app/services and dist/app/services are both four levels below the repo root.
const TRASH_DEFINITION_PATH = path.resolve(__dirname, '../../../../shared/trash-definition.json');

const loadTrashDefinition = (): TrashDefinition => {
  const definition = JSON.parse(fs.readFileSync(TRASH_DEFINITION_PATH, 'utf8'));
  for (const key of ['trashTypes', 'deadPayloadStatus', 'workingPayloadStatus']) {
    const value = definition[key];
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
      throw new Error(`${TRASH_DEFINITION_PATH}: ${key} must be a list of strings`);
    }
  }
  return definition;
};

export const trashDefinition = loadTrashDefinition();

/** The catalog's label under the trash rule. null (unknown) when neither the trash nor the working rule matches. */
export const labelFor = (type: string, opsStatus: string | null): Label | null => {
  if (trashDefinition.trashTypes.includes(type)) {
    return 'trash';
  }
  if (type !== 'PAY' || opsStatus === null) {
    return null;
  }
  if (trashDefinition.deadPayloadStatus.includes(opsStatus)) {
    return 'trash';
  }
  if (trashDefinition.workingPayloadStatus.includes(opsStatus)) {
    return 'not_trash';
  }
  return null;
};

// ---------------------------------------------------------------------------
// Orbit regime
// ---------------------------------------------------------------------------

// Altitude limits in km, from ESA's orbit classes: LEO is below 2,000 km and the GEO region is 31,570–40,002 km.
const LEO_MAX_KM = 2_000;
const GEO_REGION_MIN_KM = 31_570;
const GEO_REGION_MAX_KM = 40_002;

/**
 * Orbit regime from perigee and apogee, simplified to four buckets (inclination is ignored):
 * - LEO: the whole orbit below 2,000 km
 * - MEO: the whole orbit between 2,000 km and the GEO region
 * - GEO: the whole orbit inside the GEO region, including graveyard orbits just above it
 * - HEO: everything else: elliptical orbits that cross regions (GTO, Molniya) and orbits beyond GEO
 */
export const regimeFor = (perigee: number | null, apogee: number | null): Regime | null => {
  if (perigee === null || apogee === null) {
    return null;
  }
  if (apogee <= LEO_MAX_KM) {
    return 'LEO';
  }
  if (perigee >= GEO_REGION_MIN_KM && apogee <= GEO_REGION_MAX_KM) {
    return 'GEO';
  }
  if (perigee >= LEO_MAX_KM && apogee < GEO_REGION_MIN_KM) {
    return 'MEO';
  }
  return 'HEO';
};

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** SATCAT CSV columns the parser reads. A file missing any of them is refused instead of loaded half-empty. */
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
] as const;

type Column = (typeof COLUMNS)[number];
type SatcatRow = Record<Column, string>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Typed readers for one row. Blank becomes null; a value that is there but isn't a number or date
 * throws, so a format change at CelesTrak fails the load loudly instead of storing wrong data.
 */
const rowReader = (row: SatcatRow, rowNumber: number) => {
  const raw = (column: Column) => row[column].trim();
  const reject = (column: Column, expected: string): never => {
    throw new Error(`SATCAT row ${rowNumber}: ${column} should be ${expected}, got "${row[column]}"`);
  };

  return {
    reject,
    text: (column: Column): string | null => raw(column) || null,
    number: (column: Column): number | null => {
      const value = raw(column);
      if (!value) {
        return null;
      }
      const n = Number(value);
      return Number.isFinite(n) ? n : reject(column, 'a number');
    },
    date: (column: Column): Date | null => {
      const value = raw(column);
      if (!value) {
        return null;
      }
      const date = new Date(`${value}T00:00:00Z`);
      return ISO_DATE.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
        ? date
        : reject(column, 'a date (YYYY-MM-DD)');
    },
  };
};

const parseRow = (row: SatcatRow, rowNumber: number): CatalogFields => {
  const read = rowReader(row, rowNumber);

  const noradIdText = read.text('NORAD_CAT_ID');
  if (!noradIdText || !/^\d+$/.test(noradIdText)) {
    read.reject('NORAD_CAT_ID', 'a whole number');
  }

  const objectId = read.text('OBJECT_ID');
  // A blank type is treated as UNK, the catalog's own "unknown"
  const type = read.text('OBJECT_TYPE') ?? 'UNK';
  const opsStatus = read.text('OPS_STATUS_CODE');
  const decayDate = read.date('DECAY_DATE');
  const orbitCenter = read.text('ORBIT_CENTER');
  const period = read.number('PERIOD');
  const inclination = read.number('INCLINATION');
  const apogee = read.number('APOGEE');
  const perigee = read.number('PERIGEE');

  return {
    noradId: Number(noradIdText),
    name: read.text('OBJECT_NAME') ?? '',
    objectId,
    // 2002-009A → 2002-009: every piece from one launch (or one breakup) shares it
    launchGroup: objectId?.match(/^\d{4}-\d{3}/)?.[0] ?? null,
    type,
    opsStatus,
    owner: read.text('OWNER'),
    launchDate: read.date('LAUNCH_DATE'),
    launchSite: read.text('LAUNCH_SITE'),
    decayDate,
    period,
    inclination,
    apogee,
    perigee,
    rcs: read.number('RCS'),
    dataStatus: read.text('DATA_STATUS_CODE'),
    orbitCenter,
    orbitType: read.text('ORBIT_TYPE'),
    inOrbit: decayDate === null && orbitCenter === 'EA',
    hasOrbitalValues: [perigee, apogee, inclination, period].every((v) => v !== null),
    regime: regimeFor(perigee, apogee),
    label: labelFor(type, opsStatus),
  };
};

/** CelesTrak SATCAT CSV text → one typed document per row, with inOrbit, launchGroup, label and the other derived fields. */
export const parseSatcat = (csv: string): CatalogFields[] => {
  const rows: SatcatRow[] = parse(csv, { columns: true, skip_empty_lines: true, bom: true });
  if (rows.length === 0) {
    throw new Error('The SATCAT CSV has no rows');
  }
  const missing = COLUMNS.filter((column) => !(column in rows[0]));
  if (missing.length > 0) {
    throw new Error(`The SATCAT CSV is missing columns: ${missing.join(', ')}`);
  }

  const docs = rows.map((row, i) => parseRow(row, i + 1));

  // Two rows with one NORAD ID would race each other in the same bulk write
  const seen = new Set<number>();
  for (const { noradId } of docs) {
    if (seen.has(noradId)) {
      throw new Error(`The SATCAT CSV has NORAD ID ${noradId} more than once`);
    }
    seen.add(noradId);
  }
  return docs;
};

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

const BATCH_SIZE = 1_000;

export type Progress = (written: number, total: number) => void;

/**
 * Writes catalog fields onto `objects` by NORAD ID, BATCH_SIZE documents per bulkWrite.
 * Only the catalog fields are set, so prediction and orbit survive a reload.
 * Returns how many objects were new and how many already existed.
 */
export const upsertObjects = async (docs: CatalogFields[], onProgress?: Progress) => {
  let inserted = 0;
  let updated = 0;
  for (let start = 0; start < docs.length; start += BATCH_SIZE) {
    const batch = docs.slice(start, start + BATCH_SIZE);
    const result = await SpaceObject.bulkWrite(
      batch.map((doc) => ({
        updateOne: { filter: { noradId: doc.noradId }, update: { $set: doc }, upsert: true },
      })),
      { ordered: false }
    );
    inserted += result.upsertedCount;
    updated += result.matchedCount;
    onProgress?.(start + batch.length, docs.length);
  }
  return { inserted, updated };
};

// ---------------------------------------------------------------------------
// Orbits (CelesTrak GP elements, for the globe)
// ---------------------------------------------------------------------------

/** GP fields satellite.js needs to place an object (plan.md §5, the /objects/orbits contract). */
const GP_FIELDS = [
  'OBJECT_NAME',
  'OBJECT_ID',
  'EPOCH',
  'MEAN_MOTION',
  'ECCENTRICITY',
  'INCLINATION',
  'RA_OF_ASC_NODE',
  'ARG_OF_PERICENTER',
  'MEAN_ANOMALY',
  'NORAD_CAT_ID',
  'ELEMENT_SET_NO',
  'BSTAR',
  'MEAN_MOTION_DOT',
  'MEAN_MOTION_DDOT',
] as const;

export interface OrbitEntry {
  noradId: number;
  orbit: Orbit;
}

/**
 * One CelesTrak GP group in JSON (OMM) format → one orbit per object. Each record is stored unchanged
 * as `elements`. Like parseSatcat, a record missing a field or with a bad epoch fails the whole group.
 */
export const parseGp = (json: string, group: OrbitGroup): OrbitEntry[] => {
  const records: unknown = JSON.parse(json);
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`GP group ${group} has no records`);
  }
  return records.map((record: Record<string, unknown>, i) => {
    const missing = GP_FIELDS.filter((field) => !(field in record));
    if (missing.length > 0) {
      throw new Error(`GP group ${group}, record ${i + 1}: missing ${missing.join(', ')}`);
    }
    const noradId = record.NORAD_CAT_ID;
    if (!Number.isInteger(noradId) || (noradId as number) <= 0) {
      throw new Error(`GP group ${group}, record ${i + 1}: NORAD_CAT_ID should be a whole number, got ${noradId}`);
    }
    // GP epochs are UTC without a zone, e.g. 2026-11-02T06:12:34.567
    const epoch = new Date(`${record.EPOCH}Z`);
    if (Number.isNaN(epoch.getTime())) {
      throw new Error(`GP group ${group}, record ${i + 1}: EPOCH should be a date, got "${record.EPOCH}"`);
    }
    return { noradId: noradId as number, orbit: { elements: record, epoch, group } };
  });
};

/** Checks a file's base name is one of our group names (active, fengyun-1c, ...). */
export const isOrbitGroup = (name: string): name is OrbitGroup => (ORBIT_GROUPS as string[]).includes(name);

/**
 * Makes `entries` the complete set of orbits: sets each one on its object, and clears the orbit from
 * every object not in the set, so an object that left a group drops off the globe. Objects that aren't
 * in the catalog yet are skipped. Returns how many were set and how many were skipped.
 */
export const applyOrbits = async (entries: OrbitEntry[]) => {
  const seen = new Set<number>();
  for (const { noradId } of entries) {
    if (seen.has(noradId)) {
      throw new Error(`NORAD ID ${noradId} is in more than one GP group`);
    }
    seen.add(noradId);
  }

  let matched = 0;
  for (let start = 0; start < entries.length; start += BATCH_SIZE) {
    const batch = entries.slice(start, start + BATCH_SIZE);
    const result = await SpaceObject.bulkWrite(
      batch.map(({ noradId, orbit }) => ({ updateOne: { filter: { noradId }, update: { $set: { orbit } } } })),
      { ordered: false }
    );
    matched += result.matchedCount;
  }
  await SpaceObject.updateMany({ orbit: { $ne: null }, noradId: { $nin: [...seen] } }, { $set: { orbit: null } });
  return { rowsRead: entries.length, inserted: 0, updated: matched, notInCatalog: entries.length - matched };
};

/** parseSatcat then upsertObjects. Counts go on the snapshot. */
export const importSatcat = async (csv: string, onProgress?: Progress) => {
  const docs = parseSatcat(csv);
  // The unique noradId index has to exist before the first upsert, or a fresh database could get duplicates
  await SpaceObject.init();
  const { inserted, updated } = await upsertObjects(docs, onProgress);
  return { rowsRead: docs.length, inserted, updated };
};

export interface SnapshotInfo {
  kind: SnapshotKind;
  source: string;
  dataAsOf: Date;
}

/**
 * Records one data load in `snapshots`: running while `load` works, then done with its counts,
 * or failed with the error message (and the error is rethrown).
 */
export const recordSnapshot = async (
  info: SnapshotInfo,
  load: () => Promise<{ rowsRead: number; inserted: number; updated: number }>
) => {
  const snapshot = await Snapshot.create({ ...info, status: 'running', startedAt: new Date() });
  try {
    const counts = await load();
    const withOrbits = await SpaceObject.countDocuments({ orbit: { $ne: null } });
    snapshot.set({ ...counts, withOrbits, status: 'done', finishedAt: new Date() });
    await snapshot.save();
    return snapshot;
  } catch (error) {
    snapshot.set({ status: 'failed', finishedAt: new Date(), error: error instanceof Error ? error.message : String(error) });
    await snapshot.save();
    throw error;
  }
};
