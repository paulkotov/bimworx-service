import {
  buildAuthorizeUrl,
  createOAuthState,
  exchangeCode,
} from '../services/apsOAuth.js';
import { establishApsSession } from '../services/apsSession.js';
import { env } from '../config/env.js';
import { createHttpError } from '../utils/httpError.js';

const saveSession = (req) =>
  new Promise((resolve, reject) => {
    req.session.save((err) => (err ? reject(err) : resolve()));
  });

// A new session id after sign-in: an id planted before login (session
// fixation) never becomes an authenticated session.
const regenerateSession = (req) =>
  new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });

export const startApsLogin = async (req, res, next) => {
  try {
    const state = createOAuthState();
    req.session.oauthState = state;
    // Persist oauthState before the external Autodesk redirect.
    await saveSession(req);
    const url = buildAuthorizeUrl(state);
    res.redirect(url);
  } catch (err) {
    next(err);
  }
};

export const handleApsCallback = async (req, res, next) => {
  try {
    const { code, state, error, error_description: errorDescription } = req.query;

    if (error) {
      throw createHttpError(
        400,
        'Autodesk sign-in was denied or failed.',
        String(errorDescription || error),
      );
    }

    if (!code || typeof code !== 'string') {
      throw createHttpError(
        400,
        'Invalid Autodesk callback.',
        'Missing authorization code',
      );
    }

    if (!state || state !== req.session.oauthState) {
      throw createHttpError(
        400,
        'Invalid Autodesk callback state.',
        'OAuth state mismatch',
      );
    }

    delete req.session.oauthState;

    const token = await exchangeCode(code);
    await regenerateSession(req);
    await establishApsSession(req, token);
    await saveSession(req);

    res.redirect(env.aps.authSuccessRedirect);
  } catch (err) {
    next(err);
  }
};

export const logoutAps = (req, res, next) => {
  req.session.destroy((err) => {
    if (err) {
      next(err);
      return;
    }
    res.clearCookie('bimworx.sid');
    // Form posts from the header get a redirect; API clients get 204.
    if (req.accepts('html')) {
      res.redirect(303, '/login');
      return;
    }
    res.status(204).end();
  });
};

export const getAuthMe = (req, res) => {
  const authenticated = Boolean(req.session?.aps?.accessToken);
  res.json({
    authenticated,
    user: authenticated ? { provider: 'autodesk' } : null,
  });
};
