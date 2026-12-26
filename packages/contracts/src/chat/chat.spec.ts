import { describe, expect, it } from 'vitest';
import {
  chatMessageSchema,
  chatStreamEventSchema,
  conversationDetailSchema,
  assistantSettingsSchema,
  MESSAGE_MAX_CHARS,
  PERSONA_MAX_CHARS,
  updateAssistantSettingsInputSchema,
  sendMessageInputSchema,
} from './chat.js';

const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('sendMessageInputSchema', () => {
  it('accepts a valid message and trims whitespace', () => {
    const r = sendMessageInputSchema.parse({ content: '  oi  ', clientMessageId: uuid });
    expect(r.content).toBe('oi');
  });
  it('rejects empty / whitespace-only content', () => {
    expect(sendMessageInputSchema.safeParse({ content: '   ', clientMessageId: uuid }).success).toBe(false);
  });
  it('rejects content above the limit', () => {
    const content = 'a'.repeat(MESSAGE_MAX_CHARS + 1);
    expect(sendMessageInputSchema.safeParse({ content, clientMessageId: uuid }).success).toBe(false);
    expect(sendMessageInputSchema.safeParse({ content: 'a'.repeat(MESSAGE_MAX_CHARS), clientMessageId: uuid }).success).toBe(true);
  });
  it('rejects an invalid clientMessageId', () => {
    expect(sendMessageInputSchema.safeParse({ content: 'oi', clientMessageId: 'nope' }).success).toBe(false);
  });
});

describe('chatStreamEventSchema', () => {
  it('validates every event variant', () => {
    const events = [
      { type: 'message_start', conversationId: uuid, userMessageId: uuid, assistantMessageId: uuid, duplicate: false },
      { type: 'text_delta', delta: 'Olá' },
      { type: 'tool_status', tool: 'get_spending_summary', status: 'start' },
      { type: 'message_end', status: 'complete', titleUpdate: null },
      { type: 'error', code: 'RATE_LIMITED', message: 'Muitas mensagens', retryAfterSeconds: 30 },
    ];
    for (const e of events) expect(chatStreamEventSchema.safeParse(e).success).toBe(true);
  });
  it('rejects unknown types and error codes', () => {
    expect(chatStreamEventSchema.safeParse({ type: 'nope' }).success).toBe(false);
    expect(chatStreamEventSchema.safeParse({ type: 'error', code: 'WHATEVER', message: 'x' }).success).toBe(false);
  });
});

describe('no schema exposes userId (identity is always the token)', () => {
  it('conversation detail and message shapes carry no userId', () => {
    const keys = [...Object.keys(conversationDetailSchema.shape), ...Object.keys(chatMessageSchema.shape)];
    expect(keys.some((k) => k.toLowerCase().includes('userid'))).toBe(false);
  });
});

describe('assistant settings', () => {
  it('accepts persona up to the limit and rejects above it', () => {
    expect(updateAssistantSettingsInputSchema.safeParse({ persona: 'a'.repeat(PERSONA_MAX_CHARS) }).success).toBe(true);
    expect(updateAssistantSettingsInputSchema.safeParse({ persona: 'a'.repeat(PERSONA_MAX_CHARS + 1) }).success).toBe(false);
    expect(updateAssistantSettingsInputSchema.safeParse({}).success).toBe(false);
  });
  it('parses the settings output', () => {
    expect(assistantSettingsSchema.parse({ persona: 'x', isDefault: true, defaultPersona: 'x', model: 'm', defaultModel: 'm', availableModels: ['m'] }).isDefault).toBe(true);
  });
});
