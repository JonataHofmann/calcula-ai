'use client';

import { useEffect, useRef } from 'react';
import type { AssistantAction, ChatMessage } from '@finance/contracts';
import { AssistantAvatar } from './assistant-avatar';
import { MessageBubble } from './message-bubble';

export interface ChatThreadProps {
  messages: ChatMessage[];
  /** Mensagem do usuário do turno em andamento (ainda não refletida no histórico). */
  pendingUserText?: string;
  streamingText: string;
  /** Ações propostas no turno em andamento. */
  streamingActions?: AssistantAction[];
  streaming: boolean;
  toolLabel: string | null;
}

export function ChatThread({
  messages,
  pendingUserText,
  streamingText,
  streamingActions = [],
  streaming,
  toolLabel,
}: ChatThreadProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, pendingUserText, streamingText, streamingActions.length, toolLabel]);

  return (
    <div
      ref={containerRef}
      role="log"
      aria-label="Conversa com o assistente"
      className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto scroll-smooth px-4 py-4 md:px-5"
    >
      {messages.map((message) => (
        <MessageBubble
          key={message.id}
          role={message.role}
          content={message.content}
          status={message.status}
          actions={message.actions}
        />
      ))}
      {pendingUserText ? <MessageBubble role="user" content={pendingUserText} /> : null}
      {streamingText || streamingActions.length > 0 ? (
        <MessageBubble role="assistant" content={streamingText} streaming actions={streamingActions} />
      ) : null}
      {streaming ? (
        <div className="flex items-center gap-3">
          {streamingText || streamingActions.length > 0 ? <span className="w-8 shrink-0" aria-hidden="true" /> : <AssistantAvatar />}
          <p role="status" className="text-text-muted flex items-center gap-2 text-sm">
            <span aria-hidden="true" className="flex items-end gap-0.5">
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  className="bg-text-subtle h-1.5 w-1.5 animate-bounce rounded-full motion-reduce:animate-none"
                  style={{ animationDelay: `${delay}ms` }}
                />
              ))}
            </span>
            {toolLabel ? `Assistente ${toolLabel}` : 'Assistente está respondendo…'}
          </p>
        </div>
      ) : null}
    </div>
  );
}
