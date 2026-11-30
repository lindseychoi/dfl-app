/** Saving and listing runs of the Categorize dialog (plan.md §3, `categorizations`). */
import { Categorization } from '../models/categorization.model';
import { SpaceObject } from '../models/space-object.model';
import { User } from '../models/user.model';
import { OrbitValues, Verdict } from './ml.service';

/** Most runs Overview can ask for at once. */
export const MAX_RECENT = 50;

/** Saves one run. A catalog object's name and label are copied in, so the list reads without lookups. */
export const recordCategorization = async (
  orbit: OrbitValues,
  verdict: Verdict & { modelVersion: string },
  userId: string,
  noradId: number | null
) => {
  const [user, object] = await Promise.all([
    User.findById(userId, { email: 1 }).lean(),
    noradId === null ? null : SpaceObject.findOne({ noradId }, { _id: 0, name: 1, label: 1 }).lean(),
  ]);
  await Categorization.create({
    ...orbit,
    noradId: object ? noradId : null,
    name: object?.name ?? null,
    catalogLabel: object?.label ?? null,
    isTrash: verdict.isTrash,
    confidence: verdict.confidence,
    modelVersion: verdict.modelVersion,
    userId,
    userEmail: user?.email ?? 'unknown',
  });
};

/** The newest runs from everyone, newest first. */
export const recentCategorizations = (limit: number) =>
  Categorization.find({}, { _id: 0, userId: 0, __v: 0 })
    .sort({ createdAt: -1 })
    .limit(Math.min(Math.max(limit, 1), MAX_RECENT))
    .lean();
