import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User } from '../models/user.model';
import { AppError } from '../../middleware/error-handler';

/** How long a login token stays valid. The server refuses it after this. */
const TOKEN_EXPIRES_IN = '8h';

/** bcrypt cost used for every stored password. */
export const SALT_ROUNDS = 10;

/** Checks the email and password. Returns a signed token and the user, or a 401 (the same message for a wrong email or a wrong password). */
export const login = async (email: string, password: string) => {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  const valid = user && (await bcrypt.compare(password, user.passwordHash));
  if (!user || !valid) {
    throw new AppError(401, 'Invalid email or password');
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not set');
  }

  const payload = { id: user.id, role: user.role };
  const token = jwt.sign(payload, secret, { expiresIn: TOKEN_EXPIRES_IN });
  return {
    token,
    user: { id: user.id, email: user.email, role: user.role },
  };
};

/** The logged-in user's account, or a 404 if it was deleted after the token was issued. */
export const me = async (id: string) => {
  const user = await User.findById(id);
  if (!user) {
    throw new AppError(404, 'User not found');
  }
  return { id: user.id, email: user.email, role: user.role };
};
