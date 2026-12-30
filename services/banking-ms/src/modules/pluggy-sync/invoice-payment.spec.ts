import { isInvoicePayment } from './invoice-payment';

describe('isInvoicePayment', () => {
  it.each([
    'PAGAMENTO DE FATURA',
    'Pagamento recebido',
    'PAGAMENTO EFETUADO',
    'Pgto fatura cartão',
    'PAGTO. DE FATURA',
    'Pagamento on line',
    'Pagamento Fatura',
    'PAGTO DEBITO AUTOMATICO',
    'P AGTO DEBITO AUTOMATICO',
    'Pagamento débito automático',
    'PAYMENT RECEIVED - THANK YOU',
  ])('detects the invoice payment "%s"', (description) => {
    expect(isInvoicePayment({ description })).toBe(true);
  });

  it('trusts Pluggy\'s "Credit card payment" category', () => {
    expect(isInvoicePayment({ description: 'XPTO 1234', category: 'Credit card payment' })).toBe(true);
  });

  it.each(['ESTORNO COMPRA LOJA X', 'Estorno de compra', 'REEMBOLSO UBER', 'Devolução de compra', 'Cancelamento compra'])(
    'never treats the refund "%s" as a payment',
    (description) => {
      expect(isInvoicePayment({ description })).toBe(false);
    },
  );

  it('a refund wins even if Pluggy categorized it as a payment', () => {
    expect(isInvoicePayment({ description: 'ESTORNO PAGAMENTO LOJA', category: 'Credit card payment' })).toBe(false);
  });

  it.each(['SUPERMERCADO PAGAMENTO FACIL', 'IFOOD', 'Mercado Pago'])('leaves "%s" alone', (description) => {
    expect(isInvoicePayment({ description })).toBe(false);
  });
});
