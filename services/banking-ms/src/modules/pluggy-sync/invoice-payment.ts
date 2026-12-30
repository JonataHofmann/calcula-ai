/**
 * Credit-card "income" lines come in two kinds: refunds (estornos), which are real money back and
 * stay, and payments of the invoice itself, which are only the settlement of purchases already
 * counted as expenses and must not become income. Pluggy gives a category and the bank's raw
 * description; there is no explicit flag, so this is a conservative heuristic: anything that reads
 * like a refund is never treated as a payment.
 */
const REFUND = /\b(estorn\w*|reembols\w*|devoluc\w*|cancelament\w*|chargeback|refund|reversal)\b/;
const PAYMENT =
  /\b(pagamento|pagto|pgto|agto|pag)\.?\s+(de\s+|da\s+)?(fatura|recebido|efetuado|on\s*-?\s*line|cartao|debito em conta|debito automatico)\b|\bfatura\s+paga\b|\bpayment\s+(received|thank)|\bcredit card payment\b/;

function normalize(value: string | null | undefined): string {
  return (value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** `true` for a credit-card line that pays the invoice (never for a refund). Caller restricts it to income lines of credit-card accounts. */
export function isInvoicePayment(t: { description: string; category?: string | null }): boolean {
  const description = normalize(t.description);
  if (REFUND.test(description)) return false;
  if (normalize(t.category) === 'credit card payment') return true;
  return PAYMENT.test(description);
}
