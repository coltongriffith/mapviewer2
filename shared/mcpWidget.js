// The in-chat card for preview and improve results (MCP Apps view; ChatGPT's
// window.openai bridge as a fallback). It shows the map's review and two
// buttons: open the map, and "Improve this map", which asks the assistant to
// run the improve flow (research, then improve_exploration_map).
export const MAP_CARD_URI = 'ui://explorationmaps/map-card.html';
export const MAP_CARD_MIME = 'text/html;profile=mcp-app';

export const MAP_CARD_META = {
  ui: { resourceUri: MAP_CARD_URI },
  'openai/outputTemplate': MAP_CARD_URI,
  'openai/widgetAccessible': true,
};

export const MAP_CARD_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--ink:#15202b;--mut:#5b6570;--line:#dfe3e6;--acc:#0f4c55;--bg:#fff}
@media (prefers-color-scheme:dark){:root{--ink:#e8ecef;--mut:#9aa5ae;--line:#2c3439;--acc:#5fb3bb;--bg:#161b1f}}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg)}
.card{padding:14px 16px;border:1px solid var(--line);border-radius:12px}
.k{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--acc);font-weight:600}
h1{font-size:17px;margin:2px 0 2px}.sub{color:var(--mut);font-size:13px}
.row{display:flex;gap:14px;align-items:center;margin:12px 0 8px}
.score{width:54px;height:54px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:16px;border:4px solid var(--acc)}
ul{margin:0;padding-left:18px;color:var(--mut);font-size:13px}li{margin:2px 0}
.btns{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
button{font:inherit;font-weight:600;padding:8px 14px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--ink);cursor:pointer}
button.primary{background:var(--acc);border-color:var(--acc);color:#fff}button:disabled{opacity:.6;cursor:default}
.msg{font-size:12px;color:var(--mut);margin-top:8px;min-height:1em}
</style></head><body>
<div class="card" id="card" hidden>
  <div class="k">ExplorationMaps</div>
  <h1 id="title"></h1><div class="sub" id="sub"></div>
  <div class="row"><div class="score" id="score"></div><div><b id="verdict"></b><ul id="fix"></ul></div></div>
  <div class="btns"><button class="primary" id="improve">Improve this map</button><button id="open">Open map</button></div>
  <div class="msg" id="msg"></div>
</div>
<script>
(() => {
  const $ = (id) => document.getElementById(id);
  let data = null, nextId = 1;
  const pending = new Map();
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++; pending.set(id, { resolve, reject });
    parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout')); } }, 15000);
  });
  const notify = (method, params) => parent.postMessage({ jsonrpc: '2.0', method, params }, '*');
  function render(result) {
    const d = result && (result.structuredContent || result);
    if (!d || !(d.share_url || d.map)) return;
    data = d;
    const r = d.review || {};
    $('title').textContent = d.title || 'Your map';
    $('sub').textContent = [d.claims_found_primary != null ? d.claims_found_primary + ' claims' : null, d.source].filter(Boolean).join(' · ');
    $('score').textContent = r.score != null ? r.score.toFixed(1) : '–';
    const before = d.score_before != null ? 'Improved from ' + d.score_before.toFixed(1) + '. ' : '';
    const todo = (r.to_fix || []).slice(0, 3);
    $('verdict').textContent = before + (todo.length ? 'Could be better:' : 'Meets the house standard.');
    $('fix').replaceChildren(...todo.map((c) => { const li = document.createElement('li'); li.textContent = c.hint; return li; }));
    $('improve').hidden = !todo.length;
    $('card').hidden = false;
  }
  window.addEventListener('message', (e) => {
    const m = e.data; if (!m || m.jsonrpc !== '2.0') return;
    if (m.id != null && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(m.error) : p.resolve(m.result); return; }
    if (m.method === 'ui/notifications/tool-result') render(m.params);
  });
  $('improve').onclick = async () => {
    const url = data.share_url || data.map, text = 'Improve this map with ExplorationMaps (improve_exploration_map prompt): ' + url;
    $('improve').disabled = true; $('msg').textContent = 'Asking the assistant to research the company and rebuild the map…';
    try {
      if (window.openai?.sendFollowUpMessage) await window.openai.sendFollowUpMessage({ prompt: text });
      else await send('ui/message', { role: 'user', content: [{ type: 'text', text }] });
    } catch { $('msg').textContent = 'Type "improve this map" in the chat to continue.'; $('improve').disabled = false; }
  };
  $('open').onclick = async () => {
    const url = data.share_url || data.map;
    try { if (window.openai?.openExternal) window.openai.openExternal({ href: url }); else await send('ui/open-link', { url }); }
    catch { window.open(url, '_blank', 'noopener'); }
  };
  if (window.openai?.toolOutput) render(window.openai.toolOutput);
  window.addEventListener('openai:set_globals', () => window.openai?.toolOutput && render(window.openai.toolOutput));
  if (!window.openai) send('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'ExplorationMaps map card', version: '1.0.0' }, appCapabilities: {} })
    .then(() => notify('ui/notifications/initialized', {})).catch(() => {});
})();
</script></body></html>`;
