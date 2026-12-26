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
    const config = { ...DEFAULT_AVATAR.config, hair: 'bob' as const, expression: 'sleepy' as const };
    const s = assistantAvatarReducer(undefined, setAvatar({ config }));
    expect(s.config.hair).toBe('bob');
    expect(assistantAvatarReducer(s, resetAvatar())).toEqual(DEFAULT_AVATAR);
  });

  it('persists and reads back; default clears storage', () => {
    const next = { config: { ...DEFAULT_AVATAR.config, hair: 'braids' as const }, image: null };
    persistAvatar(next);
    expect(readPersistedAvatar()).toEqual(next);
    persistAvatar(DEFAULT_AVATAR);
    expect(window.localStorage.getItem(AVATAR_STORAGE_KEY)).toBeNull();
  });

  it('sanitizes tampered storage', () => {
    window.localStorage.setItem(
      AVATAR_STORAGE_KEY,
      JSON.stringify({ config: { hair: 'x', background: 1 }, image: 'javascript:alert(1)' }),
    );
    expect(readPersistedAvatar()).toEqual(DEFAULT_AVATAR);
  });
});
