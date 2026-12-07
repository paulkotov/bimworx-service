import { Router } from 'express';
import { requireApsAuth } from '../middlewares/requireApsAuth.js';
import { limit } from '../middlewares/rateLimits.js';
import {
  createUpload,
  completeUpload,
  getStatus,
  getTranslationReport,
} from '../controllers/translate.controller.js';

export const translateRouter = Router();

// JSON body parsing (1 MiB limit) is configured globally in createApp.js.
translateRouter.use(requireApsAuth);
translateRouter.post('/uploads', limit('uploads'), createUpload);
translateRouter.post('/uploads/complete', limit('uploads'), completeUpload);
translateRouter.get('/reports', limit('details'), getTranslationReport);
translateRouter.get('/status', limit('status'), getStatus);
