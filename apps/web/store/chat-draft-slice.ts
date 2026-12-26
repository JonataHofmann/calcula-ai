import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/** Chave usada para a conversa que ainda não foi criada (antes do 1º envio). */
export const NEW_CONVERSATION_DRAFT_KEY = 'new';

/** Estado só de cliente: rascunho do composer por conversa. Dados do servidor ficam no TanStack Query. */
export interface ChatDraftState {
  drafts: Record<string, string>;
}

const initialState: ChatDraftState = { drafts: {} };

const chatDraftSlice = createSlice({
  name: 'chatDraft',
  initialState,
  reducers: {
    setDraft(state, action: PayloadAction<{ key: string; text: string }>) {
      const { key, text } = action.payload;
      if (text) state.drafts[key] = text;
      else delete state.drafts[key];
    },
    clearDraft(state, action: PayloadAction<string>) {
      delete state.drafts[action.payload];
    },
    /** Reidrata rascunhos persistidos sem sobrescrever o que já foi digitado nesta sessão. */
    restoreDrafts(state, action: PayloadAction<Record<string, string>>) {
      for (const [key, text] of Object.entries(action.payload)) {
        if (text && state.drafts[key] === undefined) state.drafts[key] = text;
      }
    },
  },
});

export const { setDraft, clearDraft, restoreDrafts } = chatDraftSlice.actions;
export const chatDraftReducer = chatDraftSlice.reducer;

export function selectDraft(state: { chatDraft: ChatDraftState }, key: string): string {
  return state.chatDraft.drafts[key] ?? '';
}

// Persistência: um redirect de reautenticação recarrega a página e zera o Redux em memória.
export const CHAT_DRAFTS_STORAGE_KEY = 'finance.chat.drafts';

export function readPersistedDrafts(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(CHAT_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

export function persistDrafts(drafts: Record<string, string>): void {
  try {
    if (Object.keys(drafts).length === 0) window.localStorage.removeItem(CHAT_DRAFTS_STORAGE_KEY);
    else window.localStorage.setItem(CHAT_DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    /* storage indisponível: o rascunho segue só em memória */
  }
}
