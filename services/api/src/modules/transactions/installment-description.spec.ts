import { stripInstallmentSuffix, withInstallmentNumber } from './installment-description';

describe('stripInstallmentSuffix', () => {
  it.each([
    ['MECANICA WEBER 4/10', 'MECANICA WEBER'],
    ['JIM.COM* JULIA CRVIAMAO BR 7/12', 'JIM.COM* JULIA CRVIAMAO BR'],
    ['JIM.COM 63036733 TAMIRES 12/12', 'JIM.COM 63036733 TAMIRES'],
    ['LOJA 3 / 5', 'LOJA'],
  ])('strips the marker of "%s"', (input, expected) => {
    expect(stripInstallmentSuffix(input)).toBe(expected);
  });

  it('leaves descriptions without a trailing marker alone', () => {
    expect(stripInstallmentSuffix('RGE SUL SAO LEOPOLDO BRA')).toBe('RGE SUL SAO LEOPOLDO BRA');
    expect(stripInstallmentSuffix('LOJA 12/2026 PROMO')).toBe('LOJA 12/2026 PROMO');
    expect(stripInstallmentSuffix('4/10')).toBe('4/10');
  });
});

describe('withInstallmentNumber', () => {
  it('renumbers the trailing marker for a projected parcel', () => {
    expect(withInstallmentNumber('MECANICA WEBER 4/10', 4, 7, 10)).toBe('MECANICA WEBER 7/10');
  });

  it('keeps descriptions whose marker is not this parcel (or has no marker)', () => {
    expect(withInstallmentNumber('MECANICA WEBER 4/10', 5, 7, 10)).toBe('MECANICA WEBER 4/10');
    expect(withInstallmentNumber('MECANICA WEBER 4/12', 4, 7, 10)).toBe('MECANICA WEBER 4/12');
    expect(withInstallmentNumber('RGE SUL', 4, 7, 10)).toBe('RGE SUL');
  });
});
