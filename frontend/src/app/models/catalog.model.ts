/** Catalog label under the trash rule (shared/trash-definition.json). null means unknown. */
export type Label = 'trash' | 'not_trash' | null;

export type Regime = 'LEO' | 'MEO' | 'GEO' | 'HEO';

/** One row of GET /api/v1/objects: an object's catalog fields, in the shape the Data grid uses. */
export interface CatalogRow {
  noradId: number;
  name: string;
  /** International designator, e.g. 2002-009A */
  objectId: string | null;
  /** PAY | R/B | DEB | UNK */
  type: string;
  /** Raw CelesTrak operational status code, null when blank */
  opsStatus: string | null;
  owner: string | null;
  launchDate: string | null;
  decayDate: string | null;
  perigee: number | null;
  apogee: number | null;
  inclination: number | null;
  period: number | null;
  rcs: number | null;
  regime: Regime | null;
  inOrbit: boolean;
  hasOrbitalValues: boolean;
  label: Label;
  prediction: { isTrash: boolean; confidence: number } | null;
  disagrees: boolean;
  /** The globe layer that has the object, or null when it has no position */
  orbitGroup: string | null;
  /** Only on GET /objects/:noradId, which returns the whole stored object: its GP orbit, if it has one */
  orbit?: { group: string } | null;
}

/**
 * Whether the globe can show the object: CelesTrak has its position, or it's an unknown with all four orbital
 * values, which the globe places approximately (plan.md §6).
 */
export const hasPosition = (row: CatalogRow) =>
  Boolean(row.orbitGroup ?? row.orbit) || (row.label === null && row.hasOrbitalValues);

interface LabelCounts {
  trash: number;
  notTrash: number;
  unknown: number;
}

/** GET /api/v1/summary: counts for the Overview. Every count is about in-orbit objects except `catalog`. */
export interface CatalogSummary {
  snapshot: { kind: string; source: string; dataAsOf: string; finishedAt: string } | null;
  catalog: number;
  inOrbit: number;
  labels: LabelCounts;
  types: Record<string, number>;
  noOrbitalValues: number;
  withPositions: number;
  regimes: ({ regime: Regime; total: number } & LabelCounts)[];
}
