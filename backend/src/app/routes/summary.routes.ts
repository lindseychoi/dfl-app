/** Overview tile counts. Mounted behind authenticate in routes/index.ts. */
import { Router } from 'express';
import * as objectController from '../controllers/object.controller';

export const summaryRouter = Router();

summaryRouter.get('/', objectController.summary);
