import { z } from 'zod';

export const yearMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use o formato YYYY-MM');

/** Primeiro instante (UTC) do mês `YYYY-MM`. */
export function monthStartIso(ym: string): string {
  return `${ym}-01T00:00:00.000Z`;
}

/** Último instante (UTC) do mês `YYYY-MM`. */
export function monthEndIso(ym: string): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0, 23, 59, 59, 999)).toISOString();
}

/** Mês corrente (UTC) como `YYYY-MM`. */
export function currentYearMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}
