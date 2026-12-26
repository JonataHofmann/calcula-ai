import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import {
  BACKGROUNDS,
  EXPRESSIONS,
  HAIRS,
  SKINS,
  TSHIRTS,
  type AvatarConfig,
} from 'pinecone-avatars';

/** Preferência de UI só de cliente (por navegador): avatar do assistente (pinecone-avatars). */
export interface AssistantAvatarState {
  config: AvatarConfig;
  /** Data URL (já reduzida) de uma imagem enviada; tem prioridade sobre o personagem. */
  image: string | null;
}

export const DEFAULT_AVATAR: AssistantAvatarState = {
  config: {
    background: 'babyBlue',
    skin: 'softPeach',
    tshirt: 'blue',
    expression: 'happy',
    hair: 'shortBuzz',
  },
  image: null,
};

const slice = createSlice({
  name: 'assistantAvatar',
  initialState: DEFAULT_AVATAR,
  reducers: {
    setAvatar(state, action: PayloadAction<Partial<AssistantAvatarState>>) {
      return { ...state, ...action.payload };
    },
    resetAvatar: () => DEFAULT_AVATAR,
    restoreAvatar: (_state, action: PayloadAction<AssistantAvatarState>) => action.payload,
  },
});

export const { setAvatar, resetAvatar, restoreAvatar } = slice.actions;
export const assistantAvatarReducer = slice.reducer;

/** Tolerante a stores sem o slice (testes que montam só parte do estado). */
export function selectAvatar(state: { assistantAvatar?: AssistantAvatarState }): AssistantAvatarState {
  return state.assistantAvatar ?? DEFAULT_AVATAR;
}

export const AVATAR_STORAGE_KEY = 'finance.assistant.avatar.v2';

function pick<T extends string>(list: readonly T[], value: unknown, fallback: T): T {
  return list.includes(value as T) ? (value as T) : fallback;
}

export function readPersistedAvatar(): AssistantAvatarState {
  try {
    const raw = window.localStorage.getItem(AVATAR_STORAGE_KEY);
    if (!raw) return DEFAULT_AVATAR;
    const p = JSON.parse(raw) as { config?: Record<string, unknown>; image?: unknown } | null;
    if (!p || typeof p !== 'object') return DEFAULT_AVATAR;
    const c = p.config ?? {};
    const d = DEFAULT_AVATAR.config;
    return {
      config: {
        background: pick(BACKGROUNDS, c.background, d.background),
        skin: pick(SKINS, c.skin, d.skin),
        tshirt: pick(TSHIRTS, c.tshirt, d.tshirt),
        expression: pick(EXPRESSIONS, c.expression, d.expression),
        hair: pick(HAIRS, c.hair, d.hair),
      },
      image: typeof p.image === 'string' && p.image.startsWith('data:image/') ? p.image : null,
    };
  } catch {
    return DEFAULT_AVATAR;
  }
}

export function persistAvatar(avatar: AssistantAvatarState): void {
  try {
    if (avatar === DEFAULT_AVATAR) window.localStorage.removeItem(AVATAR_STORAGE_KEY);
    else window.localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(avatar));
  } catch {
    /* storage indisponível ou cheio: a escolha vale só nesta sessão */
  }
}
