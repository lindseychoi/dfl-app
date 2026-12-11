/** Account handlers for the Admin page. Mounted behind authenticate and authorize('admin') in routes/index.ts. */
import { Response, NextFunction } from 'express';
import { isValidObjectId } from 'mongoose';
import * as userService from '../services/user.service';
import { AppError } from '../../middleware/error-handler';
import { AuthRequest } from '../../middleware/auth';

const userId = (req: AuthRequest) => {
  const { id } = req.params;
  if (typeof id !== 'string' || !isValidObjectId(id)) {
    throw new AppError(400, 'Not a user ID');
  }
  return id;
};

export const list = async (_req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    res.json(await userService.listUsers());
  } catch (error) {
    next(error);
  }
};

export const create = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { email, password, role } = req.body ?? {};
    res.status(201).json(await userService.createUser(email, password, role));
  } catch (error) {
    next(error);
  }
};

export const resetPassword = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    await userService.resetPassword(userId(req), req.body?.password);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};

export const remove = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    await userService.deleteUser(req.user!.id, userId(req));
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};
