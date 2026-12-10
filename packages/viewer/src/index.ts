export function renderViewerHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ai-mem — Cross-Harness Memory Viewer</title>
  <style>
    :root {
      --bg: #0b0e14;
      --panel: #121722;
      --panel-2: #171e2d;
      --border: #252f45;
      --text: #e6ecf5;
      --muted: #8b98b1;
      --claude: #e07a5f;
      --codex: #10b981;
      --agy: #6366f1;
      --pi: #f59e0b;
      --accent: #38bdf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 14px 24px;
      background: rgba(11, 14, 20, 0.92);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--codex); box-shadow: 0 0 10px var(--codex); }
    .stats { display: flex; gap: 12px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
    .stat-pill { background: var(--panel); border: 1px solid var(--border); padding: 4px 10px; border-radius: 999px; }
    .stat-pill.update-pill { background: rgba(245, 158, 11, 0.16); color: #fcd34d; border-color: rgba(245, 158, 11, 0.45); text-decoration: none; font-weight: 600; }
    .stat-pill.update-pill:hover { background: rgba(245, 158, 11, 0.28); }
    main {
      max-width: 1240px;
      margin: 0 auto;
      padding: 20px 24px 48px;
      display: grid;
      grid-template-columns: 360px 1fr;
      gap: 20px;
    }
    @media (max-width: 920px) { main { grid-template-columns: 1fr; } }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
    }
    h2 {
      margin: 0 0 12px;
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
    }
    .handoff-item {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
      margin-bottom: 12px;
      font-size: 13px;
    }
    .handoff-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
    .branch { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--accent); }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      text-transform: lowercase;
    }
    .badge.claude-code { background: rgba(224, 122, 95, 0.16); color: var(--claude); border: 1px solid rgba(224, 122, 95, 0.35); }
    .badge.codex-cli { background: rgba(16, 185, 129, 0.16); color: var(--codex); border: 1px solid rgba(16, 185, 129, 0.35); }
    .badge.antigravity { background: rgba(99, 102, 241, 0.18); color: #a5b4fc; border: 1px solid rgba(99, 102, 241, 0.4); }
    .badge.pi { background: rgba(245, 158, 11, 0.18); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.4); }
    .badge.type { background: rgba(56, 189, 248, 0.12); color: var(--accent); border: 1px solid rgba(56, 189, 248, 0.28); }
    .toolbar { display: flex; gap: 8px; margin-bottom: 14px; flex-wrap: wrap; }
    input, select {
      background: var(--panel-2);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 8px 12px;
      border-radius: 8px;
      font-size: 13px;
    }
    input { flex: 1; min-width: 180px; }
    .obs {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 10px;
      cursor: pointer;
      transition: border-color 0.15s;
    }
    .obs:hover { border-color: var(--accent); }
    .obs-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
    .obs-id { font-family: ui-monospace, monospace; font-size: 12px; color: var(--muted); }
    .obs-title { font-weight: 600; font-size: 14px; }
    .obs-meta { font-size: 12px; color: var(--muted); margin-top: 4px; display: flex; gap: 10px; flex-wrap: wrap; }
    .obs-detail {
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      font-size: 13px;
      color: #cbd5e1;
      white-space: pre-wrap;
    }
    .files { font-family: ui-monospace, monospace; font-size: 11px; color: var(--muted); }
    .empty { color: var(--muted); font-size: 13px; padding: 12px 0; }
    ul { margin: 4px 0 6px 18px; padding: 0; }
    .btn {
      background: var(--panel-2);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 7px 12px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn:hover { border-color: var(--accent); color: var(--accent); }
    .btn-danger {
      background: transparent;
      border: 1px solid rgba(239, 68, 68, 0.35);
      color: #fca5a5;
      padding: 2px 8px;
      border-radius: 6px;
      font-size: 11px;
      cursor: pointer;
      margin-left: auto;
    }
    .btn-danger:hover { background: rgba(239, 68, 68, 0.16); }
    .save-panel {
      display: none;
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
      margin-bottom: 14px;
    }
    .save-panel.open { display: grid; gap: 8px; }
    textarea {
      background: var(--bg);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 8px 10px;
      border-radius: 8px;
      font-family: inherit;
      font-size: 13px;
      min-height: 70px;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand"><span class="dot" id="liveDot"></span> ai-mem <span style="color:var(--muted);font-weight:400;">Cross-Harness Memory (Hybrid Vector + FTS5)</span></div>
    <div class="stats" id="statsBar">Loading...</div>
  </header>
  <main>
    <section class="card">
      <h2>Live Handoff Cards</h2>
      <div id="handoffs" class="empty">No active handoffs yet.</div>
    </section>
    <section class="card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <h2 style="margin:0;">Unified Memory Stream</h2>
        <button class="btn" id="toggleSaveBtn">+ Quick Save</button>
      </div>
      <div class="save-panel" id="savePanel">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input id="saveTitle" type="text" placeholder="Concise title (e.g., Switched auth to RS256)" />
          <select id="saveType">
            <option value="decision">decision</option>
            <option value="bugfix">bugfix</option>
            <option value="gotcha">gotcha</option>
            <option value="convention">convention</option>
            <option value="note">note</option>
          </select>
          <select id="saveHarness">
            <option value="antigravity">antigravity</option>
            <option value="claude-code">claude-code</option>
            <option value="codex-cli">codex-cli</option>
            <option value="pi">pi</option>
          </select>
        </div>
        <textarea id="saveNarrative" placeholder="Context, rationale, and outcome..."></textarea>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="btn" id="submitSaveBtn">Save Memory</button>
        </div>
      </div>
      <div class="toolbar">
        <input id="searchInput" type="search" placeholder="Hybrid semantic + keyword search across Claude, Codex, Antigravity & Pi..." />
        <select id="harnessFilter">
          <option value="">All harnesses</option>
          <option value="claude-code">claude-code</option>
          <option value="codex-cli">codex-cli</option>
          <option value="antigravity">antigravity</option>
          <option value="pi">pi</option>
        </select>
        <select id="typeFilter">
          <option value="">All types</option>
          <option value="decision">decision</option>
          <option value="bugfix">bugfix</option>
          <option value="refactor">refactor</option>
          <option value="discovery">discovery</option>
          <option value="gotcha">gotcha</option>
          <option value="convention">convention</option>
          <option value="handoff">handoff</option>
          <option value="note">note</option>
        </select>
      </div>
      <div id="observations" class="empty">No observations recorded yet.</div>
    </section>
  </main>
  <script>
    const expanded = new Map();
    const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

    async function loadStats() {
      const res = await fetch('/api/stats');
      const s = await res.json();
      const updateBadge = (s.update && s.update.available && s.update.latestVersion)
        ? '<a class="stat-pill update-pill" href="' + esc(s.update.releaseUrl || '#') + '" target="_blank" rel="noreferrer" title="Run: ai-mem update">⬆ Update v' + esc(s.update.latestVersion) + '</a>'
        : '';
      document.getElementById('statsBar').innerHTML =
        updateBadge +
        '<span class="stat-pill">Projects: ' + s.projects + '</span>' +
        '<span class="stat-pill">Observations: ' + s.observations + '</span>' +
        '<span class="stat-pill">Handoffs: ' + s.handoffs + '</span>' +
        '<span class="stat-pill">Claude: ' + (s.byHarness['claude-code'] || 0) + '</span>' +
        '<span class="stat-pill">Codex: ' + (s.byHarness['codex-cli'] || 0) + '</span>' +
        '<span class="stat-pill">Antigravity: ' + (s.byHarness['antigravity'] || 0) + '</span>' +
        '<span class="stat-pill">Pi: ' + (s.byHarness['pi'] || 0) + '</span>';
    }

    async function loadHandoffs() {
      const res = await fetch('/api/handoffs');
      const items = await res.json();
      const el = document.getElementById('handoffs');
      if (!items.length) { el.innerHTML = '<div class="empty">No active handoffs yet.</div>'; return; }
      el.innerHTML = items.map((h) =>
        '<div class="handoff-item">' +
          '<div class="handoff-header">' +
            '<span class="branch">' + esc(h.gitBranch) + '</span>' +
            '<span class="badge ' + esc(h.lastHarness) + '">' + esc(h.lastHarness) + '</span>' +
          '</div>' +
          '<div><strong>Goal:</strong> ' + esc(h.goal) + '</div>' +
          (h.completed.length ? '<div><strong>Done:</strong><ul>' + h.completed.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul></div>' : '') +
          (h.blockers.length ? '<div style="color:#fca5a5;"><strong>Blockers:</strong><ul>' + h.blockers.map(b => '<li>' + esc(b) + '</li>').join('') + '</ul></div>' : '') +
          (h.decisions.length ? '<div><strong>Decisions:</strong><ul>' + h.decisions.map(d => '<li>' + esc(d) + '</li>').join('') + '</ul></div>' : '') +
          (h.touchedFiles.length ? '<div class="files">Files: ' + esc(h.touchedFiles.join(', ')) + '</div>' : '') +
        '</div>'
      ).join('');
    }

    async function loadObservations() {
      const q = document.getElementById('searchInput').value.trim();
      const harness = document.getElementById('harnessFilter').value;
      const type = document.getElementById('typeFilter').value;
      const params = new URLSearchParams({ limit: '50' });
      if (q) params.set('q', q);
      if (harness) params.set('harness', harness);
      if (type) params.set('type', type);
      const res = await fetch('/api/search?' + params.toString());
      const items = await res.json();
      const el = document.getElementById('observations');
      if (!items.length) { el.innerHTML = '<div class="empty">No matching observations.</div>'; return; }
      el.innerHTML = items.map((o) => {
        const detail = expanded.get(o.id);
        return '<div class="obs" data-id="' + o.id + '">' +
          '<div class="obs-top">' +
            '<span class="obs-id">#' + o.id + '</span>' +
            '<span class="badge ' + esc(o.harness) + '">' + esc(o.harness) + '</span>' +
            '<span class="badge type">' + esc(o.type) + '</span>' +
            '<span class="branch">' + esc(o.gitBranch) + '</span>' +
            '<button class="btn-danger" data-del="' + o.id + '">Delete</button>' +
          '</div>' +
          '<div class="obs-title">' + esc(o.title) + '</div>' +
          '<div class="obs-meta">' +
            '<span>' + new Date(o.createdAt).toLocaleString() + '</span>' +
            '<span>~' + o.tokenCount + ' tokens</span>' +
            (o.files.length ? '<span class="files">' + esc(o.files.slice(0, 4).join(', ')) + '</span>' : '') +
          '</div>' +
          (detail ? '<div class="obs-detail">' + esc(detail.narrative) + (detail.facts.length ? '\\n\\nFacts:\\n- ' + detail.facts.map(esc).join('\\n- ') : '') + '</div>' : '') +
        '</div>';
      }).join('');

      for (const delBtn of el.querySelectorAll('[data-del]')) {
        delBtn.onclick = async (ev) => {
          ev.stopPropagation();
          const id = Number(delBtn.getAttribute('data-del'));
          await fetch('/api/observations/' + id, { method: 'DELETE' });
          expanded.delete(id);
          await refreshAll();
        };
      }

      for (const node of el.querySelectorAll('.obs')) {
        node.onclick = async () => {
          const id = Number(node.getAttribute('data-id'));
          if (expanded.has(id)) { expanded.delete(id); loadObservations(); return; }
          const r = await fetch('/api/observations?ids=' + id);
          const list = await r.json();
          if (list[0]) expanded.set(id, list[0]);
          loadObservations();
        };
      }
    }

    document.getElementById('toggleSaveBtn').onclick = () => {
      document.getElementById('savePanel').classList.toggle('open');
    };
    document.getElementById('submitSaveBtn').onclick = async () => {
      const title = document.getElementById('saveTitle').value.trim();
      const narrative = document.getElementById('saveNarrative').value.trim();
      if (!title || !narrative) return;
      await fetch('/api/observations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          narrative,
          type: document.getElementById('saveType').value,
          harness: document.getElementById('saveHarness').value,
        }),
      });
      document.getElementById('saveTitle').value = '';
      document.getElementById('saveNarrative').value = '';
      document.getElementById('savePanel').classList.remove('open');
      await refreshAll();
    };

    async function refreshAll() {
      await Promise.all([loadStats(), loadHandoffs(), loadObservations()]);
    }

    let searchTimer;
    document.getElementById('searchInput').oninput = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadObservations, 150);
    };
    document.getElementById('harnessFilter').onchange = loadObservations;
    document.getElementById('typeFilter').onchange = loadObservations;

    const es = new EventSource('/api/stream');
    es.onmessage = () => refreshAll();
    es.onerror = () => { document.getElementById('liveDot').style.background = '#f59e0b'; };
    es.onopen = () => { document.getElementById('liveDot').style.background = '#10b981'; };

    refreshAll();
  </script>
</body>
</html>`;
}
