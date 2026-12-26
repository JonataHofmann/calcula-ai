/**
 * Aritmética monetária em centavos inteiros (`bigint`) — NUNCA float (constituição I).
 * Valores trafegam como string decimal com 2 casas ("1500.00").
 */
const MONEY_RE = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

export function toCents(value: string): bigint {
  const m = MONEY_RE.exec(value.trim());
  if (!m) throw new Error(`Valor monetário inválido: ${value}`);
  const [, sign, int, frac = ''] = m;
  const cents = BigInt(int!) * 100n + BigInt(frac.padEnd(2, '0'));
  return sign ? -cents : cents;
}

export function fromCents(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const s = `${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

export function sumCents(values: string[]): bigint {
  return values.reduce((acc, v) => acc + toCents(v), 0n);
}

/** Divisão inteira arredondada para o mais próximo (meio para longe de zero). */
function divRound(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new Error('Divisão por zero');
  const neg = num < 0n !== den < 0n;
  const n = num < 0n ? -num : num;
  const d = den < 0n ? -den : den;
  const q = (2n * n + d) / (2n * d);
  return neg ? -q : q;
}

/** Percentual `part/total` com 1 casa ("28.8"); total zero → null. */
export function percentOf(part: bigint, total: bigint): string | null {
  if (total === 0n) return null;
  const tenths = divRound(part * 1000n, total);
  const neg = tenths < 0n;
  const abs = neg ? -tenths : tenths;
  const s = `${abs / 10n}.${abs % 10n}`;
  return neg ? `-${s}` : s;
}

/** Variação percentual de `from` para `to` (1 casa); base zero → null. */
export function percentChange(from: bigint, to: bigint): string | null {
  if (from === 0n) return null;
  return percentOf(to - from, from < 0n ? -from : from);
}

/** Divide `total` em `n` parcelas que somam EXATAMENTE `total` (resíduo nas primeiras). */
export function splitEvenly(total: bigint, n: number): bigint[] {
  if (!Number.isInteger(n) || n <= 0) throw new Error('n deve ser inteiro positivo');
  const count = BigInt(n);
  const base = total / count;
  let rest = total - base * count;
  const step = rest < 0n ? -1n : 1n;
  return Array.from({ length: n }, () => {
    if (rest !== 0n) {
      rest -= step;
      return base + step;
    }
    return base;
  });
}

/** Distribui `total` proporcionalmente a `weights` com soma exata (maior resto). */
export function allocateProportionally(total: bigint, weights: bigint[]): bigint[] {
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (sum === 0n) return weights.map(() => 0n);
  const raw = weights.map((w) => (total * w) / sum);
  let remainder = total - raw.reduce((a, b) => a + b, 0n);
  const order = weights
    .map((w, i) => ({ i, frac: (total * w) % sum }))
    .sort((a, b) => (b.frac > a.frac ? 1 : b.frac < a.frac ? -1 : a.i - b.i));
  for (const { i } of order) {
    if (remainder === 0n) break;
    raw[i]! += 1n;
    remainder -= 1n;
  }
  return raw;
}

/** `cents * tenths/1000` (tenths = percentual × 10, ex.: 15,5% → 155), arredondado ao centavo mais próximo. */
export function scaleByPermille(cents: bigint, permille: number): bigint {
  if (!Number.isInteger(permille)) throw new Error('permille deve ser inteiro');
  const num = cents * BigInt(permille);
  const neg = num < 0n;
  const abs = neg ? -num : num;
  const q = (2n * abs + 1000n) / 2000n;
  return neg ? -q : q;
}

/** Divisão inteira com arredondamento para CIMA (valores não negativos). */
export function ceilDiv(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error('den deve ser positivo');
  return (num + den - 1n) / den;
}
