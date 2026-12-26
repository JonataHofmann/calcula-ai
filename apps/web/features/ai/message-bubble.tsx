'use client';

import type { AnchorHTMLAttributes } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { MessageStatus } from '@finance/contracts';
import { cn } from '@finance/ui';
import { Sparkles } from 'lucide-react';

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
}

export function AssistantAvatar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'bg-primary/10 text-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
        className,
      )}
    >
      <Sparkles className="h-4 w-4" />
    </span>
  );
}

export function MessageBubble({ role, content, status = 'complete', streaming }: MessageBubbleProps) {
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
  return (
    <div className="flex items-start gap-3">
      <AssistantAvatar />
      <div
        data-role="assistant"
        className="text-text min-w-0 max-w-3xl flex-1 pt-1 text-sm leading-relaxed break-words"
      >
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
          {content}
        </ReactMarkdown>
        {!streaming && status === 'interrupted' ? (
          <p className="text-text-muted mt-2 text-xs">Resposta interrompida.</p>
        ) : null}
        {!streaming && status === 'failed' ? (
          <p className="text-danger mt-2 text-xs">Não foi possível concluir esta resposta.</p>
        ) : null}
      </div>
    </div>
  );
}
