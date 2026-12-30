import { createHash } from 'node:crypto';
import { PluggyClientAdapter } from '../bank-connections/pluggy-client.adapter';
import type { PluggyClient } from '../bank-connections/pluggy-client.port';

interface CachedClient {
  fingerprint: string;
  client: PluggyClient;
}

/**
 * Builds one Pluggy client per user configuration and caches it (with its apiKey)
 * by configId + hash of credentials, so a changed secret never reuses a stale client.
 */
export class PluggyClientFactory {
  private readonly cache = new Map<string, CachedClient>();

  constructor(private readonly baseUrl: string) {}

  create(configId: string, clientId: string, clientSecret: string): PluggyClient {
    const fingerprint = createHash('sha256').update(`${clientId}\0${clientSecret}`).digest('hex');
    const cached = this.cache.get(configId);
    if (cached && cached.fingerprint === fingerprint) {
      return cached.client;
    }
    const client = new PluggyClientAdapter(this.baseUrl, clientId, clientSecret);
    this.cache.set(configId, { fingerprint, client });
    return client;
  }

  invalidate(configId: string): void {
    this.cache.delete(configId);
  }
}
