import { allocateProportionally, fromCents, percentChange, percentOf, splitEvenly, sumCents, toCents } from './money';

describe('money (cents bigint, never float)', () => {
  it('parses and formats round-trip', () => {
    for (const v of ['0.00', '1500.00', '0.01', '-12.34', '999999999999.99']) {
      expect(fromCents(toCents(v))).toBe(v);
    }
    expect(toCents('5')).toBe(500n);
    expect(toCents('5.5')).toBe(550n);
  });
  it('rejects invalid values', () => {
    for (const v of ['abc', '1,50', '1.234', '', '1e3']) expect(() => toCents(v)).toThrow();
  });
  it('sums exactly (0.1 + 0.2 style traps)', () => {
    expect(fromCents(sumCents(['0.10', '0.20']))).toBe('0.30');
    expect(fromCents(sumCents(['1000000.01', '0.02']))).toBe('1000000.03');
  });
  it('percentOf rounds to one decimal and handles zero totals', () => {
    expect(percentOf(toCents('1820.10'), toCents('6310.45'))).toBe('28.8');
    expect(percentOf(50n, 100n)).toBe('50.0');
    expect(percentOf(1n, 0n)).toBeNull();
  });
  it('percentChange', () => {
    expect(percentChange(toCents('100.00'), toCents('115.00'))).toBe('15.0');
    expect(percentChange(toCents('200.00'), toCents('150.00'))).toBe('-25.0');
    expect(percentChange(0n, 100n)).toBeNull();
  });
  it('splitEvenly always sums exactly to the total', () => {
    for (const [total, n] of [[10000n, 3], [1n, 5], [-100n, 3], [999n, 7]] as const) {
      const parts = splitEvenly(total, n);
      expect(parts).toHaveLength(n);
      expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
    }
    expect(splitEvenly(10000n, 3)).toEqual([3334n, 3333n, 3333n]);
    expect(() => splitEvenly(1n, 0)).toThrow();
  });
  it('allocateProportionally sums exactly and respects weights', () => {
    const out = allocateProportionally(1000n, [500n, 300n, 200n]);
    expect(out).toEqual([500n, 300n, 200n]);
    const odd = allocateProportionally(100n, [1n, 1n, 1n]);
    expect(odd.reduce((a, b) => a + b, 0n)).toBe(100n);
    expect(allocateProportionally(100n, [0n, 0n])).toEqual([0n, 0n]);
  });
});

import { ceilDiv, scaleByPermille } from './money';

describe('scaleByPermille / ceilDiv', () => {
  it('scales cents by a per-mille factor with round-half-up', () => {
    expect(scaleByPermille(10000n, 150)).toBe(1500n); // 15%
    expect(scaleByPermille(333n, 500)).toBe(167n); // 50% of 3.33 = 1.665 → 1.67
    expect(scaleByPermille(0n, 150)).toBe(0n);
    expect(() => scaleByPermille(100n, 1.5)).toThrow();
  });
  it('ceilDiv rounds up', () => {
    expect(ceilDiv(10000n, 3n)).toBe(3334n);
    expect(ceilDiv(9n, 3n)).toBe(3n);
    expect(() => ceilDiv(1n, 0n)).toThrow();
  });
});
