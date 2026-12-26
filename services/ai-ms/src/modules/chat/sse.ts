import type { Response } from 'express';
import type { ChatStreamEvent } from '@finance/contracts';

/** Cabeçalhos de um stream SSE sem buffering (X-Accel-Buffering desliga o nginx). */
export function startSse(res: Response): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
}

/** Escreve um evento tipado (`event:` + `data:` JSON) e faz flush imediato. */
export function writeEvent(res: Response, event: ChatStreamEvent): void {
  if (res.writableEnded) return;
  res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

/**
 * Comentário SSE periódico (`: ping`) — mantém proxies/rewrites do Next vivos durante chamadas
 * longas ao modelo. Retorna a função que o encerra.
 */
export function startHeartbeat(res: Response, everyMs = 15_000): () => void {
  const timer = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, everyMs);
  return () => clearInterval(timer);
}

export function endSse(res: Response): void {
  if (!res.writableEnded) res.end();
}
