/** Auth handlers: login, and "who am I" for the logged-in user. */
import { Request, Response, NextFunction } from 'express';
import * as authService from '../services/auth.service';
import { AppError } from '../../middleware/error-handler';
import { AuthRequest } from '../../middleware/auth';

/** Rejects a request that doesn't send an email and a password as text. */
export const login = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      throw new AppError(400, 'Email and password are required');
    }
    res.json(await authService.login(email, password));
  } catch (error) {
    next(error);
  }
};

/** Returns the logged-in user. Needs authenticate in front of it. */
export const me = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await authService.me(req.user!.id));
  } catch (error) {
    next(error);
  }
};
