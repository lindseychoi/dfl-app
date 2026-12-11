/** Login accounts, managed from the Admin page. Passwords are only ever stored as bcrypt hashes. */
import bcrypt from 'bcryptjs';
import { Role, User } from '../models/user.model';
import { SALT_ROUNDS } from './auth.service';
import { AppError } from '../../middleware/error-handler';

export const MIN_PASSWORD_LENGTH = 8;
const ROLES: Role[] = ['user', 'admin'];
// Something@something.something: enough to catch typos, not a full RFC check
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Throws a 400 for a bad email, role or password. Returns the email lowercased and trimmed, the way it's stored. */
export const checkNewUser = (email: unknown, password: unknown, role: unknown) => {
  if (typeof email !== 'string' || !EMAIL.test(email.trim())) {
    throw new AppError(400, 'Enter a valid email address');
  }
  checkPassword(password);
  if (!ROLES.includes(role as Role)) {
    throw new AppError(400, 'Role must be user or admin');
  }
  return { email: email.trim().toLowerCase(), password: password as string, role: role as Role };
};

export const checkPassword = (password: unknown): string => {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError(400, `Passwords need at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  return password;
};

/** Every account, oldest first. Never includes the password hash. */
export const listUsers = async () => {
  // createdAt comes from the schema's timestamps option, which IUser doesn't declare
  const users = await User.find({}, { email: 1, role: 1, createdAt: 1 })
    .sort({ createdAt: 1 })
    .lean<{ _id: unknown; email: string; role: Role; createdAt: Date }[]>();
  return users.map(({ _id, email, role, createdAt }) => ({ id: String(_id), email, role, createdAt }));
};

export const createUser = async (email: unknown, password: unknown, role: unknown) => {
  const user = checkNewUser(email, password, role);
  if (await User.exists({ email: user.email })) {
    throw new AppError(409, `${user.email} already has an account`);
  }
  const created = await User.create({
    email: user.email,
    passwordHash: await bcrypt.hash(user.password, SALT_ROUNDS),
    role: user.role,
  });
  return { id: created.id, email: created.email, role: created.role };
};

export const resetPassword = async (id: string, password: unknown) => {
  const passwordHash = await bcrypt.hash(checkPassword(password), SALT_ROUNDS);
  const { matchedCount } = await User.updateOne({ _id: id }, { passwordHash });
  if (!matchedCount) {
    throw new AppError(404, 'User not found');
  }
};

/** Refuses to delete your own account or the last admin, so nobody can lock the team out of the Admin page. */
export const deleteUser = async (actorId: string, id: string) => {
  if (actorId === id) {
    throw new AppError(409, "You can't delete your own account");
  }
  const user = await User.findById(id, { role: 1 }).lean();
  if (!user) {
    throw new AppError(404, 'User not found');
  }
  if (user.role === 'admin' && (await User.countDocuments({ role: 'admin' })) <= 1) {
    throw new AppError(409, "You can't delete the last admin");
  }
  await User.deleteOne({ _id: id });
};
