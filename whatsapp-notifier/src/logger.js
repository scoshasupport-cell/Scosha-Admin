import pino from 'pino';
import { config } from './config.js';

export const logger = pino({
  name: 'scosha-whatsapp',
  level: config.logLevel,
  redact: {
    paths: ['secret', 'pairingCode', 'qr', 'authorization', 'headers.authorization'],
    remove: true,
  },
});
