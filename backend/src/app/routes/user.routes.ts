/** Account management for admins. Mounted at /admin/users behind authenticate and authorize('admin') in routes/index.ts. */
import { Router } from 'express';
import * as userController from '../controllers/user.controller';

export const userRouter = Router();

userRouter.get('/', userController.list);
userRouter.post('/', userController.create);
userRouter.put('/:id/password', userController.resetPassword);
userRouter.delete('/:id', userController.remove);
