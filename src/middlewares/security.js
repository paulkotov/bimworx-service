import { randomBytes } from 'node:crypto';
import helmet from 'helmet';
import { env } from '../config/env.js';

const AUTODESK_CDN = 'https://developer.api.autodesk.com';

/**
 * Per-response nonce for the few inline <script> blocks the views render
 * (page config). Views read it as `cspNonce`.
 */
export const cspNonce = (_req, res, next) => {
  res.locals.cspNonce = randomBytes(16).toString('base64');
  next();
};

/**
 * Security headers (helmet) with a Content Security Policy that fits the
 * Autodesk Viewer: its script, styles and fonts come from the APS CDN, model
 * data streams from *.autodesk.com (HTTPS + WebSocket), it starts workers
 * from blob: URLs and decodes geometry with WebAssembly. The translate page
 * uploads ZIP parts straight to Autodesk's S3 signed URLs.
 *
 * CSP_REPORT_ONLY=true sends the policy as report-only, to check it against a
 * new Viewer version without breaking pages.
 */
export const securityHeaders = () =>
  helmet({
    // HSTS only where the app is served over HTTPS.
    strictTransportSecurity: env.nodeEnv === 'production' ? undefined : false,
    contentSecurityPolicy: {
      reportOnly: env.cspReportOnly,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          (_req, res) => `'nonce-${res.locals.cspNonce}'`,
          AUTODESK_CDN,
          "'wasm-unsafe-eval'",
          // The Viewer's property worker loads model.getPropertyDb()
          // .executeUserFunction() code (the workset switcher in
          // public/worksets.js) via importScripts(blob:). A blob: URL can only
          // be created by script already running on this origin, so this adds
          // no new way in.
          'blob:',
        ],
        // The Viewer sets inline styles on its own DOM.
        styleSrc: ["'self'", "'unsafe-inline'", AUTODESK_CDN],
        fontSrc: ["'self'", 'data:', 'https://*.autodesk.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.autodesk.com'],
        connectSrc: [
          "'self'",
          'https://*.autodesk.com',
          'wss://*.autodesk.com',
          'https://*.amazonaws.com',
        ],
        workerSrc: ["'self'", 'blob:', AUTODESK_CDN],
        childSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: env.nodeEnv === 'production' ? [] : null,
      },
    },
  });

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const forbidden = (res) =>
  res.status(403).json({ error: 'Cross-site request rejected.' });

/**
 * CSRF guard for every state-changing request (POST/PUT/PATCH/DELETE).
 * Browsers mark cross-site requests with Sec-Fetch-Site and always send
 * Origin on non-GET requests, so a request is accepted only when the browser
 * says it is same-origin. Requests without either header come from
 * non-browser clients, which cannot ride the user's session cookie.
 */
export const requireSameOrigin = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite) {
    if (fetchSite === 'same-origin') {
      next();
      return;
    }
    forbidden(res);
    return;
  }

  const origin = req.get('origin');
  if (!origin) {
    next();
    return;
  }
  if (origin === `${req.protocol}://${req.host}`) {
    next();
    return;
  }
  forbidden(res);
};
