import test from 'node:test';
import assert from 'node:assert/strict';
import { install } from './install.mjs';

const cfg = { CLIENT_MAKE_WEBHOOK_URL: 'https://hook.example/x', CLIENT_CALENDAR_ID: 'cal@example', CLIENT_KB_FILE_ID_1: 'file-1' };
const stub = () => { const calls = []; let n = 0;
  const fetch = async (url, o) => { calls.push({ url, method: o.method, body: JSON.parse(o.body), auth: o.headers.Authorization });
    return { ok: true, status: 201, json: async () => ({ id: 'id-' + (++n) }) }; };
  return { calls, fetch }; };

test('dry run makes no requests and returns the plan', async () => {
  const s = stub(); const plan = await install({ config: cfg, live: false, key: 'K', fetch: s.fetch });
  assert.equal(s.calls.length, 0); assert.equal(plan.length, 4);
});
test('live creates 3 tools then the assistant with real tool ids and filled placeholders', async () => {
  const s = stub(); await install({ config: cfg, live: true, key: 'K', fetch: s.fetch });
  assert.deepEqual(s.calls.map(c => c.url.split('/').pop()), ['tool', 'tool', 'tool', 'assistant']);
  const a = s.calls[3].body; assert.equal(a.server.url, cfg.CLIENT_MAKE_WEBHOOK_URL);
  assert.deepEqual(a.model.toolIds, ['id-1', 'id-2', 'id-3']);
  assert.ok(!JSON.stringify(s.calls).includes('<CLIENT_'));
  assert.equal(s.calls[0].auth, 'Bearer K');
});
test('missing placeholder value throws before any request', async () => {
  const s = stub(); await assert.rejects(install({ config: {}, live: true, key: 'K', fetch: s.fetch }), /CLIENT_/);
  assert.equal(s.calls.length, 0);
});
