import { describe, expect, it } from 'vitest';
import {
  chatDraftReducer,
  clearDraft,
  restoreDrafts,
  selectDraft,
  setDraft,
} from './chat-draft-slice';

const initial = chatDraftReducer(undefined, { type: 'init' });

describe('chat-draft-slice', () => {
  it('starts empty', () => {
    expect(initial).toEqual({ drafts: {} });
  });

  it('keeps one draft per conversation key', () => {
    let state = chatDraftReducer(initial, setDraft({ key: 'new', text: 'olá' }));
    state = chatDraftReducer(state, setDraft({ key: 'c1', text: 'outra' }));
    expect(selectDraft({ chatDraft: state }, 'new')).toBe('olá');
    expect(selectDraft({ chatDraft: state }, 'c1')).toBe('outra');
    expect(selectDraft({ chatDraft: state }, 'c2')).toBe('');
  });

  it('removes the entry when text becomes empty or on clear', () => {
    let state = chatDraftReducer(initial, setDraft({ key: 'c1', text: 'x' }));
    state = chatDraftReducer(state, setDraft({ key: 'c1', text: '' }));
    expect(state.drafts).toEqual({});
    state = chatDraftReducer(state, setDraft({ key: 'c1', text: 'y' }));
    expect(chatDraftReducer(state, clearDraft('c1')).drafts).toEqual({});
  });

  it('restores persisted drafts without overwriting newer ones', () => {
    const state = chatDraftReducer(initial, setDraft({ key: 'new', text: 'novo' }));
    const next = chatDraftReducer(state, restoreDrafts({ new: 'antigo', c1: 'salvo' }));
    expect(next.drafts).toEqual({ new: 'novo', c1: 'salvo' });
  });
});
