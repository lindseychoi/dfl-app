import { Router } from 'express';
import { authenticate } from '../../middleware/auth';
import { authRouter } from './auth.routes';
import { mlRouter } from './ml.routes';

export const apiRouter = Router();

// Health check
apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Resource routes
apiRouter.use('/auth', authRouter);
apiRouter.use('/ml', authenticate, mlRouter);

// Mount new resource routers here, e.g.:
// apiRouter.use('/items', authenticate, itemRouter);
