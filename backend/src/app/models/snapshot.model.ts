import mongoose, { Schema } from 'mongoose';

/** seed: the frozen SATCAT · orbits: the frozen GP elements only · pull: a live CelesTrak load of both */
export type SnapshotKind = 'seed' | 'orbits' | 'pull';
export type SnapshotStatus = 'running' | 'done' | 'failed';

export interface ISnapshot {
  kind: SnapshotKind;
  /** File name for a seed (satcat-2026-11-03.csv), source URL for a pull */
  source: string;
  status: SnapshotStatus;
  /** When the catalog data itself is from: the file's date for a seed, the download time for a pull */
  dataAsOf: Date;
  startedAt: Date;
  finishedAt: Date | null;
  rowsRead: number;
  /** Objects that weren't in the collection before this load */
  inserted: number;
  /** Existing objects this load refreshed */
  updated: number;
  /** Objects with CelesTrak GP elements (globe positions) after this load */
  withOrbits: number;
  error: string | null;
}

/** One record per data load, seed or pull (the `snapshots` collection, plan.md §3). */
const snapshotSchema = new Schema<ISnapshot>(
  {
    kind: { type: String, enum: ['seed', 'orbits', 'pull'], required: true },
    source: { type: String, required: true },
    status: { type: String, enum: ['running', 'done', 'failed'], required: true },
    dataAsOf: { type: Date, required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    rowsRead: { type: Number, default: 0 },
    inserted: { type: Number, default: 0 },
    updated: { type: Number, default: 0 },
    withOrbits: { type: Number, default: 0 },
    error: { type: String, default: null },
  },
  { collection: 'snapshots' }
);

// "Latest finished load" is the most common query
snapshotSchema.index({ status: 1, finishedAt: -1 });

export const Snapshot = mongoose.model<ISnapshot>('Snapshot', snapshotSchema);
