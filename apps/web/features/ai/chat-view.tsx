'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader, Button } from '@finance/ui';
import { useAppDispatch, useAppSelector } from '../../hooks/use-store';
import { getLoginUrl } from '../../services/auth-api';
import {
  NEW_CONVERSATION_DRAFT_KEY,
  clearDraft,
  selectDraft,
  setDraft,
} from '../../store/chat-draft-slice';
import { createConversation } from './chat-api';
import { ChatThread } from './chat-thread';
import { Composer } from './composer';
import { SuggestedPrompts } from './suggested-prompts';
import { useChatStream } from './use-chat-stream';
import { useConversation } from './use-conversation';
import { useDraftPersistence } from './use-draft-persistence';

export function ChatView() {
  useDraftPersistence();
  const dispatch = useAppDispatch();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const idRef = useRef<string | null>(null);
  const draftKey = conversationId ?? NEW_CONVERSATION_DRAFT_KEY;
  const draft = useAppSelector((state) => selectDraft(state, draftKey));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const { data: conversation } = useConversation(conversationId);

  const resolveConversationId = useCallback(async () => {
    if (idRef.current) return idRef.current;
    const created = await createConversation();
    idRef.current = created.id;
    // O rascunho passa a viver sob o id da conversa (continua visível se o envio falhar).
    dispatch(setDraft({ key: created.id, text: draftRef.current }));
    dispatch(clearDraft(NEW_CONVERSATION_DRAFT_KEY));
    setConversationId(created.id);
    return created.id;
  }, [dispatch]);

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
  const isEmpty = messages.length === 0 && !stream.pending;

  return (
    <div className="mx-auto flex h-[calc(100vh-9rem)] max-w-3xl flex-col gap-3">
      <PageHeader
        title="Assistente"
        subtitle={conversation?.title && conversation.title !== 'Nova conversa' ? conversation.title : 'Converse sobre suas finanças'}
      />
      {isEmpty ? (
        <div className="flex-1 overflow-y-auto">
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
      {stream.error && !unauthenticated ? (
        <div
          role="alert"
          className="bg-danger-soft text-text flex items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-sm"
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
      <Composer
        value={draft}
        onChange={(text) => dispatch(setDraft({ key: draftKey, text }))}
        onSend={() => submit(draft)}
        onStop={stream.stop}
        streaming={stream.isStreaming}
      />
    </div>
  );
}
