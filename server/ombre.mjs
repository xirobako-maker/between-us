// Read-only view of his Ombre memories for the 02 page. Only GET requests after the dashboard login;
// nothing here writes, archives or deletes. He keeps memories himself through the MCP tools.
const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export function createOmbreReader(config, fetchImpl = fetch) {
  const enabled = Boolean(config.ombreUrl && config.ombreDashboardPassword);
  let session = null; // {cookie, expiresAt}

  async function login(force = false) {
    if (!force && session && session.expiresAt > Date.now()) return session.cookie;
    const response = await fetchImpl(`${config.ombreUrl}/auth/login`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: config.ombreDashboardPassword }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Ombre login ${response.status}`);
    const raw = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie().join('; ') : response.headers.get('set-cookie') || '';
    const cookie = raw.match(/(?:^|[,;]\s*)(ombre_session=[^;,\s]+)/i)?.[1];
    if (!cookie) throw new Error('Ombre returned no session');
    session = { cookie, expiresAt: Date.now() + 25 * 60_000 };
    return cookie;
  }

  async function get(pathname, retry = true) {
    const cookie = await login();
    const response = await fetchImpl(`${config.ombreUrl}${pathname}`, {
      method: 'GET',
      headers: { Accept: 'application/json', Cookie: cookie },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 401 && retry) {
      session = null;
      return get(pathname, false);
    }
    if (!response.ok) throw new Error(`Ombre ${pathname.split('?')[0]} ${response.status}`);
    return response.json();
  }

  const text = value => (typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value));
  const shape = m => ({
    id: clean(m.id, 120),
    title: clean(m.metadata?.title || m.name || '', 200),
    text: clean(text(m.content_preview || m.display_content || m.content || m.metadata?.content_preview), 4000),
    domain: clean(text(m.domain ?? m.metadata?.domain), 80),
    created: clean(text(m.created ?? m.metadata?.created ?? m.last_active ?? m.metadata?.last_active), 40),
    pinned: Boolean(m.pinned || m.metadata?.pinned),
  });

  return {
    enabled,
    async list() {
      const result = await get('/api/buckets?sort=created_desc');
      return (Array.isArray(result) ? result : []).filter(m => m && typeof m === 'object').map(shape).slice(0, 500);
    },
  };
}
