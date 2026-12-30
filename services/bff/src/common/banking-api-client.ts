import { Injectable } from '@nestjs/common';
import { proxyRequest, type ApiRequestOptions } from './api-client';

/** Thin HTTP client for BFF -> banking-ms calls (Pluggy bank connections proxy). */
@Injectable()
export class BankingApiClient {
  private readonly service = 'banking-ms';
  private readonly base = process.env.BANKING_MS_URL ?? 'http://localhost:3034';

  async get<T>(path: string, opts: ApiRequestOptions): Promise<T> {
    return proxyRequest<T>(this.service, this.base, 'GET', path, opts);
  }

  async post<T>(path: string, opts: ApiRequestOptions): Promise<T> {
    return proxyRequest<T>(this.service, this.base, 'POST', path, opts);
  }

  async put<T>(path: string, opts: ApiRequestOptions): Promise<T> {
    return proxyRequest<T>(this.service, this.base, 'PUT', path, opts);
  }

  async delete<T>(path: string, opts: ApiRequestOptions): Promise<T> {
    return proxyRequest<T>(this.service, this.base, 'DELETE', path, opts);
  }
}
