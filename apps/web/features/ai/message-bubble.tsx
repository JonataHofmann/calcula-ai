'use client';

import type { AnchorHTMLAttributes } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { MessageStatus } from '@finance/contracts';
import { cn } from '@finance/ui';

/** Sem rehype-raw: HTML cru na resposta do modelo nunca é interpretado. */
const MARKDOWN_COMPONENTS: Components = {
  a: ({ node: _node, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) => (
    <a {...props} target="_blank" rel="noopener noreferrer" className="text-info underline" />
  ),
  ul: (props) => <ul className="my-2 list-disc pl-5" {...omitNode(props)} />,
  ol: (props) => <ol className="my-2 list-decimal pl-5" {...omitNode(props)} />,
  p: (props) => <p className="my-2 first:mt-0 last:mb-0" {...omitNode(props)} />,
  table: (props) => (
    <div className="my-2 overflow-x-auto">
      <table className="border-border w-full border-collapse text-sm" {...omitNode(props)} />
    </div>
  ),
  th: (props) => (
    <th className="border-border bg-surface-2 border px-2 py-1 text-left" {...omitNode(props)} />
  ),
  td: (props) => <td className="border-border border px-2 py-1" {...omitNode(props)} />,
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
}

export function MessageBubble({ role, content, status = 'complete', streaming }: MessageBubbleProps) {
  const isUser = role === 'user';
  return (
    <div className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div
        data-role={role}
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm break-words',
          isUser ? 'bg-primary text-primary-foreground whitespace-pre-wrap' : 'bg-surface text-text border-border border',
        )}
      >
        {isUser ? (
          content
        ) : (
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
            {content}
          </ReactMarkdown>
        )}
        {!isUser && !streaming && status === 'interrupted' ? (
          <p className="text-text-muted mt-2 text-xs">Resposta interrompida.</p>
        ) : null}
        {!isUser && !streaming && status === 'failed' ? (
          <p className="text-danger mt-2 text-xs">Não foi possível concluir esta resposta.</p>
        ) : null}
      </div>
    </div>
  );
}
