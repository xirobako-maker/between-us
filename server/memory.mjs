// His memory in Ombre, reached by the server over MCP (Streamable HTTP) on his behalf.
// agy only offers MCP tools lazily in headless runs (read the schema file, then call_mcp_tool), which a
// custom agent without file access cannot use. So the server recalls for him before a turn and keeps what
// he chose to keep (the `keep` field of his reply) after it.
const PROTOCOL = '2025-06-18';

// Ombre's answers carry markers meant for tools ([bucket_id:…], [权重:…], 👣 Footprint lines, ↳ relation hints
// such as 「↳ 同一事件 → a12be08e09a0」「↳ 另有 4 条 relation」, section rules). He gets the memories themselves. Empty-pool and no-match notices become nothing.
// Ombre's searches also return memories that were deleted to its archive, marked as such (with a
// hint on how to restore them). Deleted is deleted for him: those entries are dropped whole, before
// the markers that would say so are stripped.
const ARCHIVED = /已删除到档案|已退出日常记忆|restore\s*=\s*True/;

export function tidyMemories(text) {
  const raw = String(text || '');
  if (/记忆池现在是空的|^没有匹配到|^no (matching )?(memories|results)/im.test(raw) && !/\[bucket_id:/.test(raw)) return '';
  return raw
    .split(/^---+\s*$/m)
    .filter(entry => !ARCHIVED.test(entry))
    .join('\n---\n')
    .split('\n')
    .filter(line => !/^\s*(=== .* ===|👣|↳|---+\s*$)/.test(line))
    .map(line => line.replace(/^(\s*\[[^\]\n]{1,40}\]\s*)+/, '').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// What surfaces and what a search finds often overlap (12/27: five of sixteen memories came twice). Each memory
// once, in the order first met; a copy cut short by the length limit (ending in …) counts as the same memory.
export function mergeMemories(...texts) {
  const kept = [];
  const bare = entry => entry.replace(/\n…$/, '').trim();
  for (const text of texts) {
    for (const entry of String(text || '').split(/\n\s*\n/).map(e => e.trim()).filter(Boolean)) {
      const b = bare(entry);
      const i = kept.findIndex(k => { const kb = bare(k); return kb.startsWith(b) || b.startsWith(kb); });
      if (i < 0) kept.push(entry);
      else if (b.length > bare(kept[i]).length) kept[i] = entry; // the whole one over a cut copy
    }
  }
  return kept.join('\n\n');
}

export function createMemory(config, { fetchImpl = fetch, log = console } = {}) {
  const enabled = Boolean(config.ombreUrl && config.ombreToken);
  const endpoint = `${config.ombreUrl}/mcp`;
  let session = null, nextId = 1;

  async function post(body, sid) {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.ombreToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': PROTOCOL,
        ...(sid ? { 'mcp-session-id': sid } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    if (!res.ok) {
      const error = new Error(`Ombre answered ${res.status}`);
      error.status = res.status;
      throw error;
    }
    let data = null;
    if (text.trim().startsWith('{')) data = JSON.parse(text);
    else for (const line of text.split('\n')) if (line.startsWith('data:')) { data = JSON.parse(line.slice(5)); break; }
    return { data, sid: res.headers.get('mcp-session-id') };
  }

  async function open() {
    const { sid, data } = await post({ jsonrpc: '2.0', id: nextId++, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'between-us', version: '1' } } });
    if (data?.error) throw new Error(`Ombre: ${data.error.message}`);
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, sid);
    session = sid;
  }

  async function call(name, args = {}, retry = true) {
    if (!enabled) throw new Error('memory not configured');
    if (!session) await open();
    try {
      const { data } = await post({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }, session);
      if (data?.error) throw new Error(`Ombre ${name}: ${data.error.message}`);
      const text = (data?.result?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
      if (data?.result?.isError) throw new Error(`Ombre ${name}: ${text.slice(0, 200)}`);
      return text;
    } catch (error) {
      // A restarted Ombre forgets sessions: open a new one once.
      if (retry && (error.status === 404 || error.status === 400)) { session = null; return call(name, args, false); }
      throw error;
    }
  }

  const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}\n…` : text);

  return {
    enabled,
    call,
    // What comes back to him about this moment. Empty string when nothing matches or Ombre is down.
    async recall(query, { max = 5, chars = 3000 } = {}) {
      const q = String(query || '').trim().slice(0, 500);
      if (!enabled || !q) return '';
      try {
        return clip(tidyMemories(await call('breath_search', { query: q, max_results: max })), chars);
      } catch (error) { log.warn?.(`[memory] recall failed: ${error.message}`); return ''; }
    },
    // What surfaces on its own: the start of a new stretch of conversation.
    async surface({ chars = 3000 } = {}) {
      if (!enabled) return '';
      try { return clip(tidyMemories(await call('breath')), chars); } catch (error) { log.warn?.(`[memory] surface failed: ${error.message}`); return ''; }
    },
    // What he chose to keep, saved word for word, after the day it was kept (search results carry no dates).
    async keep(items = [], day = '') {
      const saved = [];
      for (const item of items) {
        try {
          await call('hold', { content: day ? `（${day}）${item.content}` : item.content, ...(item.title ? { title: item.title } : {}) });
          saved.push(item);
        } catch (error) { log.warn?.(`[memory] keep failed: ${error.message}`); }
      }
      if (saved.length) log.info?.(`[memory] kept ${saved.length}`);
      return saved;
    },
  };
}
