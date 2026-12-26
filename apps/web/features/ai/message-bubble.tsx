'use client';

import type { AnchorHTMLAttributes } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { AssistantAction, MessageStatus } from '@finance/contracts';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { ActionCard } from './action-card';
import { AssistantAvatar } from './assistant-avatar';

/** Sem rehype-raw: HTML cru na resposta do modelo nunca é interpretado. */
const MARKDOWN_COMPONENTS: Components = {
  a: ({ node: _node, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) => (
    <a
      {...props}
      target="_blank"
      rel="noopener noreferrer"
      className="text-info underline underline-offset-2"
    />
  ),
  h1: (props) => <h3 className="mt-4 mb-1.5 text-base font-semibold first:mt-0" {...omitNode(props)} />,
  h2: (props) => <h3 className="mt-4 mb-1.5 text-base font-semibold first:mt-0" {...omitNode(props)} />,
  h3: (props) => <h4 className="mt-3 mb-1 text-sm font-semibold first:mt-0" {...omitNode(props)} />,
  strong: (props) => <strong className="text-text font-semibold" {...omitNode(props)} />,
  ul: (props) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-text-subtle" {...omitNode(props)} />,
  ol: (props) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-text-subtle" {...omitNode(props)} />,
  p: (props) => <p className="my-2 first:mt-0 last:mb-0" {...omitNode(props)} />,
  hr: () => <hr className="border-border my-3" />,
  blockquote: (props) => (
    <blockquote
      className="border-primary/40 text-text-muted my-2 border-l-2 pl-3"
      {...omitNode(props)}
    />
  ),
  code: (props) => (
    <code className="bg-surface-2 rounded px-1 py-0.5 font-mono text-[0.85em]" {...omitNode(props)} />
  ),
  table: (props) => (
    <div className="border-border my-3 overflow-x-auto rounded-lg border">
      <table className="w-full border-collapse text-sm tabular-nums" {...omitNode(props)} />
    </div>
  ),
  th: (props) => (
    <th
      className="bg-surface-2 text-text-muted border-border border-b px-3 py-1.5 text-left text-xs font-medium"
      {...omitNode(props)}
    />
  ),
  td: (props) => (
    <td className="border-border border-b px-3 py-1.5 last:border-b-0" {...omitNode(props)} />
  ),
};

function omitNode<T extends { node?: unknown }>(props: T): Omit<T, 'node'> {
  const { node: _node, ...rest } = props;
  return rest;
}

export interface MessageBubbleProps {
  role: 'user' | 'assistant';
  content: string;
  status?: MessageStatus;
  /** Resposta ainda chegando (texto parcial). */
  streaming?: boolean;
  /** Ações propostas/executadas pelo assistente nesta resposta. */
  actions?: AssistantAction[];
}

export function MessageBubble({ role, content, status = 'complete', streaming, actions }: MessageBubbleProps) {
  const isUser = role === 'user';
  if (isUser) {
    return (
      <div className="flex justify-end">
        <div
          data-role="user"
          className="bg-primary text-primary-foreground max-w-[85%] rounded-2xl rounded-br-md px-4 py-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap shadow-sm sm:max-w-[75%]"
        >
          {content}
        </div>
      </div>
    );
  }
  return <AssistantMessage content={content} status={status} streaming={streaming} actions={actions} />;
}

function AssistantMessage({ content, status, streaming, actions }: Omit<MessageBubbleProps, 'role'>) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard indisponível: sem feedback */
    }
  }

  return (
    <div className="group flex items-start gap-3">
      <AssistantAvatar className="mt-0.5" />
      <div data-role="assistant" className="min-w-0 max-w-3xl flex-1">
        <p className="text-text-muted mb-1 text-xs font-medium">Assistente</p>
        <div className="bg-surface border-border text-text rounded-2xl rounded-tl-md border px-4 py-3 text-sm leading-relaxed break-words shadow-sm">
          {content ? (
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
              {content}
            </ReactMarkdown>
          ) : null}
          {actions?.map((action) => <ActionCard key={action.id} action={action} />)}
          {!streaming && status === 'interrupted' ? (
            <p className="text-text-muted mt-2 text-xs">Resposta interrompida.</p>
          ) : null}
          {!streaming && status === 'failed' ? (
            <p className="text-danger mt-2 text-xs">Não foi possível concluir esta resposta.</p>
          ) : null}
        </div>
        {!streaming && content ? (
          <button
            type="button"
            onClick={() => void copy()}
            aria-label={copied ? 'Copiado' : 'Copiar resposta'}
            className="text-text-subtle hover:text-text focus-visible:ring-focus-ring mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:ring-2 focus-visible:outline-none max-md:opacity-100"
          >
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
