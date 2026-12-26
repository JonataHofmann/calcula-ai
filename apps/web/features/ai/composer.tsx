'use client';

import type { KeyboardEvent } from 'react';
import { Button } from '@finance/ui';
import { MESSAGE_MAX_CHARS } from '@finance/contracts';
import { Send, Square } from 'lucide-react';

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** Turno em andamento: bloqueia edição/envio e mostra "Parar". */
  streaming: boolean;
}

export function Composer({ value, onChange, onSend, onStop, streaming }: ComposerProps) {
  const trimmed = value.trim();
  const canSend = !streaming && trimmed.length > 0 && value.length <= MESSAGE_MAX_CHARS;

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) onSend();
  }

  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
    >
      <div className="flex flex-1 flex-col gap-1">
        <label htmlFor="chat-composer" className="sr-only">
          Mensagem
        </label>
        <textarea
          id="chat-composer"
          rows={2}
          value={value}
          disabled={streaming}
          maxLength={MESSAGE_MAX_CHARS}
          placeholder="Pergunte sobre suas finanças…"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          className="bg-surface text-text placeholder:text-text-subtle border-border rounded-btn focus-visible:ring-focus-ring max-h-40 min-h-12 resize-y border px-3.5 py-2.5 text-sm focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60"
        />
        <span className="text-text-subtle self-end text-xs" aria-live="off">
          {value.length}/{MESSAGE_MAX_CHARS}
        </span>
      </div>
      {streaming ? (
        <Button variant="secondary" onClick={onStop}>
          <Square aria-hidden="true" />
          Parar
        </Button>
      ) : (
        <Button type="submit" disabled={!canSend}>
          <Send aria-hidden="true" />
          Enviar
        </Button>
      )}
    </form>
  );
}
