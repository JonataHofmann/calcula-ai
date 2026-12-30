import { addMonthClamped } from './recurrence';

/** Parses a "YYYY-MM" reference month into a UTC Date at day 1 of that month. */
function monthStart(referenceMonth: string): Date {
  const [year, month] = referenceMonth.split('-').map(Number);
  return new Date(Date.UTC(year as number, (month as number) - 1, 1));
}

/** A UTC date at `day` of (year, month), clamping to the month's last day for short months. */
function clampDay(year: number, month: number, day: number): Date {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const clamped = Math.min(Math.max(day, 1), lastDay);
  return new Date(Date.UTC(year, month, clamped));
}

/**
 * Invoice due date for an imported statement: the card's `dueDay` within the
 * reference month, clamped to the month's last day for short months (FR-016 / R8).
 */
export function invoiceDueDate(referenceMonth: string, dueDay: number): Date {
  const start = monthStart(referenceMonth);
  return clampDay(start.getUTCFullYear(), start.getUTCMonth(), dueDay);
}

/**
 * Invoice due date for a manual card purchase, from the card's billing cycle (UTC):
 * a purchase on/before `closingDay` lands in the invoice that closes this month, else the
 * next; the due date is the next `dueDay` after that closing — same month if `dueDay > closingDay`,
 * otherwise the following month. Day clamped to the due month's last day.
 *
 * Ex.: closing=25/due=5 → buy 20/Jan ⇒ due 05/Feb; buy 26/Jan ⇒ due 05/Mar.
 *      closing=5/due=15 → buy 03/Jan ⇒ due 15/Jan; buy 10/Jan ⇒ due 15/Feb.
 */
export function invoiceDueDateForPurchase(
  purchase: Date,
  closingDay: number,
  dueDay: number,
): Date {
  const year = purchase.getUTCFullYear();
  const month = purchase.getUTCMonth();
  const day = purchase.getUTCDate();
  const closingMonth = day <= closingDay ? month : month + 1;
  const dueMonth = dueDay > closingDay ? closingMonth : closingMonth + 1;
  return clampDay(year, dueMonth, dueDay);
}

/**
 * Closing date of the invoice whose due date falls in `referenceMonth` ("YYYY-MM"). Inverse of
 * {@link invoiceDueDateForPurchase}: the due date is the next `dueDay` after the closing, so the
 * closing is in the same month when `dueDay > closingDay`, otherwise in the previous month.
 * Day clamped to the closing month's last day.
 */
export function invoiceClosingDate(
  referenceMonth: string,
  closingDay: number,
  dueDay: number,
): Date {
  const start = monthStart(referenceMonth);
  const closingMonth = dueDay > closingDay ? start.getUTCMonth() : start.getUTCMonth() - 1;
  return clampDay(start.getUTCFullYear(), closingMonth, closingDay);
}

/**
 * Half-open `[start, endExclusive)` window covering the reference month. Used to scope
 * replace/merge to transactions of the card whose `dueDate` falls in that month (FR-019 / R7).
 */
export function referenceMonthWindow(referenceMonth: string): {
  start: Date;
  endExclusive: Date;
} {
  const start = monthStart(referenceMonth);
  return { start, endExclusive: addMonthClamped(start, 1) };
}

/**
 * Whether the invoice due on `dueDate` is already closed at `now` (UTC day): its closing date — the
 * one before that due date, see {@link invoiceClosingDate} — is strictly before today. Synced imports
 * use it to create such rows already paid.
 */
export function isInvoiceClosed(
  dueDate: Date,
  closingDay: number,
  dueDay: number,
  now: Date = new Date(),
): boolean {
  const reference = `${dueDate.getUTCFullYear()}-${String(dueDate.getUTCMonth() + 1).padStart(2, '0')}`;
  const closing = invoiceClosingDate(reference, closingDay, dueDay);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return closing.getTime() < today;
}

/**
 * Invoice due date from the bill's statement (closing) date, as reported by the provider: the first
 * `dueDay` on or after it (clamped to the month's last day). Independent of the card's configured
 * closing day, which users often get wrong. Ex.: statement 04/Dec, due day 11 -> 11/Dec;
 * statement 30/Nov, due day 7 -> 07/Dec.
 */
export function invoiceDueDateForBillPostDate(billPostDate: Date, dueDay: number): Date {
  const year = billPostDate.getUTCFullYear();
  const month = billPostDate.getUTCMonth();
  const sameMonth = clampDay(year, month, dueDay);
  return sameMonth.getTime() >= billPostDate.getTime() ? sameMonth : clampDay(year, month + 1, dueDay);
}

/** A bill that already has a statement date on or before today is issued, i.e. closed. */
export function isBillClosed(billPostDate: Date, now: Date = new Date()): boolean {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return billPostDate.getTime() <= today;
}
