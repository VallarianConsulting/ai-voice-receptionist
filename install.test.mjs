import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { install } from './install.mjs';

const cfg = { CLIENT_MAKE_WEBHOOK_URL: 'https://hook.example/x', CLIENT_CALENDAR_ID: 'cal@example', CLIENT_KB_FILE_ID_1: 'file-1' };
const stub = () => { const calls = []; let n = 0;
  const fetch = async (url, o) => {
    // a multipart body (the /file upload) is a FormData, not a JSON string: keep it as-is so a test
    // can read the uploaded file back; JSON bodies are parsed as before.
    calls.push({ url, method: o.method, body: typeof o.body === 'string' ? JSON.parse(o.body) : o.body, auth: o.headers.Authorization });
    return { ok: true, status: 201, json: async () => ({ id: 'id-' + (++n) }) }; };
  return { calls, fetch }; };
// a throwaway business-info directory: the one source both products read (VAL-1330 shared-source design)
const bizdir = (files = { 'about.md': '# About\n', 'faq.md': '# FAQ\n' }) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bizinfo-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(d, name), text);
  return d; };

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

// ---- the shared business-info source (VAL-1330, Eric 2026-12-09): the SAME directory both the
// chatbot (docsDir) and the receptionist read. The receptionist side uploads it to Vapi instead of
// a hand-pasted file id. Red-first: these failed against install.mjs as exported (#922). ----

test('businessInfoDir dry run: no requests, the plan names every md file with a synthetic id', async () => {
  const dir = bizdir();
  const s = stub();
  const plan = await install({ config: { ...cfg, businessInfoDir: dir }, live: false, key: 'K', fetch: s.fetch });
  assert.equal(s.calls.length, 0);
  const kbTool = plan.find((r) => r.body.function?.name === 'vallarian_knowledge');
  assert.ok(kbTool, 'the plan must carry the knowledge tool');
  const ids = kbTool.body.knowledgeBases[0].fileIds;
  assert.equal(ids.length, 2, 'one synthetic id per md file, in sorted order');
  assert.ok(ids.every((i) => String(i).includes('dryrun')), 'dry-run ids are obviously synthetic, never real-looking');
});

test('businessInfoDir live: every md is POSTed to /file and the tool carries the returned ids', async () => {
  const dir = bizdir();
  const s = stub();
  await install({ config: { ...cfg, businessInfoDir: dir }, live: true, key: 'K', fetch: s.fetch });
  const uploads = s.calls.filter((c) => c.url.endsWith('/file'));
  assert.equal(uploads.length, 2, 'one upload per md file');
  for (const up of uploads) {
    assert.ok(up.body instanceof FormData, 'the upload is multipart (FormData), not JSON');
    const f = up.body.get('file');
    assert.ok(f && typeof f.text === 'function', 'a file part is present');
    assert.ok(['about.md', 'faq.md'].includes(f.name), 'the part carries the real file name');
  }
  // the first two ids come back from the uploads and land in the knowledge tool's fileIds
  const kbTool = s.calls.find((c) => c.url.endsWith('/tool') && c.body.function?.name === 'vallarian_knowledge');
  assert.deepEqual(kbTool.body.knowledgeBases[0].fileIds, ['id-1', 'id-2']);
  const rest = s.calls.map((c) => c.url.split('/').pop());
  assert.deepEqual(rest, ['file', 'file', 'tool', 'tool', 'tool', 'assistant'], 'uploads first, then tools, then the assistant');
  assert.ok(!JSON.stringify(s.calls.filter((c) => typeof c.body === 'object' && !(c.body instanceof FormData))).includes('<CLIENT_KB_FILE_ID'),
    'no KB placeholder survives');
});

test('businessInfoDir that is missing or holds no md: a named error before any request', async () => {
  const s = stub();
  await assert.rejects(
    install({ config: { ...cfg, businessInfoDir: path.join(os.tmpdir(), 'no-such-bizinfo-dir') }, live: true, key: 'K', fetch: s.fetch }),
    /businessInfoDir/,
  );
  const empty = bizdir({ 'notes.txt': 'not markdown\n' });
  await assert.rejects(install({ config: { ...cfg, businessInfoDir: empty }, live: true, key: 'K', fetch: s.fetch }), /businessInfoDir/);
  assert.equal(s.calls.length, 0, 'the error lands before the first request');
});

test('legacy path untouched: with no businessInfoDir the config-supplied file id is used', async () => {
  const s = stub();
  await install({ config: cfg, live: true, key: 'K', fetch: s.fetch });
  assert.equal(s.calls.filter((c) => c.url.endsWith('/file')).length, 0, 'no uploads on the legacy path');
  const kbTool = s.calls.find((c) => c.url.endsWith('/tool') && c.body.function?.name === 'vallarian_knowledge');
  assert.deepEqual(kbTool.body.knowledgeBases[0].fileIds, ['file-1'], 'the config-supplied id survives verbatim');
});

// The shared rule (VAL-1330, kira-infra spec "Shared business-info source"): the canonical
// not-sure line is the chatbot's NOT_SURE_TEXT (the ask-your-business package's server/answer.ts).
// The export's system prompt must carry it VERBATIM, so a per-client rewrite that drops it goes red
// here. Kira-prime 2026-12-09: "Align the export prompt's wording to the same line (prompt text only,
// plus your pin test)." Red-first: this failed against the export as merged in #922.
test('the shared rule is pinned: the export prompt carries NOT_SURE_TEXT verbatim', () => {
  const a = JSON.parse(fs.readFileSync(new URL('./vapi-export/assistant.json', import.meta.url), 'utf8'));
  const content = a.model.messages[0].content;
  assert.ok(
    content.includes("I'm not sure. Want me to pass this to the team?"),
    'the export prompt must carry the canonical not-sure line verbatim (NOT_SURE_TEXT is canonical; spec: shared business-info source)',
  );
  assert.ok(content.includes('discovery call'), 'the voice-context human path (discovery call) stays');
  assert.ok(content.includes('Never invent facts'), 'the never-invent clause stays');
});
