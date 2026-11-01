/** One-off script that creates the admin login from the SEED_ADMIN_* variables (or resets its password), then runs seedData. */
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { User } from '../app/models/user.model';
import { SALT_ROUNDS } from '../app/services/auth.service';

dotenv.config();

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

/** Sample data for the app. Empty for now: add your collections here. */
const seedData = async () => {
  // e.g. await Item.insertMany([{ name: 'First item' }]);
};

const seed = async () => {
  const { MONGODB_URI, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD } = process.env;
  if (!MONGODB_URI || !SEED_ADMIN_EMAIL || !SEED_ADMIN_PASSWORD) {
    throw new Error('MONGODB_URI, SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set');
  }

  await mongoose.connect(MONGODB_URI);
  await seedAdmin(SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD);
  await seedData();
};

seed()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
