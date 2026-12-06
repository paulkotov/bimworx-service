const optional = (name, fallback = null) => process.env[name] ?? fallback;

const port = Number(optional('PORT', 2504));

export const env = {
  port,
  nodeEnv: optional('NODE_ENV', 'development'),

  // Signs the session cookie (required for Autodesk 3-legged OAuth).
  sessionSecret: optional('SESSION_SECRET'),

  // Redis connection string (sessions, upload state, translation ownership).
  // Required in production; without it development falls back to in-memory
  // stores that are lost on restart.
  redisUrl: optional('REDIS_URL'),

  // true sends the Content Security Policy as report-only (for checking a new
  // Autodesk Viewer version without breaking pages).
  cspReportOnly: optional('CSP_REPORT_ONLY') === 'true',

  aps: {
    clientId: optional('APS_CLIENT_ID'),
    clientSecret: optional('APS_CLIENT_SECRET'),
    // OSS bucket that stores uploaded composite ZIPs for translation.
    bucketKey: optional('APS_BUCKET_KEY'),
    // OSS/Model Derivative region. Passed per-call to bucket creation and
    // translation (apsTranslation.js) so storage and translation stay in sync.
    region: optional('APS_REGION', 'US'),
    callbackUrl: optional(
      'APS_CALLBACK_URL',
      `http://localhost:${port}/api/auth/aps/callback`,
    ),
    authSuccessRedirect: optional('APS_AUTH_SUCCESS_REDIRECT', '/hubs'),
  },
};
