'use client';

import { CreditCard, Lightbulb, PieChart, Sparkles, Wallet, type LucideIcon } from 'lucide-react';

interface SuggestedPrompt {
  text: string;
  icon: LucideIcon;
}

const PROMPTS: SuggestedPrompt[] = [
  { text: 'Como foram meus gastos este mês?', icon: Wallet },
  { text: 'Quais cartões têm fatura em aberto?', icon: CreditCard },
  { text: 'Em que categoria gasto mais?', icon: PieChart },
  { text: 'Me dê insights dos últimos 3 meses', icon: Lightbulb },
];

export const SUGGESTED_PROMPTS = PROMPTS.map((p) => p.text) as readonly string[];

export interface SuggestedPromptsProps {
  onPick: (prompt: string) => void;
  disabled?: boolean;
}

export function SuggestedPrompts({ onPick, disabled }: SuggestedPromptsProps) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-6 px-4 py-10 text-center">
      <span
        aria-hidden="true"
        className="bg-primary/10 text-primary flex h-14 w-14 items-center justify-center rounded-2xl"
      >
        <Sparkles className="h-7 w-7" />
      </span>
      <div className="space-y-1">
        <h2 className="text-text text-xl font-semibold">Como posso ajudar com suas finanças?</h2>
        <p className="text-text-muted text-sm">
          Consulto suas transações, contas e cartões para trazer insights e planos. Escolha uma
          sugestão ou escreva sua pergunta.
        </p>
      </div>
      <ul className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
        {PROMPTS.map(({ text, icon: Icon }) => (
          <li key={text}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(text)}
              className="bg-surface text-text border-border hover:border-primary/50 hover:bg-surface-2 focus-visible:ring-focus-ring group flex h-full w-full items-center gap-3 rounded-xl border p-3.5 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-45"
            >
              <Icon
                aria-hidden="true"
                className="text-text-muted group-hover:text-primary h-5 w-5 shrink-0 transition-colors"
              />
              <span>{text}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
