import { describe, expect, it } from 'vitest';
import {
  assistantActionSchema,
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
    expect(assistantSettingsSchema.parse({ persona: 'x', isDefault: true, defaultPersona: 'x', model: 'm', defaultModel: 'm', availableModels: ['m'], actionsEnabled: false, confirmBeforeAction: true }).isDefault).toBe(true);
  });
  it('accepts the action flags alone and still rejects an empty update', () => {
    expect(updateAssistantSettingsInputSchema.safeParse({ actionsEnabled: true }).success).toBe(true);
    expect(updateAssistantSettingsInputSchema.safeParse({ confirmBeforeAction: false }).success).toBe(true);
    expect(updateAssistantSettingsInputSchema.safeParse({ actionsEnabled: 'yes' }).success).toBe(false);
  });
});

describe('assistant actions', () => {
  const action = {
    id: '00000000-0000-4000-8000-000000000001',
    kind: 'create_transaction',
    status: 'pending',
    title: 'Criar despesa',
    fields: [{ label: 'Valor', value: 'R$ 10,00' }],
    resultMessage: null,
    createdAt: '2026-12-26T10:00:00.000Z',
  };
  it('parses an action_proposal stream event', () => {
    expect(chatStreamEventSchema.safeParse({ type: 'action_proposal', action }).success).toBe(true);
  });
  it('rejects unknown kinds/statuses and defaults message.actions to []', () => {
    expect(chatStreamEventSchema.safeParse({ type: 'action_proposal', action: { ...action, kind: 'delete_everything' } }).success).toBe(false);
    expect(chatStreamEventSchema.safeParse({ type: 'action_proposal', action: { ...action, status: 'done' } }).success).toBe(false);
    const message = chatMessageSchema.parse({
      id: action.id, role: 'assistant', content: 'x', status: 'complete', errorCode: null, toolsUsed: [], createdAt: action.createdAt,
    });
    expect(message.actions).toEqual([]);
  });
  it('never exposes ids/payload of the target entity in the action view', () => {
    expect(Object.keys(assistantActionSchema.shape).some((k) => /payload|request|body|userid/i.test(k))).toBe(false);
  });
});
