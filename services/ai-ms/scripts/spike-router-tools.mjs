// Spike descartável (feature 010, T006): o 9Router suporta `tools` e `stream:true` com AI_CHAT_MODEL?
// Uso: (cd services/ai-ms && set -a && . ./.env && set +a && node scripts/spike-router-tools.mjs)
// Imprime só resultado/diagnóstico — nunca a chave.
const base = process.env.AI_ROUTER_URL;
const key = process.env.AI_ROUTER_API_KEY;
const model = process.env.AI_CHAT_MODEL ?? 'gemini/gemini-3.5-flash-lite';
if (!base || !key) { console.error('AI_ROUTER_URL/AI_ROUTER_API_KEY ausentes'); process.exit(2); }

const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
const tools = [{
  type: 'function',
  function: {
    name: 'get_spending_summary',
    description: 'Totais de gastos por categoria no período',
    parameters: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] },
  },
}];
const messages = [{ role: 'user', content: 'Quanto gastei em novembro de 2026? Use a ferramenta.' }];

async function toolsCall() {
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST', headers,
    body: JSON.stringify({ model, messages, tools, tool_choice: 'auto', stream: false, max_tokens: 200 }),
  });
  const body = await res.json().catch(() => ({}));
  const calls = body?.choices?.[0]?.message?.tool_calls;
  return { status: res.status, toolCalls: Array.isArray(calls) ? calls.length : 0, name: calls?.[0]?.function?.name };
}

async function streamCall() {
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST', headers,
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Diga "ok" em uma palavra.' }], stream: true, stream_options: { include_usage: true }, max_tokens: 20 }),
  });
  const decoder = new TextDecoder();
  let chunks = 0, sawDone = false, sawUsage = false;
  for await (const part of res.body) {
    const text = decoder.decode(part, { stream: true });
    for (const line of text.split('\n')) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') { sawDone = true; continue; }
      chunks++;
      if (data.includes('"usage"')) sawUsage = true;
    }
  }
  return { status: res.status, sseDataChunks: chunks, sawDone, sawUsage };
}

console.log('model:', model);
try { console.log('tools   :', await toolsCall()); } catch (e) { console.log('tools   : ERRO', e.message); }
try { console.log('stream  :', await streamCall()); } catch (e) { console.log('stream  : ERRO', e.message); }
