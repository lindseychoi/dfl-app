/**
 * One-off script that loads what the app needs into MongoDB:
 * 1. The admin login from SEED_ADMIN_* (created, or its password reset). Skipped when those aren't set,
 *    so loading the catalog into the shared database doesn't also reset the admin's password.
 * 2. The catalog: the frozen SATCAT snapshot into `objects`, recorded in `snapshots`. Skipped when
 *    `objects` already has data, so a re-run can't roll a newer pull back to this file.
 * 3. Globe positions: the frozen GP elements onto each object's `orbit`. Skipped when any object
 *    already has an orbit, for the same reason.
 * 4. Predictions: scores whatever the loaded model hasn't scored yet (score.ts). Skipped with a warning
 *    when the ML service isn't running; run `npm run score` later.
 *
 * Run from backend/:  npm run seed               (or `make seed` from the repo root)
 *                     npm run seed -- --force    load the catalog and orbits even if they're already there
 */
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import fs from 'fs';
import mongoose from 'mongoose';
import path from 'path';
import { SpaceObject } from '../app/models/space-object.model';
import { User } from '../app/models/user.model';
import { SALT_ROUNDS } from '../app/services/auth.service';
import { applyOrbits, importSatcat, isOrbitGroup, OrbitEntry, parseGp, recordSnapshot } from '../app/services/catalog.service';
import { runScoring } from './run-scoring';

dotenv.config();

/** The frozen snapshot the team trains on (plan.md §3). src/scripts and dist/scripts are both three levels below the repo root. */
const CATALOG_FILE = path.resolve(__dirname, '../../../ml/data/satcat-2026-11-03.csv');

/** Frozen CelesTrak GP groups, one <group>.json per globe layer (active, fengyun-1c, cosmos-2251, iridium-33). */
const ORBITS_DIR = path.resolve(__dirname, '../../../ml/data/gp-2026-11-15');

/** Print progress about this often while writing the catalog. */
const PROGRESS_EVERY = 10_000;

/** Creates the admin login, or resets its password if it already exists. */
const seedAdmin = async (email: string, password: string) => {
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  const { upsertedCount } = await User.updateOne(
    { email: email.toLowerCase() },
    { passwordHash, role: 'admin' },
    { upsert: true }
  );
  console.log(`${upsertedCount ? 'Created' : 'Updated'} admin ${email.toLowerCase()}`);
};

/** Loads the frozen SATCAT snapshot into `objects`, unless it already has data and force is off. */
const seedCatalog = async (force: boolean) => {
  const file = path.basename(CATALOG_FILE);
  const existing = await SpaceObject.estimatedDocumentCount();
  if (existing > 0 && !force) {
    console.log(
      `Skipped the catalog: objects already has ${existing.toLocaleString()} documents, possibly from a newer pull. ` +
        `Run "npm run seed -- --force" to load ${file} over them.`
    );
    return;
  }

  const date = file.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (!date) {
    throw new Error(`Can't tell what date ${file} is from. Name it satcat-YYYY-MM-DD.csv.`);
  }

  console.log(`Loading ${file} into objects...`);
  let logged = 0;
  const snapshot = await recordSnapshot(
    { kind: 'seed', source: file, dataAsOf: new Date(`${date}T00:00:00Z`) },
    () =>
      importSatcat(fs.readFileSync(CATALOG_FILE, 'utf8'), (written, total) => {
        if (written - logged >= PROGRESS_EVERY || written === total) {
          console.log(`  ${written.toLocaleString()} / ${total.toLocaleString()}`);
          logged = written;
        }
      })
  );
  console.log(
    `Loaded ${file}: ${snapshot.rowsRead.toLocaleString()} rows, ` +
      `${snapshot.inserted.toLocaleString()} new, ${snapshot.updated.toLocaleString()} updated`
  );
};

/** Loads the frozen GP elements onto `objects`, unless an object already has an orbit and force is off. */
const seedOrbits = async (force: boolean) => {
  const dir = path.basename(ORBITS_DIR);
  if (!force && (await SpaceObject.exists({ orbit: { $ne: null } }))) {
    console.log(
      'Skipped orbits: objects already have positions, possibly from a newer pull. ' +
        `Run "npm run seed -- --force" to load ${dir} over them.`
    );
    return;
  }

  const date = dir.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (!date) {
    throw new Error(`Can't tell what date ${dir} is from. Name it gp-YYYY-MM-DD.`);
  }

  const entries: OrbitEntry[] = [];
  for (const file of fs.readdirSync(ORBITS_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const group = path.basename(file, '.json');
    if (!isOrbitGroup(group)) {
      throw new Error(`${dir}/${file}: ${group} isn't a globe group. Name the file after one of the groups in space-object.model.ts.`);
    }
    entries.push(...parseGp(fs.readFileSync(path.join(ORBITS_DIR, file), 'utf8'), group));
  }

  console.log(`Loading ${entries.length.toLocaleString()} orbits from ${dir}...`);
  let skipped = 0;
  await recordSnapshot({ kind: 'orbits', source: dir, dataAsOf: new Date(`${date}T00:00:00Z`) }, async () => {
    const counts = await applyOrbits(entries);
    skipped = counts.notInCatalog;
    return counts;
  });
  console.log(
    `Loaded ${dir}: ${(entries.length - skipped).toLocaleString()} objects have positions, ` +
      `${skipped.toLocaleString()} skipped (not in the catalog yet)`
  );
};

const seed = async () => {
  const { MONGODB_URI, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD } = process.env;
  if (!MONGODB_URI) {
    throw new Error('MONGODB_URI must be set');
  }

  await mongoose.connect(MONGODB_URI);
  // Say where the writes are going: this is often the shared Atlas database
  console.log(`Connected to database "${mongoose.connection.name}" on ${mongoose.connection.host}`);

  if (SEED_ADMIN_EMAIL && SEED_ADMIN_PASSWORD) {
    await seedAdmin(SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD);
  } else {
    console.log('Skipped the admin: SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are not set');
  }
  const force = process.argv.includes('--force');
  await seedCatalog(force);
  await seedOrbits(force);
  try {
    await runScoring();
  } catch (err) {
    console.log(`Skipped scoring (${(err as Error).message}). Start the ML service and run "npm run score".`);
  }
};

seed()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
