import mongoose, { Schema, Types } from 'mongoose';
import { Label } from './space-object.model';

/** One run of the Categorize dialog (the `categorizations` collection, plan.md §3). Shared by the whole team. */
export interface ICategorization {
  /** What was sent to the model */
  perigee: number;
  apogee: number;
  inclination: number;
  period: number;
  /** Set when the orbit came from a catalog object, so the catalog's answer can be shown next to the model's */
  noradId: number | null;
  name: string | null;
  catalogLabel: Label | null;
  isTrash: boolean;
  confidence: number;
  modelVersion: string;
  userId: Types.ObjectId;
  /** Stored at the time, so the list doesn't need a lookup per row */
  userEmail: string;
  createdAt: Date;
}

const categorizationSchema = new Schema<ICategorization>(
  {
    perigee: { type: Number, required: true },
    apogee: { type: Number, required: true },
    inclination: { type: Number, required: true },
    period: { type: Number, required: true },
    noradId: { type: Number, default: null },
    name: { type: String, default: null },
    catalogLabel: { type: String, enum: ['trash', 'not_trash', null], default: null },
    isTrash: { type: Boolean, required: true },
    confidence: { type: Number, required: true },
    modelVersion: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userEmail: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Overview reads the newest first
categorizationSchema.index({ createdAt: -1 });

export const Categorization = mongoose.model<ICategorization>('Categorization', categorizationSchema);
