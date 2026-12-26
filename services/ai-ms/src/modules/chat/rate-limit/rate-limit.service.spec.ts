import { RateLimitService } from './rate-limit.service';

describe('RateLimitService', () => {
  let now = 1_000_000;
  const make = (max = 3, windowSec = 60) => new RateLimitService({ max, windowSec }, () => now);

  beforeEach(() => {
    now = 1_000_000;
  });

  it('allows up to `max` turns per window and then rate-limits with retryAfterSeconds', () => {
    const rl = make(3, 60);
    for (let i = 0; i < 3; i++) {
      expect(rl.acquireTurn('u1')).toEqual({ ok: true });
      rl.releaseTurn('u1');
      now += 1000;
    }
    const blocked = rl.acquireTurn('u1');
    expect(blocked).toMatchObject({ ok: false, reason: 'RATE_LIMITED' });
    // first turn was at t0; window 60s; now = t0+3s → ~57s
    expect((blocked as { retryAfterSeconds: number }).retryAfterSeconds).toBe(57);
  });

  it('slides: after the window passes the user can send again', () => {
    const rl = make(1, 10);
    expect(rl.acquireTurn('u1').ok).toBe(true);
    rl.releaseTurn('u1');
    expect(rl.acquireTurn('u1').ok).toBe(false);
    now += 10_001;
    expect(rl.acquireTurn('u1').ok).toBe(true);
  });

  it('allows only one concurrent turn per user', () => {
    const rl = make(10);
    expect(rl.acquireTurn('u1').ok).toBe(true);
    expect(rl.acquireTurn('u1')).toMatchObject({ ok: false, reason: 'TURN_IN_PROGRESS' });
    rl.releaseTurn('u1');
    expect(rl.acquireTurn('u1').ok).toBe(true);
  });

  it('does not count a rejected concurrent attempt against the window', () => {
    const rl = make(2);
    rl.acquireTurn('u1');
    rl.acquireTurn('u1'); // TURN_IN_PROGRESS, must not consume quota
    rl.releaseTurn('u1');
    expect(rl.acquireTurn('u1').ok).toBe(true); // 2nd real turn still allowed
  });

  it('isolates users', () => {
    const rl = make(1);
    expect(rl.acquireTurn('u1').ok).toBe(true);
    expect(rl.acquireTurn('u2').ok).toBe(true);
    rl.releaseTurn('u1');
    expect(rl.acquireTurn('u1').ok).toBe(false);
    expect(rl.acquireTurn('u3').ok).toBe(true);
  });

  it('reads limits from env with sane defaults', () => {
    expect(RateLimitService.optionsFromEnv({})).toEqual({ max: 20, windowSec: 300 });
    expect(RateLimitService.optionsFromEnv({ CHAT_RATE_LIMIT_MAX: '5', CHAT_RATE_LIMIT_WINDOW_SEC: '30' })).toEqual({ max: 5, windowSec: 30 });
    expect(RateLimitService.optionsFromEnv({ CHAT_RATE_LIMIT_MAX: 'x' })).toEqual({ max: 20, windowSec: 300 });
  });
});
