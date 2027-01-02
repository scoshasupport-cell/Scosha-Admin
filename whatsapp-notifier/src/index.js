import { assertConfig, config } from './config.js';
import { logger } from './logger.js';
import { createSession } from './session.js';
import { createQueue } from './queue.js';
import { createServer } from './http.js';

assertConfig();

const session = createSession();
const queue = createQueue({
  deliver: (text, opts) => session.deliver(text, opts),
  isConnected: () => session.isConnected(),
});

const server = createServer({ session, queue });

await session.boot();
await queue.load();
queue.start();

server.listen(config.port, config.host, () => {
  logger.info({ host: config.host, port: config.port }, 'WhatsApp notifier listening');
});

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down WhatsApp notifier');
  queue.stop();
  server.close();
  await session.shutdown();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (error) => {
  logger.error({ err: error?.message || String(error) }, 'unhandled rejection');
});
