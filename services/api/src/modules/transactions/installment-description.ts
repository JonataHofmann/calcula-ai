/**
 * Some issuers (e.g. Neon via Pluggy) write the parcel in the description itself — "MECANICA WEBER 4/10",
 * then "5/10" the next month — so the text differs between parcels of the same purchase. Matching and
 * grouping must ignore that trailing marker; projected parcels must carry their own number.
 */
const TRAILING_MARKER = /\s*\b(\d{1,3})\s*\/\s*(\d{1,3})\s*$/;

/** The description without a trailing "N/T" parcel marker (unchanged when there is none). */
export function stripInstallmentSuffix(description: string): string {
  return description.replace(TRAILING_MARKER, '').trim() || description;
}

/** Rewrites a trailing "from/count" marker to "to/count"; unchanged when the marker is absent or differs. */
export function withInstallmentNumber(description: string, from: number, to: number, count: number): string {
  const match = TRAILING_MARKER.exec(description);
  if (!match || Number(match[1]) !== from || Number(match[2]) !== count) return description;
  return description.replace(TRAILING_MARKER, ` ${to}/${count}`);
}
