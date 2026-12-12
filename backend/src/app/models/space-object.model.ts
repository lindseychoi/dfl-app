import mongoose, { Schema } from 'mongoose';

export type Label = 'trash' | 'not_trash';

/** Orbit regime from perigee and apogee (see regimeFor in catalog.service.ts). */
export type Regime = 'LEO' | 'MEO' | 'GEO' | 'HEO';
export const REGIMES: Regime[] = ['LEO', 'MEO', 'GEO', 'HEO'];

/** Which CelesTrak GP group an object's position came from. Our own names (plan.md §5). */
export type OrbitGroup = 'active' | 'fengyun-1c' | 'cosmos-2251' | 'iridium-33';
export const ORBIT_GROUPS: OrbitGroup[] = ['active', 'fengyun-1c', 'cosmos-2251', 'iridium-33'];

/** What parseSatcat produces from one SATCAT row: every column, typed, plus the derived fields. */
export interface CatalogFields {
  noradId: number;
  name: string;
  /** International designator, e.g. 2002-009A */
  objectId: string | null;
  /** Launch part of objectId, e.g. 2002-009. The train/test split groups by this. */
  launchGroup: string | null;
  /** PAY | R/B | DEB | UNK */
  type: string;
  /** Raw CelesTrak operational status code, null when blank */
  opsStatus: string | null;
  owner: string | null;
  launchDate: Date | null;
  launchSite: string | null;
  decayDate: Date | null;
  /** Minutes */
  period: number | null;
  /** Degrees */
  inclination: number | null;
  /** Kilometers above the surface */
  apogee: number | null;
  /** Kilometers above the surface */
  perigee: number | null;
  /** Radar cross section, m². Shown in the table, never a feature. */
  rcs: number | null;
  dataStatus: string | null;
  orbitCenter: string | null;
  orbitType: string | null;
  /** Not decayed and orbiting Earth */
  inOrbit: boolean;
  /** All four model inputs present (perigee, apogee, inclination, period). False means "no orbit data": never trained on or scored. */
  hasOrbitalValues: boolean;
  regime: Regime | null;
  /** The catalog's answer under shared/trash-definition.json; null means unknown */
  label: Label | null;
}

export interface Prediction {
  isTrash: boolean;
  confidence: number;
  modelVersion: string;
  /** The exact release that scored it (ml/training/train.py); scoring re-scores when it changes */
  releaseId: string;
  scoredAt: Date;
}

export interface Orbit {
  /** CelesTrak GP record in JSON (OMM) format, stored and returned unchanged */
  elements: Record<string, unknown>;
  epoch: Date;
  group: OrbitGroup;
}

export interface ISpaceObject extends CatalogFields {
  prediction: Prediction | null;
  /** label != null && label != prediction. Written with the prediction. */
  disagrees: boolean;
  /** Only set when a CelesTrak GP group covers the object (filled by a pull) */
  orbit: Orbit | null;
  firstSeenAt: Date;
  updatedAt: Date;
}

const predictionSchema = new Schema<Prediction>(
  {
    isTrash: { type: Boolean, required: true },
    confidence: { type: Number, required: true },
    modelVersion: { type: String, required: true },
    releaseId: { type: String, required: true },
    scoredAt: { type: Date, required: true },
  },
  { _id: false }
);

const orbitSchema = new Schema<Orbit>(
  {
    elements: { type: Schema.Types.Mixed, required: true },
    epoch: { type: Date, required: true },
    group: { type: String, enum: ORBIT_GROUPS, required: true },
  },
  { _id: false }
);

/**
 * One object from the CelesTrak SATCAT, keyed by NORAD ID (the `objects` collection, plan.md §3).
 * Catalog fields are written only by catalog.service.ts (seed and pull). prediction and orbit are
 * written by later steps and are never touched by a catalog load.
 */
const spaceObjectSchema = new Schema<ISpaceObject>(
  {
    noradId: { type: Number, required: true },
    name: { type: String, default: '' },
    objectId: { type: String, default: null },
    launchGroup: { type: String, default: null },
    type: { type: String, required: true },
    opsStatus: { type: String, default: null },
    owner: { type: String, default: null },
    launchDate: { type: Date, default: null },
    launchSite: { type: String, default: null },
    decayDate: { type: Date, default: null },
    period: { type: Number, default: null },
    inclination: { type: Number, default: null },
    apogee: { type: Number, default: null },
    perigee: { type: Number, default: null },
    rcs: { type: Number, default: null },
    dataStatus: { type: String, default: null },
    orbitCenter: { type: String, default: null },
    orbitType: { type: String, default: null },
    inOrbit: { type: Boolean, required: true },
    hasOrbitalValues: { type: Boolean, required: true },
    // enum checks skip null, so null (no orbital values / unknown label) is allowed
    regime: { type: String, enum: REGIMES, default: null },
    label: { type: String, enum: ['trash', 'not_trash'], default: null },
    prediction: { type: predictionSchema, default: null },
    disagrees: { type: Boolean, default: false },
    orbit: { type: orbitSchema, default: null },
  },
  {
    collection: 'objects',
    // firstSeenAt is set once, on insert; it powers "N new since model v1"
    timestamps: { createdAt: 'firstSeenAt', updatedAt: 'updatedAt' },
  }
);

spaceObjectSchema.index({ noradId: 1 }, { unique: true });
spaceObjectSchema.index({ updatedAt: -1 });
spaceObjectSchema.index({ inOrbit: 1 });
spaceObjectSchema.index({ label: 1 });
spaceObjectSchema.index({ type: 1 });
spaceObjectSchema.index({ name: 1 });

export const SpaceObject = mongoose.model<ISpaceObject>('SpaceObject', spaceObjectSchema);
