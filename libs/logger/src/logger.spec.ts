import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createLogger, REDACTED_PATHS } from './logger.js';

describe('createLogger', () => {
  it('creates named logger', () => {
    const logger = createLogger({ name: 'test' });
    expect(logger).toBeDefined();
    expect(typeof logger.info).toBe('function');
  });

  it('respects level option', () => {
    const logger = createLogger({ name: 'test', level: 'error' });
    expect(logger.level).toBe('error');
  });

  it('redacts Pluggy client secrets', () => {
    let out = '';
    const sink = new Writable({
      write(chunk, _enc, cb) {
        out += chunk.toString();
        cb();
      },
    });
    const logger = pino(
      { redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' } },
      sink,
    );
    logger.info({ clientSecret: 'top-secret', cfg: { client_secret: 'nested-secret' } }, 'x');
    expect(out).not.toContain('top-secret');
    expect(out).not.toContain('nested-secret');
  });
});
