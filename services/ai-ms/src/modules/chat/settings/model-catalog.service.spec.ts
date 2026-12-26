import { CHAT_MODEL } from '../prompts/finance-agent.prompt';
import { ModelCatalogService } from './model-catalog.service';

describe('ModelCatalogService', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  it('merges the default with the router models (deduped, sorted)', async () => {
    process.env.AI_ROUTER_URL = 'http://router/v1/';
    process.env.AI_ROUTER_API_KEY = 'k';
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: 'b/m2' }, { id: CHAT_MODEL }, { id: 'a/m1' }, {}] })),
    );
    const ids = await new ModelCatalogService().available();
    expect(ids).toEqual([CHAT_MODEL, 'a/m1', 'b/m2']);
    expect(fetchMock.mock.calls[0]![0]).toBe('http://router/v1/models');
  });

  it('caches the result', async () => {
    process.env.AI_ROUTER_URL = 'http://router/v1';
    process.env.AI_ROUTER_API_KEY = 'k';
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: [{ id: 'a/m1' }] })));
    const svc = new ModelCatalogService();
    await svc.available();
    await svc.available();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the local list when the router is down', async () => {
    process.env.AI_ROUTER_URL = 'http://router/v1';
    process.env.AI_ROUTER_API_KEY = 'k';
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    expect(await new ModelCatalogService().available()).toEqual([CHAT_MODEL]);
  });
});
