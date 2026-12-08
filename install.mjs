// Usage: VAPI_PRIVATE_KEY=... node install.mjs client.json [--live]   (dry run unless --live)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('./vapi-export/', import.meta.url));
const load = (f) => fs.readFileSync(dir + f, 'utf8');
const TOOLS = ['GOOGLE_CALENDAR_AVAILABILITY', 'GOOGLE_CALENDAR_EVENT_CREATE', 'KNOWLEDGE_QUERY'];
const fill = (text, cfg) => {
  const missing = [...new Set(text.match(/<CLIENT_[A-Z0-9_]+>/g) || [])].filter((p) => !cfg[p.slice(1, -1)]);
  if (missing.length) throw new Error('config missing: ' + missing.join(', '));
  return text.replace(/<(CLIENT_[A-Z0-9_]+)>/g, (_, k) => cfg[k]);
};
export async function install({ config, live, key, fetch = globalThis.fetch }) {
  const reqs = [...TOOLS.map((t) => ({ path: '/tool', text: load(`tool-${t.toLowerCase().replace(/_/g, '-')}.json`), tool: t })),
    { path: '/assistant', text: load('assistant.json') }];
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
