import type { AIChatMessage } from '../../../common/ai-provider';

/** Limites do contexto enviado ao modelo (research R8). */
export const MAX_HISTORY_MESSAGES = 20;
/** ~12k tokens estimados (≈4 chars/token). */
export const MAX_HISTORY_CHARS = 48_000;

type TextMessage = Extract<AIChatMessage, { role: 'user' | 'assistant' }>;

/**
 * Mantém as últimas N mensagens e descarta as mais antigas até caber no orçamento de
 * caracteres; a última mensagem (a do usuário no turno) é sempre preservada.
 */
export function trimHistory(
  messages: TextMessage[],
  maxMessages = MAX_HISTORY_MESSAGES,
  maxChars = MAX_HISTORY_CHARS,
): TextMessage[] {
  const recent = messages.slice(-maxMessages);
  const size = (m: TextMessage): number => (m.content ?? '').length;
  let total = recent.reduce((acc, m) => acc + size(m), 0);
  let start = 0;
  while (start < recent.length - 1 && total > maxChars) {
    total -= size(recent[start]!);
    start += 1;
  }
  return recent.slice(start);
}
