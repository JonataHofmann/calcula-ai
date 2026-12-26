import { afterEach, describe, expect, it } from 'vitest';
import {
  AVATAR_STORAGE_KEY,
  DEFAULT_AVATAR,
  assistantAvatarReducer,
  persistAvatar,
  readPersistedAvatar,
  resetAvatar,
  setAvatar,
} from './assistant-avatar-slice';

afterEach(() => window.localStorage.clear());

describe('assistant avatar slice', () => {
  it('updates and resets', () => {
    const s = assistantAvatarReducer(undefined, setAvatar({ icon: 'bot', color: 'rose' }));
    expect(s).toEqual({ icon: 'bot', color: 'rose', image: null });
    expect(assistantAvatarReducer(s, resetAvatar())).toEqual(DEFAULT_AVATAR);
  });

  it('persists and reads back; default clears storage', () => {
    persistAvatar({ icon: 'leaf', color: 'emerald', image: null });
    expect(readPersistedAvatar()).toEqual({ icon: 'leaf', color: 'emerald', image: null });
    persistAvatar(DEFAULT_AVATAR);
    expect(window.localStorage.getItem(AVATAR_STORAGE_KEY)).toBeNull();
  });

  it('sanitizes tampered storage', () => {
    window.localStorage.setItem(
      AVATAR_STORAGE_KEY,
      JSON.stringify({ icon: 'x', color: 'nope', image: 'javascript:alert(1)' }),
    );
    expect(readPersistedAvatar()).toEqual(DEFAULT_AVATAR);
  });
});
