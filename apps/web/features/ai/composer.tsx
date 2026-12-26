'use client';

import { useEffect, useRef, type KeyboardEvent } from 'react';
import { MESSAGE_MAX_CHARS } from '@finance/contracts';
import { ArrowUp, Square } from 'lucide-react';

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** Turno em andamento: bloqueia edição/envio e mostra "Parar". */
  streaming: boolean;
}

export function Composer({ value, onChange, onSend, onStop, streaming }: ComposerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const trimmed = value.trim();
  const canSend = !streaming && trimmed.length > 0 && value.length <= MESSAGE_MAX_CHARS;
  const nearLimit = value.length > MESSAGE_MAX_CHARS * 0.8;

  // Cresce com o conteúdo (até ~8 linhas), volta ao tamanho mínimo ao limpar.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  }, [value]);

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) onSend();
  }

  return (
    <form
      className="px-4 pb-3 md:px-5 md:pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
    >
      <div className="bg-surface border-border focus-within:border-primary/60 focus-within:ring-focus-ring flex items-end gap-2 rounded-2xl border p-2 shadow-sm transition-shadow focus-within:ring-2">
        <label htmlFor="chat-composer" className="sr-only">
          Mensagem
        </label>
        <textarea
          id="chat-composer"
          ref={ref}
          rows={1}
          value={value}
          disabled={streaming}
          maxLength={MESSAGE_MAX_CHARS}
          placeholder="Pergunte sobre suas finanças…"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          className="text-text placeholder:text-text-subtle max-h-48 min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 text-sm leading-relaxed focus:outline-none disabled:opacity-60"
        />
        {streaming ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Parar"
            className="bg-surface-2 text-text hover:bg-border focus-visible:ring-focus-ring flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <Square aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
            Parar
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Enviar"
            className="bg-primary text-primary-foreground focus-visible:ring-focus-ring flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:outline-none disabled:opacity-40"
          >
            <ArrowUp aria-hidden="true" className="h-5 w-5" />
          </button>
        )}
      </div>
      <div className="text-text-subtle mt-1.5 flex justify-between px-1 text-xs">
        <span>Enter envia · Shift+Enter quebra linha</span>
        {nearLimit ? (
          <span className={value.length >= MESSAGE_MAX_CHARS ? 'text-danger' : undefined}>
            {value.length}/{MESSAGE_MAX_CHARS}
          </span>
        ) : null}
      </div>
    </form>
  );
}
