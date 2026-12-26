'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Skeleton } from '@finance/ui';
import { Sparkles } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '../../hooks/use-store';
import { getLoginUrl } from '../../services/auth-api';
import {
  NEW_CONVERSATION_DRAFT_KEY,
  clearDraft,
  selectDraft,
  setDraft,
} from '../../store/chat-draft-slice';
import { ApiError } from '../../services/api-client';
import { createConversation } from './chat-api';
import { ConversationList } from './conversation-list';
import { ChatThread } from './chat-thread';
import { Composer } from './composer';
import { SuggestedPrompts } from './suggested-prompts';
import { useChatStream } from './use-chat-stream';
import { useConversation } from './use-conversation';
import { useConversations, useDeleteConversation } from './use-conversations';
import { useDraftPersistence } from './use-draft-persistence';

export interface ChatViewProps {
  /** Conversa aberta pela rota /assistente/[id]; sem id = nova conversa. */
  conversationId?: string;
}

/**
 * Layout (lista + conversa). O painel da conversa é remontado ao iniciar "Nova conversa" ou ao
 * trocar de rota, o que zera o stream, o id e qualquer contexto herdado (FR-004).
 */
export function ChatView({ conversationId: routeId }: ChatViewProps) {
  useDraftPersistence();
  const router = useRouter();
  const [session, setSession] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(routeId ?? null);
  const [listOpen, setListOpen] = useState(false);
  // Após "Nova conversa" a rota ainda pode apontar para a conversa antiga até o push concluir.
  const [suppressedRouteId, setSuppressedRouteId] = useState<string | null>(null);
  useEffect(() => setSuppressedRouteId(null), [routeId]);
  const panelConversationId = routeId && routeId !== suppressedRouteId ? routeId : null;
  const conversations = useConversations();
  const deleteConversation = useDeleteConversation();

  const startNew = useCallback(() => {
    setListOpen(false);
    setActiveId(null);
    setSuppressedRouteId(routeId ?? null);
    setSession((n) => n + 1);
    router.push('/assistente');
  }, [router, routeId]);

  const open = useCallback(
    (id: string) => {
      setListOpen(false);
      if (id !== activeId) router.push(`/assistente/${id}`);
    },
    [router, activeId],
  );

  const remove = useCallback(
    async (id: string) => {
      await deleteConversation.mutateAsync(id);
      if (id === activeId) startNew();
    },
    [deleteConversation, activeId, startNew],
  );

  return (
    // Sai do padding do <main> para colar o painel de conversas no menu lateral (como um submenu).
    <div className="-m-4 flex h-[calc(100vh-4rem)] md:-m-6">
      <aside
        aria-label="Histórico de conversas"
        className={`${listOpen ? 'flex' : 'hidden md:flex'} border-border bg-surface/60 min-h-0 w-full flex-col md:w-60 md:shrink-0 md:border-r`}
      >
        <ConversationList
          conversations={conversations.data}
          isLoading={conversations.isLoading}
          isError={conversations.isError}
          activeId={activeId}
          onNew={startNew}
          onSelect={open}
          onDelete={remove}
        />
      </aside>
      <div className={`${listOpen ? 'hidden md:flex' : 'flex'} min-h-0 min-w-0 flex-1 flex-col`}>
        <Button
          variant="secondary"
          size="sm"
          className="m-3 mb-0 self-start md:hidden"
          onClick={() => setListOpen(true)}
        >
          Conversas
        </Button>
        <ChatPanel
          key={`${routeId ?? 'new'}-${session}`}
          initialConversationId={panelConversationId}
          onConversationCreated={setActiveId}
        />
      </div>
    </div>
  );
}

interface ChatPanelProps {
  initialConversationId: string | null;
  onConversationCreated: (id: string) => void;
}

function ChatPanel({ initialConversationId, onConversationCreated }: ChatPanelProps) {
  const dispatch = useAppDispatch();
  const [conversationId, setConversationId] = useState<string | null>(initialConversationId);
  const idRef = useRef<string | null>(initialConversationId);
  const draftKey = conversationId ?? NEW_CONVERSATION_DRAFT_KEY;
  const draft = useAppSelector((state) => selectDraft(state, draftKey));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const { data: conversation, isLoading: loadingHistory, error: historyError } =
    useConversation(conversationId);
  const notFound = historyError instanceof ApiError && historyError.status === 404;

  const resolveConversationId = useCallback(async () => {
    if (idRef.current) return idRef.current;
    const created = await createConversation();
    idRef.current = created.id;
    // O rascunho passa a viver sob o id da conversa (continua visível se o envio falhar).
    dispatch(setDraft({ key: created.id, text: draftRef.current }));
    dispatch(clearDraft(NEW_CONVERSATION_DRAFT_KEY));
    setConversationId(created.id);
    onConversationCreated(created.id);
    return created.id;
  }, [dispatch, onConversationCreated]);

  const stream = useChatStream({ resolveConversationId });

  // Sessão expirada: manda ao login. O rascunho persiste em localStorage e volta após a autenticação.
  const unauthenticated = stream.error?.code === 'UNAUTHENTICATED';
  useEffect(() => {
    if (unauthenticated) {
      const returnTo = `${window.location.pathname}${window.location.search}`;
      window.location.assign(getLoginUrl(returnTo));
    }
  }, [unauthenticated]);

  const afterTurn = useCallback(
    (ok: boolean) => {
      if (!ok) return;
      dispatch(clearDraft(NEW_CONVERSATION_DRAFT_KEY));
      if (idRef.current) dispatch(clearDraft(idRef.current));
    },
    [dispatch],
  );

  // O rascunho só é limpo quando o turno conclui; em erro o texto continua no composer/Redux.
  const submit = useCallback(
    (content: string) => {
      const text = content.trim();
      if (!text || stream.isStreaming) return;
      void stream.send(text).then(afterTurn);
    },
    [stream, afterTurn],
  );

  const messages = (conversation?.messages ?? []).filter(
    (message) => message.id !== stream.pending?.userMessageId,
  );
  const showHistorySkeleton = loadingHistory && !stream.pending;
  const isEmpty = messages.length === 0 && !stream.pending && !showHistorySkeleton;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-border flex items-center gap-3 border-b px-4 py-3 md:px-5">
        <span
          aria-hidden="true"
          className="bg-primary/10 text-primary flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
        >
          <Sparkles className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h1 className="text-text truncate text-base leading-tight font-semibold">Assistente</h1>
          <p className="text-text-muted truncate text-xs">
            {conversation?.title && conversation.title !== 'Nova conversa'
              ? conversation.title
              : 'Converse sobre suas finanças'}
          </p>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
      {notFound ? (
        <p role="alert" className="text-text-muted flex-1 p-6 text-sm">
          Conversa não encontrada. Ela pode ter sido apagada.
        </p>
      ) : showHistorySkeleton ? (
        <div className="flex flex-1 flex-col gap-4 p-6" aria-busy="true">
          <Skeleton className="h-12 w-2/3 rounded-xl" />
          <Skeleton className="h-16 w-3/4 self-end rounded-xl" />
        </div>
      ) : isEmpty ? (
        <div className="flex flex-1 items-center overflow-y-auto">
          <SuggestedPrompts onPick={submit} disabled={stream.isStreaming} />
        </div>
      ) : (
        <ChatThread
          messages={messages}
          pendingUserText={stream.pending?.content}
          streamingText={stream.text}
          streaming={stream.isStreaming}
          toolLabel={stream.toolLabel}
        />
      )}
      <Composer
        value={draft}
        onChange={(text) => dispatch(setDraft({ key: draftKey, text }))}
        onSend={() => submit(draft)}
        onStop={stream.stop}
        streaming={stream.isStreaming}
      />
      </div>
      {stream.error && !unauthenticated ? (
        <div
          role="alert"
          className="bg-danger-soft text-text mx-4 mb-2 flex items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-sm md:mx-5"
        >
          <span>{stream.error.message}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void stream.retry().then(afterTurn)}
          >
            Tentar novamente
          </Button>
        </div>
      ) : null}
    </div>
  );
}
