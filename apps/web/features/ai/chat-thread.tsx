'use client';

import { useEffect, useRef } from 'react';
import type { ChatMessage } from '@finance/contracts';
import { MessageBubble } from './message-bubble';

export interface ChatThreadProps {
  messages: ChatMessage[];
  /** Mensagem do usuário do turno em andamento (ainda não refletida no histórico). */
  pendingUserText?: string;
  streamingText: string;
  streaming: boolean;
  toolLabel: string | null;
}

export function ChatThread({
  messages,
  pendingUserText,
  streamingText,
  streaming,
  toolLabel,
}: ChatThreadProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, pendingUserText, streamingText, toolLabel]);

  return (
    <div
      ref={containerRef}
      role="log"
      aria-label="Conversa com o assistente"
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-2"
    >
      {messages.map((message) => (
        <MessageBubble
          key={message.id}
          role={message.role}
          content={message.content}
          status={message.status}
        />
      ))}
      {pendingUserText ? <MessageBubble role="user" content={pendingUserText} /> : null}
      {streamingText ? <MessageBubble role="assistant" content={streamingText} streaming /> : null}
      {streaming ? (
        <p role="status" className="text-text-muted text-sm">
          {toolLabel ? `Assistente ${toolLabel}` : 'Assistente está respondendo…'}
        </p>
      ) : null}
    </div>
  );
}
