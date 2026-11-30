import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { authRouter } from './auth.routes';
import * as mlController from '../controllers/ml.controller';
import { mlRouter } from './ml.routes';
import { objectRouter } from './object.routes';
import { summaryRouter } from './summary.routes';

export const apiRouter = Router();

// Health check
apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Resource routes
apiRouter.use('/auth', authRouter);
apiRouter.use('/ml', authenticate, mlRouter);
apiRouter.use('/objects', authenticate, objectRouter);
apiRouter.get('/report', authenticate, mlController.report);
apiRouter.get('/categorizations', authenticate, mlController.recentCategorizations);
apiRouter.use('/summary', authenticate, summaryRouter);

// Mount new resource routers here, e.g.:
// apiRouter.use('/items', authenticate, itemRouter);
