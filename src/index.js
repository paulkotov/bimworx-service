import http from 'node:http';
import { createApp } from './app/createApp.js';
import { connectStorage } from './app/storage.js';
import { env } from './config/env.js';

// Docker sends SIGTERM and kills the container after stop_grace_period
// (15 s in docker-compose.yml); finish in-flight requests well within that.
const SHUTDOWN_TIMEOUT_MS = 10_000;

const storage = await connectStorage();
const app = createApp({
  sessionStore: storage.sessionStore,
  redisClient: storage.redisClient,
});
const server = http.createServer(app);

server.listen(env.port, () => {
  console.log(`Server listening on http://localhost:${env.port}`);
});

let shuttingDown = false;

/**
 * Graceful shutdown: stop accepting connections, let in-flight requests
 * (e.g. an upload part or a model report) finish, then close Redis. Requests
 * still open after SHUTDOWN_TIMEOUT_MS are cut off.
 */
const shutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} received; closing the HTTP server.`);

  const forceExit = setTimeout(() => {
    console.error('[shutdown] in-flight requests did not finish in time; exiting.');
    server.closeAllConnections();
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  // Keep-alive sockets with no request in flight would hold close() open
  // until their keep-alive timeout; drop each one as soon as it goes idle.
  server.closeIdleConnections();
  const dropIdle = setInterval(() => server.closeIdleConnections(), 250);
  dropIdle.unref();
  await new Promise((resolve) => server.close(resolve));
  clearInterval(dropIdle);

  try {
    await storage.close();
  } catch (err) {
    console.error('[shutdown] failed to close storage:', err?.message ?? err);
  }

  console.log('[shutdown] done.');
  clearTimeout(forceExit);
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
