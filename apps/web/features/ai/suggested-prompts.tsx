'use client';

import { Sparkles } from 'lucide-react';

export const SUGGESTED_PROMPTS = [
  'Como foram meus gastos este mês?',
  'Quais cartões têm fatura em aberto?',
  'Em que categoria gasto mais?',
  'Me dê insights dos últimos 3 meses',
] as const;

export interface SuggestedPromptsProps {
  onPick: (prompt: string) => void;
  disabled?: boolean;
}

export function SuggestedPrompts({ onPick, disabled }: SuggestedPromptsProps) {
  return (
    <div className="flex flex-col items-center gap-4 py-10 text-center">
      <Sparkles aria-hidden="true" className="text-primary h-8 w-8" />
      <div>
        <h2 className="text-text text-lg font-semibold">Como posso ajudar com suas finanças?</h2>
        <p className="text-text-muted text-sm">Escolha uma sugestão ou escreva sua pergunta.</p>
      </div>
      <ul className="flex flex-wrap justify-center gap-2">
        {SUGGESTED_PROMPTS.map((prompt) => (
          <li key={prompt}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(prompt)}
              className="bg-surface text-text border-border hover:bg-surface-2 focus-visible:ring-focus-ring rounded-full border px-4 py-2 text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-45"
            >
              {prompt}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
