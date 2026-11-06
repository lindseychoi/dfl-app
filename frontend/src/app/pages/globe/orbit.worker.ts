/// <reference lib="webworker" />
import { OMMJsonObject, SatRec, eciToEcf, gstime, json2satrec, propagate } from 'satellite.js';

/*
 * Works out where each object is, off the main thread so the globe stays smooth.
 * Send { elements } once, then { time } whenever positions are needed.
 * Replies with x, y, z in meters (Earth-fixed) per object; NaN where SGP4 fails.
 */

let satrecs: (SatRec | null)[] = [];

addEventListener('message', ({ data }: MessageEvent<{ elements?: OMMJsonObject[]; time?: number }>) => {
  if (data.elements) {
    satrecs = data.elements.map((omm) => {
      try {
        return json2satrec(omm);
      } catch {
        return null;
      }
    });
  }
  if (data.time !== undefined) {
    const date = new Date(data.time);
    const gmst = gstime(date);
    const positions = new Float64Array(satrecs.length * 3).fill(NaN);
    satrecs.forEach((satrec, i) => {
      const eci = satrec && propagate(satrec, date)?.position;
      if (eci) {
        const ecf = eciToEcf(eci, gmst);
        positions.set([ecf.x * 1000, ecf.y * 1000, ecf.z * 1000], i * 3);
      }
    });
    postMessage(positions, [positions.buffer]);
  }
});
