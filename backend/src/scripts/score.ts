/**
 * Scores the catalog with the model the ML service has loaded (plan.md §3, "Scoring and storing predictions").
 * Only objects the loaded model hasn't scored yet are sent, so a second run right after is quick.
 *
 * Needs the ML service running (make ml). Run from backend/:  npm run score   (or `make score` from the repo root)
 */
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { runScoring } from './run-scoring';

dotenv.config();

const score = async () => {
  const { MONGODB_URI } = process.env;
  if (!MONGODB_URI) {
    throw new Error('MONGODB_URI must be set');
  }
  await mongoose.connect(MONGODB_URI);
  console.log(`Connected to database "${mongoose.connection.name}" on ${mongoose.connection.host}`);
  await runScoring();
};

score()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
