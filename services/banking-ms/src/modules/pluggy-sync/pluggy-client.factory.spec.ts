import { PluggyClientAdapter } from '../bank-connections/pluggy-client.adapter';
import { PluggyClientFactory } from './pluggy-client.factory';

describe('PluggyClientFactory', () => {
  const factory = () => new PluggyClientFactory('https://api.pluggy.ai');

  it('creates a Pluggy client adapter', () => {
    expect(factory().create('cfg-1', 'id', 'secret')).toBeInstanceOf(PluggyClientAdapter);
  });

  it('reuses the instance for the same config and secret', () => {
    const f = factory();
    expect(f.create('cfg-1', 'id', 'secret')).toBe(f.create('cfg-1', 'id', 'secret'));
  });

  it('builds a new instance when the secret changes', () => {
    const f = factory();
    expect(f.create('cfg-1', 'id', 'secret-a')).not.toBe(f.create('cfg-1', 'id', 'secret-b'));
  });

  it('keeps instances of different configs apart', () => {
    const f = factory();
    expect(f.create('cfg-1', 'id', 'secret')).not.toBe(f.create('cfg-2', 'id', 'secret'));
  });

  it('invalidate drops the cached instance', () => {
    const f = factory();
    const first = f.create('cfg-1', 'id', 'secret');
    f.invalidate('cfg-1');
    expect(f.create('cfg-1', 'id', 'secret')).not.toBe(first);
  });
});
