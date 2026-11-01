/** Routes that pass through to the Python ML service. Mounted behind authenticate in routes/index.ts. */
import { Router } from 'express';
import * as mlController from '../controllers/ml.controller';

export const mlRouter = Router();

mlRouter.get('/health', mlController.health);
mlRouter.post('/predict', mlController.predict);
