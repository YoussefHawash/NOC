import pino from 'pino';
import { env, isProduction } from './env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  // Structured JSON in production; readable lines in development.
  transport: isProduction
    ? undefined
    : { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } },
  redact: {
    paths: ['req.headers.cookie', 'req.headers.authorization', '*.clientSecret', '*.apiKey', '*.password'],
    censor: '[redacted]',
  },
});
