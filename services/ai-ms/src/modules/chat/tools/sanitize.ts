/** Caracteres de controle + invisíveis/bidi usados para esconder instruções em texto livre. */
// eslint-disable-next-line no-control-regex -- remover controles é justamente o objetivo
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export const MAX_FREE_TEXT = 80;

/**
 * Texto livre vindo de dados do usuário (descrição de transação, nome de conta/categoria…) é
 * DADO NÃO CONFIÁVEL: remove controles/invisíveis, colapsa espaços e trunca (FR-011, R10).
 */
export function sanitizeText(value: string | null | undefined, max = MAX_FREE_TEXT): string {
  const cleaned = (value ?? '').replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}
