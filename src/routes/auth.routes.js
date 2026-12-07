import { Router } from 'express';
import { requireApsAuth } from '../middlewares/requireApsAuth.js';
import { limit } from '../middlewares/rateLimits.js';
import { getToken, getApsUserToken } from '../controllers/auth.controller.js';
import {
  startApsLogin,
  handleApsCallback,
  logoutAps,
  getAuthMe,
} from '../controllers/apsAuth.controller.js';

export const authRouter = Router();

// Viewer token for derivatives in the app bucket: only for signed-in users;
// ownership of the URN itself is checked by the translate endpoints.
authRouter.get('/token', requireApsAuth, limit('viewerToken'), getToken);
authRouter.get('/aps/token', requireApsAuth, limit('viewerToken'), getApsUserToken);
authRouter.get('/aps/login', limit('login'), startApsLogin);
authRouter.get('/aps/callback', limit('login'), handleApsCallback);
// POST only: a GET logout could be triggered by any cross-site link or image.
// requireSameOrigin (createApp) rejects cross-site POSTs.
authRouter.post('/aps/logout', logoutAps);
authRouter.get('/me', getAuthMe);
