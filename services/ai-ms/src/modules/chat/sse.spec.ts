import type { Response } from 'express';
import { endSse, startHeartbeat, startSse, writeEvent } from './sse';

function fakeRes() {
  const written: string[] = [];
  const res = {
    writableEnded: false,
    headers: undefined as unknown as Record<string, string>,
    status: 0,
    writeHead(status: number, headers: Record<string, string>) {
      this.status = status;
      this.headers = headers;
    },
    flushHeaders: jest.fn(),
    write(chunk: string) {
      written.push(chunk);
      return true;
    },
    end() {
      this.writableEnded = true;
    },
  };
  return { res: res as unknown as Response & typeof res, written };
}

describe('sse helpers', () => {
  afterEach(() => jest.useRealTimers());

  it('startSse sets the streaming headers and flushes', () => {
    const { res } = fakeRes();
    startSse(res);
    expect(res.status).toBe(200);
    expect(res.headers['Content-Type']).toContain('text/event-stream');
    expect(res.headers['Cache-Control']).toBe('no-cache, no-transform');
    expect(res.headers['X-Accel-Buffering']).toBe('no');
    expect(res.flushHeaders).toHaveBeenCalled();
  });

  it('writeEvent frames `event:` + JSON `data:`', () => {
    const { res, written } = fakeRes();
    writeEvent(res, { type: 'text_delta', delta: 'Olá' });
    expect(written[0]).toBe('event: text_delta\ndata: {"type":"text_delta","delta":"Olá"}\n\n');
  });

  it('writeEvent is a no-op after the stream ended', () => {
    const { res, written } = fakeRes();
    endSse(res);
    writeEvent(res, { type: 'text_delta', delta: 'x' });
    expect(written).toHaveLength(0);
  });

  it('heartbeat pings every interval and stops when cancelled', () => {
    jest.useFakeTimers();
    const { res, written } = fakeRes();
    const stop = startHeartbeat(res, 15_000);
    jest.advanceTimersByTime(45_000);
    expect(written).toEqual([': ping\n\n', ': ping\n\n', ': ping\n\n']);
    stop();
    jest.advanceTimersByTime(30_000);
    expect(written).toHaveLength(3);
  });
});
