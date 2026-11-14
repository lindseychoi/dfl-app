/** Catalog objects. Mounted behind authenticate in routes/index.ts. */
import { Router } from 'express';
import * as objectController from '../controllers/object.controller';

export const objectRouter = Router();

objectRouter.get('/', objectController.list);
// Before /:noradId, so "orbits" isn't read as an ID
objectRouter.get('/orbits', objectController.orbits);
objectRouter.get('/:noradId', objectController.get);
