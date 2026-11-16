import type { OMMJsonObject } from 'satellite.js';

/**
 * Which CelesTrak GP group an object's position came from. 'approximate' means CelesTrak has no position for it:
 * an unknown placed on an orbit built from its catalog shape, at a made-up point along it.
 */
export type OrbitGroup = 'active' | 'fengyun-1c' | 'cosmos-2251' | 'iridium-33' | 'approximate';

/** One object the globe can place, as GET /api/v1/objects/orbits returns it (see plan.md §5). */
export interface OrbitObject {
  noradId: number;
  name: string;
  group: OrbitGroup;
  label: 'trash' | 'not_trash' | null;
  prediction: { isTrash: boolean; confidence: number } | null;
  /** CelesTrak's GP record in JSON (OMM) format, passed unchanged to satellite.js. */
  elements: OMMJsonObject;
}
