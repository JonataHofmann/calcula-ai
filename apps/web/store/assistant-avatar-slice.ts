import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export const AVATAR_ICONS = ['sparkles', 'bot', 'brain', 'piggy-bank', 'wallet', 'lightbulb', 'heart', 'leaf'] as const;
export type AvatarIcon = (typeof AVATAR_ICONS)[number];

/** `primary` segue o tema; os demais são cores fixas. */
export const AVATAR_COLORS = {
  primary: null,
  emerald: '#059669',
  amber: '#d97706',
  rose: '#e11d48',
  sky: '#0284c7',
  violet: '#7c3aed',
  slate: '#475569',
} as const;
export type AvatarColor = keyof typeof AVATAR_COLORS;

/** Preferência de UI só de cliente (por navegador): avatar do assistente. */
export interface AssistantAvatarState {
  icon: AvatarIcon;
  color: AvatarColor;
  /** Data URL (já reduzida) de uma imagem enviada; tem prioridade sobre o ícone. */
  image: string | null;
}

export const DEFAULT_AVATAR: AssistantAvatarState = { icon: 'sparkles', color: 'primary', image: null };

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

export const AVATAR_STORAGE_KEY = 'finance.assistant.avatar';

export function readPersistedAvatar(): AssistantAvatarState {
  try {
    const raw = window.localStorage.getItem(AVATAR_STORAGE_KEY);
    if (!raw) return DEFAULT_AVATAR;
    const p = JSON.parse(raw) as Partial<AssistantAvatarState> | null;
    if (!p || typeof p !== 'object') return DEFAULT_AVATAR;
    return {
      icon: (AVATAR_ICONS as readonly string[]).includes(p.icon as string) ? (p.icon as AvatarIcon) : 'sparkles',
      color: p.color && p.color in AVATAR_COLORS ? p.color : 'primary',
      image: typeof p.image === 'string' && p.image.startsWith('data:image/') ? p.image : null,
    };
  } catch {
    return DEFAULT_AVATAR;
  }
}

export function persistAvatar(avatar: AssistantAvatarState): void {
  try {
    if (avatar.icon === 'sparkles' && avatar.color === 'primary' && !avatar.image) {
      window.localStorage.removeItem(AVATAR_STORAGE_KEY);
    } else {
      window.localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(avatar));
    }
  } catch {
    /* storage indisponível ou cheio: a escolha vale só nesta sessão */
  }
}
