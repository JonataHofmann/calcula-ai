import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthenticatedUser } from '@finance/contracts';
import { ChatController } from './chat.controller';
import type { ChatService } from './chat.service';

const user = { id: 'u1' } as AuthenticatedUser;
const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const body = { content: 'oi', clientMessageId: '3f2504e0-4f89-41d3-9a0c-0305e82c3302' };

function fakeRes() {
  const handlers: Record<string, () => void> = {};
  const written: string[] = [];
  const res = {
    writableEnded: false,
    writableFinished: false,
    headers: {} as Record<string, string>,
    writeHead: jest.fn(),
    flushHeaders: jest.fn(),
    setHeader(k: string, v: string) { this.headers[k] = v; },
    on(ev: string, fn: () => void) { handlers[ev] = fn; },
    write(c: string) { written.push(c); return true; },
    end() { this.writableEnded = true; this.writableFinished = true; },
  };
  return { res: res as unknown as Response & typeof res, written, handlers };
}
const req = { headers: { authorization: 'Bearer user-jwt' } } as unknown as Request;

describe('ChatController', () => {
  it('rejects an invalid body with 400 VALIDATION before touching the service', async () => {
    const service = { prepareTurn: jest.fn() } as unknown as ChatService;
    const { res } = fakeRes();
    const err = await new ChatController(service).send(user, id, { content: '', clientMessageId: 'x' }, req, res).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'VALIDATION' });
    expect(service.prepareTurn).not.toHaveBeenCalled();
  });

  it('sets Retry-After and rethrows when rate limited (no SSE started)', async () => {
    const service = {
      prepareTurn: jest.fn().mockRejectedValue(new HttpException({ code: 'RATE_LIMITED', message: 'm', retryAfterSeconds: 42 }, 429)),
    } as unknown as ChatService;
    const { res } = fakeRes();
    const err = await new ChatController(service).send(user, id, body, req, res).catch((e) => e);
    expect(err.getStatus()).toBe(429);
    expect(res.headers['Retry-After']).toBe('42');
    expect(res.writeHead).not.toHaveBeenCalled();
  });

  it('streams events as SSE with the user bearer and always ends the stream', async () => {
    const service = {
      prepareTurn: jest.fn().mockResolvedValue({ userId: 'u1' }),
      executeTurn: jest.fn(async (_p, _u, bearer: string, _s, emit: (e: unknown) => void) => {
        expect(bearer).toBe('user-jwt');
        emit({ type: 'text_delta', delta: 'Olá' });
      }),
    } as unknown as ChatService;
    const { res, written } = fakeRes();
    await new ChatController(service).send(user, id, body, req, res);
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Content-Type': expect.stringContaining('text/event-stream') }));
    expect(written[0]).toContain('event: text_delta');
    expect(res.writableEnded).toBe(true);
  });

  it('aborts the turn when the client disconnects before the stream finished', async () => {
    let signal!: AbortSignal;
    const service = {
      prepareTurn: jest.fn().mockResolvedValue({ userId: 'u1' }),
      executeTurn: jest.fn(async (_p, _u, _b, s: AbortSignal) => { signal = s; await new Promise((r) => setTimeout(r, 30)); }),
    } as unknown as ChatService;
    const { res, handlers } = fakeRes();
    const running = new ChatController(service).send(user, id, body, req, res);
    await new Promise((r) => setImmediate(r)); // deixa prepareTurn resolver e o handler `close` ser registrado
    handlers.close?.();
    await running;
    expect(signal.aborted).toBe(true);
  });

  describe('list / delete (US4)', () => {
    it('GET /chat/conversations lists for the JWT user only', async () => {
      const list = [{ id }];
      const service = { listConversations: jest.fn().mockResolvedValue(list) } as unknown as ChatService;
      expect(await new ChatController(service).list(user)).toBe(list);
      expect(service.listConversations).toHaveBeenCalledWith(user);
    });

    it('DELETE /chat/conversations/:id delegates to the service (204 handled by decorator)', async () => {
      const service = { deleteConversation: jest.fn().mockResolvedValue(undefined) } as unknown as ChatService;
      await new ChatController(service).remove(user, id);
      expect(service.deleteConversation).toHaveBeenCalledWith(user, id);
    });

    it('DELETE propagates 404 for a conversation that is not the user\'s', async () => {
      const service = { deleteConversation: jest.fn().mockRejectedValue(new NotFoundException()) } as unknown as ChatService;
      await expect(new ChatController(service).remove(user, id)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});

describe('ChatController settings', () => {
  it('PUT rejects a persona above the limit with 400 VALIDATION and does not save', async () => {
    const service = { saveSettings: jest.fn() } as unknown as ChatService;
    expect(() => new ChatController(service).saveSettings(user, { persona: 'a'.repeat(4001) })).toThrow(BadRequestException);
    expect(() => new ChatController(service).saveSettings(user, {})).toThrow(BadRequestException);
    expect(service.saveSettings).not.toHaveBeenCalled();
  });

  it('PUT saves for the authenticated user; DELETE resets for the same user', async () => {
    const service = { saveSettings: jest.fn().mockResolvedValue({}), resetSettings: jest.fn().mockResolvedValue({}) } as unknown as ChatService;
    const c = new ChatController(service);
    await c.saveSettings(user, { persona: 'oi' });
    expect(service.saveSettings).toHaveBeenCalledWith(user, { persona: 'oi' });
    await c.resetSettings(user);
    expect(service.resetSettings).toHaveBeenCalledWith(user);
  });
});
