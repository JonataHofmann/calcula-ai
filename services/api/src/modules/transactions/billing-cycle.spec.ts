import {
  invoiceClosingDate,
  invoiceDueDate,
  invoiceDueDateForPurchase,
  invoiceDueDateForBillPostDate,
  isBillClosed,
  isInvoiceClosed,
} from './billing-cycle';

/** ISO calendar day (UTC) of a Date, for concise assertions. */
function day(d: Date): string {
  return d.toISOString().slice(0, 10);
}

describe('invoiceDueDateForPurchase', () => {
  describe('closing after due day (closing=25, due=5): due lands next month', () => {
    const due = (purchase: string) =>
      day(invoiceDueDateForPurchase(new Date(purchase), 25, 5));

    it('purchase on/before closing → invoice due the following month', () => {
      expect(due('2026-01-20T00:00:00.000Z')).toBe('2026-02-05');
    });

    it('purchase after closing → invoice due one more month out', () => {
      expect(due('2026-01-26T00:00:00.000Z')).toBe('2026-03-05');
    });

    it('purchase exactly on the closing day still closes this month', () => {
      expect(due('2026-01-25T00:00:00.000Z')).toBe('2026-02-05');
    });

    it('rolls the year over from December', () => {
      expect(due('2026-12-20T00:00:00.000Z')).toBe('2027-01-05');
      expect(due('2026-12-26T00:00:00.000Z')).toBe('2027-02-05');
    });
  });

  describe('closing before due day (closing=5, due=15): due lands in the closing month', () => {
    const due = (purchase: string) =>
      day(invoiceDueDateForPurchase(new Date(purchase), 5, 15));

    it('purchase on/before closing → invoice due same month', () => {
      expect(due('2026-01-03T00:00:00.000Z')).toBe('2026-01-15');
    });

    it('purchase after closing → invoice due next month', () => {
      expect(due('2026-01-10T00:00:00.000Z')).toBe('2026-02-15');
    });
  });

  describe('end-of-month clamping', () => {
    // closing=5, due=31: a purchase after closing (Jan 10) closes in Feb; due day 31 clamps to Feb 28.
    it('clamps the due day to the due month last day', () => {
      expect(day(invoiceDueDateForPurchase(new Date('2026-01-10T00:00:00.000Z'), 5, 31))).toBe(
        '2026-02-28',
      );
    });
  });
});

describe('invoiceDueDate (imported statement, unchanged)', () => {
  it('places the due day within the reference month', () => {
    expect(day(invoiceDueDate('2026-08', 5))).toBe('2026-08-05');
  });

  it('clamps to the month last day', () => {
    expect(day(invoiceDueDate('2026-02', 31))).toBe('2026-02-28');
  });
});

describe('invoiceClosingDate', () => {
  it('closing before due day: closes in the same month as the due date', () => {
    expect(day(invoiceClosingDate('2026-11', 3, 10))).toBe('2026-11-03');
  });

  it('closing after due day: closes in the previous month', () => {
    expect(day(invoiceClosingDate('2026-11', 25, 5))).toBe('2026-10-25');
    expect(day(invoiceClosingDate('2026-01', 25, 5))).toBe('2025-12-25');
  });

  it('clamps to the last day of short months', () => {
    expect(day(invoiceClosingDate('2026-03', 31, 5))).toBe('2026-02-28');
  });

  it('is consistent with invoiceDueDateForPurchase (a purchase on the closing day lands in this invoice)', () => {
    const closing = invoiceClosingDate('2026-11', 25, 5);
    const due = invoiceDueDateForPurchase(closing, 25, 5);
    expect(day(due)).toBe('2026-11-05');
  });
});

describe('isInvoiceClosed', () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  it('closed once the closing date (the one before the due date) has passed', () => {
    // closing 25 / due 5: the invoice due 05/Dec closes 25/Nov
    expect(isInvoiceClosed(d('2026-12-05'), 25, 5, d('2026-11-26'))).toBe(true);
    expect(isInvoiceClosed(d('2026-12-05'), 25, 5, d('2026-12-20'))).toBe(true);
  });

  it('still open on the closing day itself and before it', () => {
    expect(isInvoiceClosed(d('2026-12-05'), 25, 5, d('2026-11-25'))).toBe(false);
    expect(isInvoiceClosed(d('2026-12-05'), 25, 5, d('2026-11-10'))).toBe(false);
  });

  it('handles due day after closing day (same month)', () => {
    // closing 5 / due 15: the invoice due 15/Dec closes 05/Dec
    expect(isInvoiceClosed(d('2026-12-15'), 5, 15, d('2026-12-06'))).toBe(true);
    expect(isInvoiceClosed(d('2026-12-15'), 5, 15, d('2026-12-05'))).toBe(false);
  });
});

describe('invoiceDueDateForBillPostDate', () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  it('takes the first due day on or after the statement date', () => {
    expect(day(invoiceDueDateForBillPostDate(d('2026-12-04'), 11))).toBe('2026-12-11');
    expect(day(invoiceDueDateForBillPostDate(d('2026-11-30'), 7))).toBe('2026-12-07');
    expect(day(invoiceDueDateForBillPostDate(d('2026-12-11'), 11))).toBe('2026-12-11');
    expect(day(invoiceDueDateForBillPostDate(d('2026-12-12'), 11))).toBe('2027-01-11');
  });
  it('clamps to short months and rolls over the year', () => {
    expect(day(invoiceDueDateForBillPostDate(d('2027-02-02'), 31))).toBe('2027-02-28');
    expect(day(invoiceDueDateForBillPostDate(d('2026-12-20'), 5))).toBe('2027-01-05');
  });
});

describe('isBillClosed', () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  it('is closed when the statement date is today or earlier', () => {
    expect(isBillClosed(d('2026-12-04'), d('2026-12-04'))).toBe(true);
    expect(isBillClosed(d('2026-12-04'), d('2026-12-29'))).toBe(true);
    expect(isBillClosed(d('2027-01-04'), d('2026-12-29'))).toBe(false);
  });
});
