// Usage: VAPI_PRIVATE_KEY=... node install.mjs client.json [--live]   (dry run unless --live)
// client.json may carry `businessInfoDir` (VAL-1330 shared source, Eric 2026-12-09): a directory of
// .md files that BOTH the chatbot (its `docsDir`) and this installer read — one source per client.
// When present, install.mjs uploads each file to Vapi (POST /file) and fills the knowledge tool's
// fileIds with the returned ids; the hand-pasted CLIENT_KB_FILE_ID config value is only the
// fallback for a client who uploaded their files by hand. With no businessInfoDir, nothing changes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('./vapi-export/', import.meta.url));
const load = (f) => fs.readFileSync(dir + f, 'utf8');
const TOOLS = ['GOOGLE_CALENDAR_AVAILABILITY', 'GOOGLE_CALENDAR_EVENT_CREATE', 'KNOWLEDGE_QUERY'];
const fill = (text, cfg) => {
  const missing = [...new Set(text.match(/<CLIENT_[A-Z0-9_]+>/g) || [])].filter((p) => !cfg[p.slice(1, -1)]);
  if (missing.length) throw new Error('config missing: ' + missing.join(', '));
  return text.replace(/<(CLIENT_[A-Z0-9_]+)>/g, (_, k) => cfg[k]);
};

// The shared business-info source: read the directory, keep the .md files in sorted order, and
// fail by NAME when it is missing or holds nothing to upload — never guess, never silently empty.
function readBusinessInfo(bizDir) {
  if (!bizDir) return null;
  let entries;
  try {
    entries = fs.readdirSync(bizDir, { withFileTypes: true });
  } catch {
    throw new Error(`businessInfoDir ${bizDir}: directory not found — the shared business-info source (VAL-1330) must be a directory of .md files`);
  }
  const names = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md')).map((e) => e.name).sort();
  if (names.length === 0) {
    throw new Error(`businessInfoDir ${bizDir}: no .md files — the shared business-info source (VAL-1330) must be a directory of .md files`);
  }
  return names.map((name) => ({ name, text: fs.readFileSync(path.join(bizDir, name), 'utf8') }));
}

// Upload each file to Vapi's /file and collect the ids. VERIFIED 2026-12-09 against a live key
// (Kira-prime ran it, the key is in the vault; result on kira-infra #958): /file 200 — Vapi sets
// the purpose itself, no purpose field needed — and the --live install put the 5 uploaded files in
// the knowledge tool. Test assistant, tools and files deleted after. The shape stays one place:
// if Vapi's API ever changes, change it HERE and nowhere else.
async function uploadBusinessInfo(files, key, fetch) {
  const ids = [];
  for (const f of files) {
    const form = new FormData();
    form.append('file', new Blob([f.text], { type: 'text/markdown' }), f.name);
    const res = await fetch('https://api.vapi.ai/file', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    if (!res.ok) throw new Error(`/file upload failed for ${f.name}: HTTP ${res.status}`);
    ids.push((await res.json()).id);
  }
  return ids;
}

export async function install({ config, live, key, fetch = globalThis.fetch }) {
  const bizFiles = readBusinessInfo(config.businessInfoDir); // throws by name; null when absent
  const reqs = [...TOOLS.map((t) => ({ path: '/tool', text: load(`tool-${t.toLowerCase().replace(/_/g, '-')}.json`), tool: t })),
    { path: '/assistant', text: load('assistant.json') }];
  // With a business-info directory the knowledge tool's fileIds array is REPLACED, not string-
  // filled: N files need N slots and the export carries one placeholder as a marker. Dry run gets
  // obviously synthetic ids (no network); live gets the ids the uploads returned.
  if (bizFiles) {
    const kbIdx = reqs.findIndex((r) => r.tool === 'KNOWLEDGE_QUERY');
    const ids = live
      ? await uploadBusinessInfo(bizFiles, key, fetch)
      : bizFiles.map((_, i) => `dryrun-kb-file-${i + 1}`);
    const tool = JSON.parse(reqs[kbIdx].text);
    tool.knowledgeBases[0].fileIds = ids;
    reqs[kbIdx].text = JSON.stringify(tool, null, 2);
  }
  reqs.forEach((r) => (r.text = r.tool ? fill(r.text, config) : r.text)); // assistant filled after tool ids exist
  if (!live) { fill(reqs[3].text.replace(/<TOOL_ID_[A-Z_]+>/g, 'x'), config); return reqs.map((r) => ({ POST: r.path, body: JSON.parse(r.text) })); }
  const post = async (path, body) => {
    const res = await fetch('https://api.vapi.ai' + path, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body });
    if (!res.ok) throw new Error(`${path} failed: ${res.status}`);
    return (await res.json()).id;
  };
  fill(reqs[3].text.replace(/<TOOL_ID_[A-Z_]+>/g, 'x'), config); // validate before any request
  let asst = reqs[3].text;
  for (const r of reqs.slice(0, 3)) asst = asst.replace(`<TOOL_ID_${r.tool}>`, await post(r.path, r.text));
  console.log('assistant id:', await post('/assistant', fill(asst, config)));
  return [];
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const live = process.argv.includes('--live');
  const out = await install({ config: JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), live, key: process.env.VAPI_PRIVATE_KEY });
  if (!live) console.log(JSON.stringify(out, null, 2));
}
