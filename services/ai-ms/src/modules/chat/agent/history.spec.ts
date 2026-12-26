import { trimHistory } from './history';

const m = (role: 'user' | 'assistant', content: string) => ({ role, content }) as const;

describe('trimHistory', () => {
  it('keeps only the last 20 messages', () => {
    const msgs = Array.from({ length: 30 }, (_, i) => m(i % 2 ? 'assistant' : 'user', `m${i}`));
    const out = trimHistory(msgs);
    expect(out).toHaveLength(20);
    expect(out[0]!.content).toBe('m10');
    expect(out[19]!.content).toBe('m29');
  });

  it('drops the oldest messages to fit the char budget but always keeps the last one', () => {
    const msgs = [m('user', 'a'.repeat(100)), m('assistant', 'b'.repeat(100)), m('user', 'c'.repeat(100))];
    expect(trimHistory(msgs, 20, 250).map((x) => x.content[0])).toEqual(['b', 'c']);
    const only = trimHistory(msgs, 20, 10);
    expect(only).toHaveLength(1);
    expect(only[0]!.content[0]).toBe('c');
  });

  it('returns everything when within limits', () => {
    const msgs = [m('user', 'oi'), m('assistant', 'olá')];
    expect(trimHistory(msgs)).toEqual(msgs);
  });
});
