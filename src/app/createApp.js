import express from 'express';
import session from 'express-session';
import { registerRoutes } from './registerRoutes.js';
import { errorHandler } from '../middlewares/errorHandler.js';
import { notFound } from '../middlewares/notFound.js';
import { pageLocals } from '../middlewares/pageLocals.js';
import { cspNonce, requireSameOrigin, securityHeaders } from '../middlewares/security.js';
import { configureRateLimits } from '../middlewares/rateLimits.js';
import { viewsDir } from '../utils/paths.js';
import { env } from '../config/env.js';

/**
 * @param {{ sessionStore?: import('express-session').Store, redisClient?: object | null }} [options]
 *   sessionStore — external session store (Redis in production, see
 *   storage.js). Omitted only in development/tests, where express-session
 *   falls back to its in-memory store.
 *   redisClient — shares rate-limit counters between instances.
 */
export const createApp = ({ sessionStore, redisClient } = {}) => {
  const app = express();
  app.disable('x-powered-by');

  app.set('view engine', 'ejs');
  app.set('views', viewsDir);

  // 1 MiB covers the largest /api/translate/uploads/complete body (one eTag
  // per part, up to the 10,000-part S3 limit) while staying modest elsewhere.
  app.use(express.json({ limit: '1mb' }));

  if (env.nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }

  app.use(cspNonce);
  app.use(securityHeaders());
  app.use(requireSameOrigin);
  configureRateLimits({ redisClient });

  let sessionSecret = env.sessionSecret;
  if (!sessionSecret) {
    if (env.nodeEnv === 'production') {
      console.error(
        '[session] SESSION_SECRET is required in production; refusing to start.',
      );
      process.exit(1);
    }
    console.warn(
      '[session] SESSION_SECRET is not set; Autodesk login sessions will not work securely.',
    );
    sessionSecret = 'dev-insecure-session-secret';
  }

  app.use(
    session({
      name: 'bimworx.sid',
      store: sessionStore,
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.nodeEnv === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      },
    }),
  );

  app.use(pageLocals);
  registerRoutes(app);
  app.use(notFound);
  app.use(errorHandler);

  return app;
};
