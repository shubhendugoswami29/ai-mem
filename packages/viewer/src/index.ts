export function renderViewerHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ai-mem — Live Cross-Harness Memory Deck</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&display=swap"
    rel="stylesheet"
  />
  <style>
    :root {
      --paper: #f4f1ea;
      --paper-alt: #ece7dc;
      --surface: #fbf9f4;
      --ink: #141517;
      --ink-2: #3a3d45;
      --muted: #666a73;
      --rule: rgba(20, 21, 23, 0.12);
      --rule-strong: rgba(20, 21, 23, 0.24);
      --terminal: #12151b;
      --terminal-head: #191d26;
      --terminal-border: rgba(255, 255, 255, 0.1);
      --terminal-text: #e6ebf2;
      --terminal-muted: #8b95a7;

      /* Exact 4-harness signal palette from ai-mem-website */
      --claude: #d95d39;
      --codex: #0e9f6e;
      --agy: #1d4ed8;
      --pi: #d97706;
      --amber: #b45309;
      --danger: #b91c1c;

      --font-display: "Instrument Serif", Georgia, "Times New Roman", serif;
      --font-sans: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;

      --radius: 12px;
      --radius-sm: 7px;
      --shadow-card: 0 1px 0 rgba(20, 21, 23, 0.06), 0 18px 40px -22px rgba(20, 21, 23, 0.28);
      --shadow-deck: 0 -6px 24px -14px rgba(20, 21, 23, 0.18), 0 22px 46px -24px rgba(20, 21, 23, 0.32);
      --topbar-h: 64px;
      --deck-top: 96px;
    }

    *, *::before, *::after { box-sizing: border-box; }

    html {
      scroll-behavior: smooth;
      scroll-padding-top: 84px;
    }

    body {
      margin: 0;
      font-family: var(--font-sans);
      color: var(--ink);
      background-color: var(--paper);
      background-image:
        linear-gradient(to right, rgba(20, 21, 23, 0.04) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(20, 21, 23, 0.04) 1px, transparent 1px);
      background-size: 32px 32px;
      line-height: 1.58;
      -webkit-font-smoothing: antialiased;
      min-height: 100vh;
    }

    .paper-grain {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 999;
      opacity: 0.03;
      background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    }

    .container {
      max-width: 1240px;
      margin: 0 auto;
      padding: 0 24px;
    }

    /* Signal dots */
    .sig {
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .sig-claude, .dot-claude { background: var(--claude); }
    .sig-codex, .dot-codex { background: var(--codex); }
    .sig-agy, .dot-agy { background: var(--agy); }
    .sig-pi, .dot-pi { background: var(--pi); }

    /* Sticky Architectural Topbar */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 120;
      background: rgba(244, 241, 234, 0.9);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--rule);
    }

    .topbar-inner {
      min-height: var(--topbar-h);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-top: 8px;
      padding-bottom: 8px;
      flex-wrap: wrap;
    }

    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      text-decoration: none;
      color: var(--ink);
    }

    .brand-mark {
      display: inline-flex;
      gap: 4px;
      padding: 5px 7px;
      border: 1px solid var(--rule-strong);
      border-radius: 999px;
      background: var(--surface);
    }
    .brand-mark span {
      width: 7px;
      height: 7px;
      border-radius: 50%;
    }

    .brand-name {
      font-family: var(--font-mono);
      font-weight: 600;
      font-size: 15px;
      letter-spacing: -0.02em;
    }

    .brand-ver {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      border: 1px solid var(--rule);
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--surface);
    }

    .live-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.06em;
      color: #065f46;
      background: rgba(14, 159, 110, 0.12);
      border: 1px solid rgba(14, 159, 110, 0.35);
      padding: 2px 8px;
      border-radius: 999px;
    }

    .live-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--codex);
      box-shadow: 0 0 0 3px rgba(14, 159, 110, 0.22);
      animation: pulse 2s infinite;
    }
    .live-pill.offline {
      color: var(--amber);
      background: rgba(217, 119, 6, 0.14);
      border-color: rgba(217, 119, 6, 0.4);
    }
    .live-pill.offline .live-dot {
      background: var(--pi);
      animation: none;
    }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.45; }
    }

    .topbar-right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .stats-strip {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .stat-pill {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--ink-2);
      background: var(--surface);
      border: 1px solid var(--rule);
      padding: 4px 10px;
      border-radius: 999px;
    }

    .stat-pill.update-pill {
      background: rgba(217, 119, 6, 0.14);
      color: #92400e;
      border-color: rgba(217, 119, 6, 0.45);
      text-decoration: none;
      font-weight: 600;
    }
    .stat-pill.update-pill:hover {
      background: rgba(217, 119, 6, 0.24);
    }

    .btn-ink, .btn-outline {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      padding: 7px 13px;
      border-radius: var(--radius-sm);
      cursor: pointer;
      transition: transform 0.14s ease, background 0.14s ease, border-color 0.14s ease;
    }

    .btn-ink {
      background: var(--ink);
      color: var(--paper);
      border: 1px solid var(--ink);
    }
    .btn-ink:hover {
      background: #272a30;
      transform: translateY(-1px);
    }

    .btn-outline {
      background: var(--surface);
      color: var(--ink);
      border: 1px solid var(--rule-strong);
    }
    .btn-outline:hover {
      border-color: var(--ink);
      transform: translateY(-1px);
    }

    /* Editorial Intro + Controls Band */
    .control-band {
      border-bottom: 1px solid var(--rule);
      background: rgba(236, 231, 220, 0.52);
      padding: 28px 0 22px;
    }

    .hero-row {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 20px;
      flex-wrap: wrap;
      margin-bottom: 18px;
    }

    .eyebrow {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.08em;
      color: var(--claude);
      text-transform: uppercase;
      margin-bottom: 6px;
    }

    .page-title {
      font-family: var(--font-display);
      font-weight: 400;
      font-size: clamp(32px, 4vw, 48px);
      line-height: 1.02;
      letter-spacing: -0.02em;
      margin: 0;
    }
    .page-title em {
      font-style: italic;
      color: var(--claude);
    }

    .hero-hint {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .toolbar {
      display: grid;
      grid-template-columns: minmax(220px, 1.8fr) auto auto auto;
      gap: 10px;
      align-items: center;
    }
    .toolbar.home-mode {
      grid-template-columns: minmax(0, 560px);
    }
    @media (max-width: 860px) {
      .toolbar { grid-template-columns: 1fr 1fr; }
      .toolbar .search-wrap { grid-column: 1 / -1; }
    }

    .search-wrap {
      position: relative;
      display: flex;
      align-items: center;
    }

    .search-wrap svg {
      position: absolute;
      left: 12px;
      width: 15px;
      height: 15px;
      color: var(--muted);
      pointer-events: none;
    }

    input[type="search"],
    input[type="text"],
    select,
    textarea {
      font-family: var(--font-sans);
      font-size: 13.5px;
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--rule-strong);
      border-radius: var(--radius-sm);
      padding: 9px 12px;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    input[type="search"] {
      width: 100%;
      padding-left: 36px;
    }
    input:focus, select:focus, textarea:focus {
      border-color: var(--ink);
      box-shadow: 0 0 0 3px rgba(20, 21, 23, 0.08);
    }

    .mode-switch {
      display: inline-flex;
      width: fit-content;
      justify-self: start;
      background: var(--paper-alt);
      border: 1px solid var(--rule-strong);
      border-radius: var(--radius-sm);
      padding: 3px;
      gap: 2px;
    }
    .mode-btn {
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      color: var(--muted);
      background: transparent;
      border: none;
      border-radius: 5px;
      padding: 6px 11px;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .mode-btn.active {
      background: var(--ink);
      color: var(--paper);
    }

    /* Repository Jump Strip */
    .repo-strip {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 14px;
      overflow-x: auto;
      padding-bottom: 2px;
      scrollbar-width: none;
    }
    .repo-strip::-webkit-scrollbar { display: none; }

    .repo-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 500;
      color: var(--ink-2);
      background: var(--surface);
      border: 1px solid var(--rule-strong);
      border-radius: 999px;
      padding: 6px 13px;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.15s ease;
    }
    .repo-pill:hover {
      border-color: var(--ink);
      color: var(--ink);
    }
    .repo-pill.active {
      background: var(--ink);
      color: var(--paper);
      border-color: var(--ink);
    }
    .repo-pill-count {
      font-size: 10.5px;
      opacity: 0.72;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(20, 21, 23, 0.08);
    }
    .repo-pill.active .repo-pill-count {
      background: rgba(255, 255, 255, 0.16);
      opacity: 0.92;
    }
    .repo-pill-dots {
      display: inline-flex;
      gap: 3px;
      align-items: center;
    }

    /* Quick Save Drawer */
    .save-panel {
      display: none;
      margin-top: 16px;
      background: var(--surface);
      border: 1px solid var(--rule-strong);
      border-radius: var(--radius);
      padding: 18px;
      box-shadow: var(--shadow-card);
    }
    .save-panel.open {
      display: grid;
      gap: 12px;
    }
    .save-row {
      display: grid;
      grid-template-columns: minmax(180px, 1.5fr) 1fr auto auto;
      gap: 10px;
    }
    @media (max-width: 820px) {
      .save-row { grid-template-columns: 1fr 1fr; }
    }
    .save-panel textarea {
      min-height: 82px;
      resize: vertical;
      width: 100%;
    }
    .save-actions {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .save-note {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
    }

    /* Repository Directory Grid (Home Page) */
    .repo-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
      gap: 20px;
    }

    .repo-home-card {
      background: var(--surface);
      border: 1px solid var(--rule-strong);
      border-radius: 14px;
      box-shadow: var(--shadow-card);
      overflow: hidden;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      text-align: left;
      transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
    }
    .repo-home-card:hover {
      transform: translateY(-3px);
      border-color: var(--ink);
      box-shadow: var(--shadow-deck);
    }

    .repo-home-chrome {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 18px;
      background: var(--paper-alt);
      border-bottom: 1px solid var(--rule);
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      color: var(--muted);
      letter-spacing: 0.05em;
    }

    .repo-home-body {
      padding: 20px 20px 16px;
      display: grid;
      gap: 10px;
      flex: 1;
    }

    .repo-home-goal {
      margin: 0;
      font-size: 13.5px;
      color: var(--ink-2);
      background: var(--paper);
      border-left: 2px solid var(--claude);
      padding: 8px 11px;
      border-radius: 0 6px 6px 0;
      overflow-wrap: anywhere;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .repo-home-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 20px;
      border-top: 1px solid var(--rule);
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
    }

    .repo-open-cta {
      color: var(--ink);
      font-weight: 600;
    }
    .repo-home-card:hover .repo-open-cta {
      color: var(--claude);
    }

    .back-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 600;
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--rule-strong);
      border-radius: var(--radius-sm);
      padding: 6px 12px;
      cursor: pointer;
      margin-bottom: 12px;
      transition: all 0.14s ease;
    }
    .back-btn:hover {
      background: var(--ink);
      color: var(--paper);
      border-color: var(--ink);
    }

    /* Repository Deck Sections */
    main {
      padding: 36px 0 110px;
    }

    .repo-sections {
      display: grid;
      gap: 56px;
    }

    .repo-section {
      display: grid;
      grid-template-columns: 310px minmax(0, 1fr);
      gap: 36px;
      align-items: start;
      padding-bottom: 48px;
      border-bottom: 1px dashed var(--rule-strong);
    }
    .repo-section:last-child {
      border-bottom: none;
    }

    @media (max-width: 960px) {
      .repo-section {
        grid-template-columns: 1fr;
        gap: 20px;
      }
    }

    /* Sticky Repo Rail */
    .repo-rail {
      position: sticky;
      top: var(--deck-top);
      background: var(--surface);
      border: 1px solid var(--rule-strong);
      border-radius: var(--radius);
      padding: 20px;
      box-shadow: var(--shadow-card);
    }
    @media (max-width: 960px) {
      .repo-rail { position: static; }
    }

    .repo-index {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.08em;
      color: var(--claude);
      margin-bottom: 8px;
    }

    .repo-owner {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      margin: 0 0 2px;
      letter-spacing: -0.01em;
    }

    .repo-name {
      font-family: var(--font-display);
      font-weight: 400;
      font-size: 30px;
      line-height: 1.06;
      letter-spacing: -0.02em;
      margin: 0 0 6px;
      overflow-wrap: break-word;
    }

    .repo-path {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      margin: 0 0 14px;
      overflow-wrap: anywhere;
    }

    .repo-meta-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 16px;
    }

    .branch-chip {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--agy);
      background: rgba(29, 78, 216, 0.08);
      border: 1px solid rgba(29, 78, 216, 0.25);
      padding: 2px 8px;
      border-radius: 999px;
    }

    .harness-count-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--ink-2);
      background: var(--paper);
      border: 1px solid var(--rule);
      padding: 2px 8px;
      border-radius: 999px;
    }

    /* Deck Progress & Navigation in Rail */
    .deck-tracker {
      border-top: 1px solid var(--rule);
      padding-top: 14px;
      display: grid;
      gap: 10px;
    }

    .deck-tracker-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
    }

    .deck-counter {
      color: var(--ink);
      font-weight: 600;
    }

    .deck-dots {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }

    .deck-dot {
      width: 18px;
      height: 6px;
      border-radius: 999px;
      border: none;
      padding: 0;
      background: rgba(20, 21, 23, 0.14);
      cursor: pointer;
      transition: all 0.18s ease;
    }
    .deck-dot:hover {
      background: rgba(20, 21, 23, 0.4);
    }
    .deck-dot.is-handoff {
      background: rgba(217, 93, 57, 0.35);
    }
    .deck-dot.active {
      width: 30px;
      background: var(--ink);
    }
    .deck-dot.is-handoff.active {
      background: var(--claude);
    }

    .deck-nav-btns {
      display: flex;
      gap: 8px;
    }
    .deck-nav-btn {
      flex: 1;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      color: var(--ink);
      background: var(--paper);
      border: 1px solid var(--rule-strong);
      border-radius: var(--radius-sm);
      padding: 6px 10px;
      cursor: pointer;
      transition: all 0.14s ease;
    }
    .deck-nav-btn:hover {
      background: var(--ink);
      color: var(--paper);
      border-color: var(--ink);
    }

    /* Scroll-Driven Context Card Deck */
    .deck-stage {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 24px;
      padding-bottom: 24px;
    }

    .deck-card {
      position: sticky;
      top: calc(var(--deck-top) + var(--stack-slot, 0) * 14px);
      z-index: calc(10 + var(--card-idx, 0));
      transform-origin: center top;
      transform: translate3d(0, 0, 0) scale(var(--deck-scale, 1));
      opacity: var(--deck-opacity, 1);
      transition: box-shadow 0.2s ease, border-color 0.2s ease;
      will-change: transform;
      border-radius: 14px;
    }

    /* Flat Grid Mode */
    body.view-grid .deck-stage {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
      gap: 16px;
      padding-bottom: 0;
    }
    body.view-grid .deck-card {
      position: static;
      transform: none !important;
      opacity: 1 !important;
    }
    body.view-grid .deck-card.handoff-card {
      grid-column: 1 / -1;
    }
    body.view-grid .deck-tracker {
      display: none;
    }

    /* Flagship Dark Handoff Context Card (matching ai-mem-website terminal card) */
    .handoff-card {
      background: var(--terminal);
      color: var(--terminal-text);
      border: 1px solid rgba(20, 21, 23, 0.9);
      box-shadow: 0 24px 54px -22px rgba(18, 21, 27, 0.58);
      overflow: hidden;
    }

    .handoff-chrome {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding: 11px 18px;
      background: var(--terminal-head);
      border-bottom: 1px solid var(--terminal-border);
      font-family: var(--font-mono);
      font-size: 11px;
    }

    .handoff-kicker {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      color: #f8fafc;
      font-weight: 600;
      letter-spacing: 0.06em;
    }

    .handoff-body {
      padding: 20px 22px 22px;
      display: grid;
      gap: 14px;
    }

    .handoff-goal {
      font-family: var(--font-display);
      font-size: 28px;
      line-height: 1.12;
      color: #ffffff;
      margin: 0;
      font-weight: 400;
      overflow-wrap: anywhere;
    }

    .handoff-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 12px;
    }

    .handoff-box {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid var(--terminal-border);
      border-radius: 9px;
      padding: 11px 13px;
      font-size: 13px;
      min-width: 0;
    }

    .handoff-box h5 {
      margin: 0 0 6px;
      font-family: var(--font-mono);
      font-size: 10px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--terminal-muted);
    }

    .handoff-box.blockers {
      background: rgba(217, 93, 57, 0.12);
      border-color: rgba(217, 93, 57, 0.42);
    }
    .handoff-box.blockers h5 { color: #fdba74; }

    .handoff-box ul {
      margin: 0;
      padding-left: 16px;
      display: grid;
      gap: 4px;
      color: #dbe3ee;
    }
    .handoff-box li {
      overflow-wrap: anywhere;
      word-break: break-word;
    }

    .handoff-files {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding-top: 4px;
    }

    .handoff-file-chip {
      font-family: var(--font-mono);
      font-size: 11px;
      color: #cbd5e1;
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.12);
      padding: 2px 8px;
      border-radius: 5px;
    }

    /* Warm Paper Observation Context Card */
    .obs-card {
      background: var(--surface);
      border: 1px solid var(--rule-strong);
      box-shadow: var(--shadow-deck);
      overflow: hidden;
      cursor: pointer;
      position: sticky;
    }
    .obs-card:hover {
      border-color: var(--ink);
    }

    .obs-card::before {
      content: "";
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 4px;
      background: var(--ink);
    }
    .obs-card[data-harness="claude-code"]::before { background: var(--claude); }
    .obs-card[data-harness="codex-cli"]::before { background: var(--codex); }
    .obs-card[data-harness="antigravity"]::before { background: var(--agy); }
    .obs-card[data-harness="pi"]::before { background: var(--pi); }

    .obs-chrome {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      padding: 10px 18px 10px 22px;
      background: var(--paper-alt);
      border-bottom: 1px solid var(--rule);
    }

    .obs-chrome-left {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
    }

    .obs-chrome-right {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .card-slot-label {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      color: var(--muted);
      letter-spacing: 0.04em;
    }

    .obs-id {
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      color: var(--ink-2);
    }

    .badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
    }
    .badge.claude-code { background: rgba(217, 93, 57, 0.14); color: #9a3412; border: 1px solid rgba(217, 93, 57, 0.4); }
    .badge.codex-cli { background: rgba(14, 159, 110, 0.14); color: #065f46; border: 1px solid rgba(14, 159, 110, 0.4); }
    .badge.antigravity { background: rgba(29, 78, 216, 0.12); color: #1e40af; border: 1px solid rgba(29, 78, 216, 0.35); }
    .badge.pi { background: rgba(217, 119, 6, 0.14); color: #92400e; border: 1px solid rgba(217, 119, 6, 0.42); }
    .badge.type {
      background: var(--surface);
      color: var(--ink-2);
      border: 1px solid var(--rule-strong);
      text-transform: uppercase;
      font-size: 10px;
      letter-spacing: 0.05em;
    }
    .handoff-card .badge.claude-code { background: rgba(217, 93, 57, 0.24); color: #fdba74; border-color: rgba(217, 93, 57, 0.55); }
    .handoff-card .badge.codex-cli { background: rgba(14, 159, 110, 0.24); color: #6ee7b7; border-color: rgba(14, 159, 110, 0.55); }
    .handoff-card .badge.antigravity { background: rgba(59, 130, 246, 0.25); color: #93c5fd; border-color: rgba(96, 165, 250, 0.5); }
    .handoff-card .badge.pi { background: rgba(217, 119, 6, 0.24); color: #fcd34d; border-color: rgba(245, 158, 11, 0.55); }

    .obs-body {
      padding: 18px 20px 18px 22px;
      display: grid;
      gap: 12px;
    }

    .obs-title {
      margin: 0;
      font-size: 18px;
      font-weight: 600;
      line-height: 1.3;
      color: var(--ink);
      overflow-wrap: anywhere;
    }

    .obs-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
    }

    .file-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .file-chip {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--ink-2);
      background: var(--paper);
      border: 1px solid var(--rule);
      padding: 2px 8px;
      border-radius: 5px;
    }

    .expand-cue {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      color: var(--agy);
    }

    .obs-detail {
      margin-top: 4px;
      padding: 16px 18px;
      background: var(--terminal);
      color: var(--terminal-text);
      border-radius: 10px;
      font-size: 13.5px;
      line-height: 1.6;
      display: grid;
      gap: 12px;
    }

    .obs-narrative {
      white-space: pre-wrap;
      margin: 0;
      color: #e2e8f0;
      overflow-wrap: anywhere;
    }

    .obs-facts {
      border-top: 1px solid var(--terminal-border);
      padding-top: 10px;
    }
    .obs-facts h6 {
      margin: 0 0 6px;
      font-family: var(--font-mono);
      font-size: 10px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--terminal-muted);
    }
    .obs-facts ul {
      margin: 0;
      padding-left: 18px;
      display: grid;
      gap: 4px;
      color: #cbd5e1;
      font-size: 13px;
    }

    .btn-del {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      color: var(--danger);
      background: transparent;
      border: 1px solid rgba(185, 28, 28, 0.28);
      padding: 2px 8px;
      border-radius: 5px;
      cursor: pointer;
    }
    .btn-del:hover {
      background: rgba(185, 28, 28, 0.1);
      border-color: var(--danger);
    }

    .empty-state {
      background: var(--surface);
      border: 1px dashed var(--rule-strong);
      border-radius: var(--radius);
      padding: 48px 24px;
      text-align: center;
      color: var(--muted);
    }
    .empty-state h3 {
      font-family: var(--font-display);
      font-size: 28px;
      font-weight: 400;
      color: var(--ink);
      margin: 0 0 8px;
    }
    .empty-state p {
      margin: 0;
      font-size: 14px;
    }

    /* Export File Viewer Modal & Share Controls */
    .rail-export-bar {
      border-top: 1px solid var(--rule);
      padding-top: 12px;
      margin-top: 12px;
      display: grid;
      gap: 6px;
    }
    .rail-export-meta {
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: var(--muted);
    }

    .repo-home-actions {
      display: inline-flex;
      align-items: center;
      gap: 10px;
    }
    .mini-export-btn {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      color: var(--ink-2);
      background: var(--paper);
      border: 1px solid var(--rule-strong);
      border-radius: 5px;
      padding: 2px 8px;
      cursor: pointer;
    }
    .mini-export-btn:hover {
      background: var(--ink);
      color: var(--paper);
      border-color: var(--ink);
    }

    .modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 300;
      background: rgba(20, 21, 23, 0.56);
      backdrop-filter: blur(4px);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .modal-backdrop.open {
      display: flex;
    }

    .modal-sheet {
      width: min(920px, 100%);
      max-height: 88vh;
      background: var(--paper);
      border: 1px solid var(--rule-strong);
      border-radius: 16px;
      box-shadow: 0 32px 80px -24px rgba(18, 21, 27, 0.55);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .modal-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 22px;
      background: var(--surface);
      border-bottom: 1px solid var(--rule);
    }
    .modal-head h2 {
      font-family: var(--font-display);
      font-weight: 400;
      font-size: 28px;
      margin: 0;
      line-height: 1.1;
    }

    .modal-body {
      padding: 20px 22px;
      overflow-y: auto;
      display: grid;
      gap: 16px;
      flex: 1;
    }

    .dropzone {
      border: 1.5px dashed var(--rule-strong);
      border-radius: 12px;
      background: var(--surface);
      padding: 26px 20px;
      text-align: center;
      cursor: pointer;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .dropzone:hover, .dropzone.dragover {
      border-color: var(--ink);
      background: var(--paper-alt);
    }
    .dropzone-title {
      font-weight: 600;
      font-size: 15px;
      margin-bottom: 4px;
    }
    .dropzone-sub {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted);
    }

    .export-meta-card {
      background: var(--terminal);
      color: var(--terminal-text);
      border-radius: 12px;
      padding: 16px 18px;
      display: grid;
      gap: 10px;
    }
    .export-meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 10px;
      font-family: var(--font-mono);
      font-size: 11.5px;
    }
    .export-meta-item span {
      display: block;
      font-size: 10px;
      color: var(--terminal-muted);
      text-transform: uppercase;
      letter-spacing: 0.07em;
      margin-bottom: 2px;
    }

    .preview-list {
      display: grid;
      gap: 10px;
    }
    .preview-obs {
      background: var(--surface);
      border: 1px solid var(--rule-strong);
      border-radius: 10px;
      padding: 12px 14px;
      cursor: pointer;
    }
    .preview-obs:hover {
      border-color: var(--ink);
    }
    .preview-obs-detail {
      margin-top: 10px;
      padding: 12px 14px;
      background: var(--terminal);
      color: var(--terminal-text);
      border-radius: 8px;
      font-size: 13px;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    .modal-footer {
      padding: 14px 22px;
      background: var(--surface);
      border-top: 1px solid var(--rule);
      display: grid;
      gap: 10px;
    }
    .import-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .confirm-box {
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      padding: 12px 14px;
      border-radius: 9px;
      background: rgba(217, 119, 6, 0.12);
      border: 1px solid rgba(217, 119, 6, 0.45);
      font-size: 13px;
      color: var(--ink);
    }
    .confirm-box.open {
      display: flex;
    }
    .import-status {
      font-family: var(--font-mono);
      font-size: 12px;
      padding: 8px 12px;
      border-radius: 8px;
      display: none;
    }
    .import-status.ok {
      display: block;
      background: rgba(14, 159, 110, 0.12);
      color: #065f46;
      border: 1px solid rgba(14, 159, 110, 0.35);
    }
    .import-status.err {
      display: block;
      background: rgba(185, 28, 28, 0.1);
      color: var(--danger);
      border: 1px solid rgba(185, 28, 28, 0.35);
    }
  </style>
</head>
<body>
  <div class="paper-grain" aria-hidden="true"></div>

  <header class="topbar">
    <div class="container topbar-inner">
      <a class="brand" href="#top">
        <span class="brand-mark" aria-hidden="true">
          <span class="dot-claude"></span>
          <span class="dot-codex"></span>
          <span class="dot-agy"></span>
          <span class="dot-pi"></span>
        </span>
        <span class="brand-name">ai-mem</span>
        <span class="brand-ver" id="versionPill">v0.1.0</span>
        <span class="live-pill" id="livePill"><span class="live-dot" id="liveDot"></span>LIVE</span>
      </a>

      <div class="topbar-right">
        <div class="stats-strip" id="statsBar">Loading...</div>
        <button class="btn-outline" id="openExportViewerBtn" type="button">↑ Export Viewer / Import</button>
        <button class="btn-ink" id="toggleSaveBtn" type="button">+ Quick Save</button>
      </div>
    </div>
  </header>

  <section class="control-band" id="top">
    <div class="container">
      <button class="back-btn" id="backToReposBtn" type="button" style="display:none;">← All Repositories</button>
      <div class="hero-row">
        <div>
          <div class="eyebrow" id="pageEyebrow">SHARED CROSS-HARNESS WORKSPACES</div>
          <h1 class="page-title" id="pageTitle">Your <em>repositories</em></h1>
        </div>
        <div class="hero-hint" id="heroHint">
          <span>Select a repository to scroll through its context card deck</span>
        </div>
      </div>

      <div class="toolbar" id="repoToolbar">
        <div class="search-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="7"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input id="searchInput" type="search" placeholder="Filter repositories or search memories..." />
        </div>
        <select id="harnessFilter" aria-label="Filter by harness" style="display:none;">
          <option value="">All harnesses</option>
          <option value="claude-code">claude-code</option>
          <option value="codex-cli">codex-cli</option>
          <option value="antigravity">antigravity</option>
          <option value="pi">pi</option>
        </select>
        <select id="typeFilter" aria-label="Filter by observation type" style="display:none;">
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
        <div class="mode-switch" id="modeSwitch" role="group" aria-label="Layout mode" style="display:none;">
          <button class="mode-btn active" id="modeDeckBtn" type="button">Deck</button>
          <button class="mode-btn" id="modeGridBtn" type="button">Grid</button>
        </div>
      </div>

      <div class="repo-strip" id="repoStrip" role="tablist" aria-label="Switch repository" style="display:none;"></div>

      <div class="save-panel" id="savePanel">
        <div class="save-row">
          <input id="saveTitle" type="text" placeholder="Concise title (e.g., Switched JWT verification to RS256)" />
          <select id="saveProject" aria-label="Target repository">
            <option value="">Current repository</option>
          </select>
          <select id="saveType" aria-label="Observation type">
            <option value="decision">decision</option>
            <option value="bugfix">bugfix</option>
            <option value="gotcha">gotcha</option>
            <option value="convention">convention</option>
            <option value="handoff">handoff</option>
            <option value="note">note</option>
          </select>
          <select id="saveHarness" aria-label="Source harness">
            <option value="antigravity">antigravity</option>
            <option value="claude-code">claude-code</option>
            <option value="codex-cli">codex-cli</option>
            <option value="pi">pi</option>
          </select>
        </div>
        <textarea id="saveNarrative" placeholder="Context, architectural decision or bugfix rationale, and outcome..."></textarea>
        <div class="save-actions">
          <span class="save-note">Saved directly to ~/.ai-mem/memory.db and streamed live to all connected harnesses.</span>
          <div style="display:flex;gap:8px;">
            <button class="btn-outline" id="cancelSaveBtn" type="button">Cancel</button>
            <button class="btn-ink" id="submitSaveBtn" type="button">Save Memory</button>
          </div>
        </div>
      </div>
    </div>
  </section>

  <main>
    <div class="container">
      <div class="repo-sections" id="repoSections">
        <div class="empty-state">
          <h3>Loading memory decks...</h3>
          <p>Connecting to local SQLite store.</p>
        </div>
      </div>
    </div>
  </main>

  <!-- Export File Viewer & Confirmed Import Modal -->
  <div class="modal-backdrop" id="shareModal" role="dialog" aria-modal="true" aria-labelledby="shareModalTitle">
    <div class="modal-sheet">
      <div class="modal-head">
        <div>
          <div class="eyebrow" style="margin-bottom:2px;">PORTABLE SQLITE SNAPSHOT (.AIMEM.DB)</div>
          <h2 id="shareModalTitle">Export File Viewer &amp; Import</h2>
        </div>
        <button class="btn-outline" id="closeShareModalBtn" type="button">Close ✕</button>
      </div>
      <div class="modal-body">
        <div class="dropzone" id="exportDropzone">
          <div class="dropzone-title">Drop an <code>.aimem.db</code> export file here, or click to browse</div>
          <div class="dropzone-sub">Read-only preview first — nothing is imported until you explicitly confirm below</div>
          <input id="exportFileInput" type="file" accept=".db,.sqlite,.sqlite3,.aimem.db" style="display:none;" />
        </div>
        <div class="import-status" id="importStatusBox"></div>
        <div id="exportPreviewRoot"></div>
      </div>
      <div class="modal-footer" id="exportImportFooter" style="display:none;">
        <div class="import-controls">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <label for="importTargetRepo" style="font-family:var(--font-mono);font-size:11.5px;color:var(--muted);">TARGET REPOSITORY:</label>
            <select id="importTargetRepo"></select>
          </div>
          <button class="btn-ink" id="requestImportBtn" type="button">Import into Selected Repo…</button>
        </div>
        <div class="confirm-box" id="importConfirmBox">
          <span id="importConfirmText"></span>
          <div style="display:flex;gap:8px;">
            <button class="btn-outline" id="cancelImportConfirmBtn" type="button">Cancel</button>
            <button class="btn-ink" id="confirmImportBtn" type="button">✓ Confirm Import</button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <script>
    const expanded = new Map();
    let projectsCache = [];
    let handoffsCache = [];
    let observationsCache = [];
    let exportHistoryCache = [];
    let selectedRepoId = "";
    let viewMode = "deck";
    let loadedExportBytes = null;
    let loadedExportPreview = null;
    const previewExpanded = new Set();

    function readRepoFromHash() {
      if (!location.hash.startsWith("#/repo/")) return "";
      return decodeURIComponent(location.hash.slice("#/repo/".length));
    }

    function cleanRemoteDisplay(raw) {
      const text = String(raw || 'local repository');
      const idx = text.toLowerCase().indexOf('@github.com/');
      if (idx > 0 && !text.slice(0, idx).includes('/')) {
        return 'github.com/' + text.slice(idx + '@github.com/'.length);
      }
      return text;
    }

    function navigateToRepo(repoId) {
      selectedRepoId = repoId || "";
      const targetHash = selectedRepoId ? "#/repo/" + encodeURIComponent(selectedRepoId) : "#";
      if (location.hash !== targetHash) {
        history.pushState(null, "", targetHash);
      }
      document.getElementById('searchInput').value = "";
      if (!selectedRepoId) {
        document.getElementById('harnessFilter').value = "";
        document.getElementById('typeFilter').value = "";
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
      refreshAll();
    }

    window.addEventListener('popstate', () => {
      selectedRepoId = readRepoFromHash();
      refreshAll();
    });
    selectedRepoId = readRepoFromHash();

    const esc = (s) =>
      String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

    const harnessDotClass = (h) =>
      h === "claude-code" ? "sig-claude" : h === "codex-cli" ? "sig-codex" : h === "pi" ? "sig-pi" : "sig-agy";

    function relativeTime(iso) {
      const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
      if (!Number.isFinite(diffSec)) return "";
      if (diffSec < 60) return diffSec + "s ago";
      const min = Math.floor(diffSec / 60);
      if (min < 60) return min + "m ago";
      const hr = Math.floor(min / 60);
      if (hr < 24) return hr + "h ago";
      return Math.floor(hr / 24) + "d ago";
    }

    async function loadStats() {
      const res = await fetch('/api/stats');
      const s = await res.json();
      if (s.version) {
        document.getElementById('versionPill').textContent = 'v' + s.version;
      }
      const updateBadge =
        s.update && s.update.available && s.update.latestVersion
          ? '<a class="stat-pill update-pill" href="' +
            esc(s.update.releaseUrl || '#') +
            '" target="_blank" rel="noreferrer" title="Run: ai-mem update">⬆ Update v' +
            esc(s.update.latestVersion) +
            '</a>'
          : '';
      document.getElementById('statsBar').innerHTML =
        updateBadge +
        '<span class="stat-pill">Repos: ' + s.projects + '</span>' +
        '<span class="stat-pill">Memories: ' + s.observations + '</span>' +
        '<span class="stat-pill">Handoffs: ' + s.handoffs + '</span>';
    }

    async function fetchAllData() {
      const q = document.getElementById('searchInput').value.trim();
      const harness = selectedRepoId ? document.getElementById('harnessFilter').value : "";
      const type = selectedRepoId ? document.getElementById('typeFilter').value : "";
      const params = new URLSearchParams({ limit: '150' });
      if (selectedRepoId) params.set('project', selectedRepoId);
      if (q && selectedRepoId) params.set('q', q);
      if (harness) params.set('harness', harness);
      if (type) params.set('type', type);

      const [projRes, handoffRes, obsRes, expRes] = await Promise.all([
        fetch('/api/projects'),
        fetch('/api/handoffs'),
        fetch('/api/search?' + params.toString()),
        fetch('/api/exports'),
      ]);
      projectsCache = await projRes.json();
      handoffsCache = await handoffRes.json();
      observationsCache = await obsRes.json();
      exportHistoryCache = await expRes.json();
    }

    // /api/search returns only the newest memories, so repo totals come from /api/projects
    function repoCardCount(g) {
      return g.handoffs.length + Math.max(g.project.observationCount || 0, g.observations.length);
    }

    function buildRepoGroups() {
      const projMap = new Map();
      for (const p of projectsCache) {
        projMap.set(p.id, {
          project: p,
          handoffs: [],
          observations: [],
        });
      }

      const ensureGroup = (projectId) => {
        if (!projMap.has(projectId)) {
          projMap.set(projectId, {
            project: { id: projectId, name: projectId.slice(0, 12), rootPath: "", gitRemote: null },
            handoffs: [],
            observations: [],
          });
        }
        return projMap.get(projectId);
      };

      const hasQueryFilter =
        document.getElementById('searchInput').value.trim().length > 0 ||
        document.getElementById('harnessFilter').value !== "" ||
        document.getElementById('typeFilter').value !== "";

      for (const h of handoffsCache) {
        const harnessFilter = document.getElementById('harnessFilter').value;
        if (harnessFilter && h.lastHarness !== harnessFilter) continue;
        ensureGroup(h.projectId).handoffs.push(h);
      }

      for (const o of observationsCache) {
        ensureGroup(o.projectId).observations.push(o);
      }

      const groups = Array.from(projMap.values()).filter((g) => {
        // On the home page the search box filters repo cards by text in renderRepoHome
        if (selectedRepoId && hasQueryFilter) return g.observations.length > 0;
        return repoCardCount(g) > 0;
      });

      groups.sort((a, b) => {
        const aTime = Math.max(
          a.project.latestObservationAt ? Date.parse(a.project.latestObservationAt) : 0,
          a.handoffs[0] ? Date.parse(a.handoffs[0].updatedAt) : 0
        );
        const bTime = Math.max(
          b.project.latestObservationAt ? Date.parse(b.project.latestObservationAt) : 0,
          b.handoffs[0] ? Date.parse(b.handoffs[0].updatedAt) : 0
        );
        return bTime - aTime;
      });

      return groups;
    }

    function renderSaveProjectSelect() {
      const sel = document.getElementById('saveProject');
      const current = sel.value;
      sel.innerHTML =
        '<option value="">Default workspace repo</option>' +
        projectsCache
          .map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>')
          .join('');
      if (current) sel.value = current;
    }

    function renderRepoStrip(groups) {
      const strip = document.getElementById('repoStrip');
      const totalCards = groups.reduce((acc, g) => acc + repoCardCount(g), 0);

      const allPill =
        '<button class="repo-pill' +
        (selectedRepoId === "" ? " active" : "") +
        '" data-repo-pick="" type="button">' +
        'All Repositories <span class="repo-pill-count">' + totalCards + '</span>' +
        '</button>';

      const repoPills = groups
        .map((g) => {
          const harnesses = Array.from(
            new Set([
              ...g.handoffs.map((h) => h.lastHarness),
              ...(g.project.harnesses || []),
            ])
          );
          const dots = harnesses
            .map((h) => '<span class="sig ' + harnessDotClass(h) + '"></span>')
            .join('');
          const count = repoCardCount(g);
          return (
            '<button class="repo-pill' +
            (selectedRepoId === g.project.id ? " active" : "") +
            '" data-repo-pick="' + esc(g.project.id) + '" type="button">' +
            '<span class="repo-pill-dots">' + dots + '</span>' +
            esc(g.project.name) +
            ' <span class="repo-pill-count">' + count + '</span>' +
            '</button>'
          );
        })
        .join('');

      strip.innerHTML = allPill + repoPills;

      for (const btn of strip.querySelectorAll('[data-repo-pick]')) {
        btn.onclick = () => {
          navigateToRepo(btn.getAttribute('data-repo-pick') || "");
        };
      }
    }

    function renderRepoHome(groups) {
      const q = document.getElementById('searchInput').value.trim().toLowerCase();
      const filtered = q
        ? groups.filter((g) => {
            const hay = (
              (g.project.name || '') +
              ' ' +
              (g.project.gitRemote || '') +
              ' ' +
              (g.project.rootPath || '') +
              ' ' +
              g.handoffs.map((h) => h.goal + ' ' + h.gitBranch).join(' ') +
              ' ' +
              (g.project.latestObservationTitle || '') +
              ' ' +
              (g.project.branches || []).join(' ') +
              ' ' +
              g.observations.map((o) => o.title).join(' ')
            ).toLowerCase();
            return hay.includes(q);
          })
        : groups;

      const root = document.getElementById('repoSections');
      if (!filtered.length) {
        root.innerHTML =
          '<div class="empty-state">' +
            '<h3>No repositories found</h3>' +
            '<p>Open any git repo in Claude Code, Codex CLI, Antigravity, or Pi to start building shared memory.</p>' +
          '</div>';
        return;
      }

      root.innerHTML =
        '<div class="repo-grid">' +
        filtered
          .map((g, idx) => {
            const rawName = String(g.project.name || '');
            const slashIdx = rawName.indexOf('/');
            const ownerPart = slashIdx > 0 ? rawName.slice(0, slashIdx) : '';
            const repoShortName = slashIdx > 0 ? rawName.slice(slashIdx + 1) : rawName;
            const cleanRemote = cleanRemoteDisplay(g.project.gitRemote || g.project.rootPath);
            const branches = Array.from(
              new Set([
                ...g.handoffs.map((h) => h.gitBranch),
                ...(g.project.branches || []),
              ])
            ).slice(0, 3);
            const harnesses = Array.from(
              new Set([
                ...g.handoffs.map((h) => h.lastHarness),
                ...(g.project.harnesses || []),
              ])
            );
            const latestIso =
              g.project.latestObservationAt || g.handoffs[0]?.updatedAt || g.project.createdAt;
            const latestGoal = g.handoffs[0]?.goal || g.project.latestObservationTitle || '';
            const totalChats = g.project.observationCount || 0;
            const handoffCount = g.handoffs.length;

            return (
              '<button class="repo-home-card" data-open-repo="' + esc(g.project.id) + '" type="button">' +
                '<div class="repo-home-chrome">' +
                  '<span>REPO ' + String(idx + 1).padStart(2, '0') + '</span>' +
                  '<span>' + esc(relativeTime(latestIso)) + '</span>' +
                '</div>' +
                '<div class="repo-home-body">' +
                  '<div>' +
                    (ownerPart ? '<div class="repo-owner">' + esc(ownerPart) + ' /</div>' : '') +
                    '<h2 class="repo-name" style="margin-bottom:4px;">' + esc(repoShortName) + '</h2>' +
                    '<p class="repo-path" style="margin:0;">' + esc(cleanRemote) + '</p>' +
                  '</div>' +
                  '<div class="repo-meta-grid" style="margin:0;">' +
                    branches.map((b) => '<span class="branch-chip">' + esc(b) + '</span>').join('') +
                    harnesses
                      .map(
                        (h) =>
                          '<span class="harness-count-chip"><span class="sig ' +
                          harnessDotClass(h) +
                          '"></span>' +
                          esc(h) +
                          '</span>'
                      )
                      .join('') +
                  '</div>' +
                  (latestGoal ? '<p class="repo-home-goal">' + esc(latestGoal) + '</p>' : '') +
                '</div>' +
                '<div class="repo-home-footer">' +
                  '<span>' +
                    totalChats +
                    ' ' +
                    (totalChats === 1 ? 'chat' : 'chats') +
                    (handoffCount ? ' · ' + handoffCount + ' handoff' + (handoffCount === 1 ? '' : 's') : '') +
                  '</span>' +
                  '<span class="repo-home-actions">' +
                    '<span class="mini-export-btn" data-export-repo="' + esc(g.project.id) + '" title="Download portable SQLite export">↓ Export</span>' +
                    '<span class="repo-open-cta">Open deck →</span>' +
                  '</span>' +
                '</div>' +
              '</button>'
            );
          })
          .join('') +
        '</div>';

      for (const card of root.querySelectorAll('[data-open-repo]')) {
        card.onclick = () => {
          navigateToRepo(card.getAttribute('data-open-repo') || "");
        };
      }
      for (const expBtn of root.querySelectorAll('[data-export-repo]')) {
        expBtn.onclick = (ev) => {
          ev.stopPropagation();
          triggerRepoExport(expBtn.getAttribute('data-export-repo') || "");
        };
      }
    }

    async function triggerRepoExport(projectId) {
      if (!projectId) return;
      const res = await fetch('/api/export?project=' + encodeURIComponent(projectId));
      if (!res.ok) return;
      const blob = await res.blob();
      const filename = res.headers.get('X-Ai-Mem-Export-Filename') || 'ai-mem-export.aimem.db';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      await refreshAll();
    }

    function renderHandoffCardHtml(h, cardIdx, totalCards) {
      const stackSlot = Math.min(cardIdx, 4);
      return (
        '<article class="deck-card handoff-card" data-card-idx="' + cardIdx + '" style="--card-idx:' + cardIdx + ';--stack-slot:' + stackSlot + ';">' +
          '<div class="handoff-chrome">' +
            '<span class="handoff-kicker">' +
              '<span class="live-dot"></span> LIVE HANDOFF · ' + String(cardIdx + 1).padStart(2, '0') + ' / ' + String(totalCards).padStart(2, '0') +
            '</span>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
              '<span class="badge ' + esc(h.lastHarness) + '"><span class="sig ' + harnessDotClass(h.lastHarness) + '"></span>' + esc(h.lastHarness) + '</span>' +
              '<span style="color:#93c5fd;">' + esc(h.gitBranch) + '</span>' +
              '<span style="color:var(--terminal-muted);">' + esc(relativeTime(h.updatedAt)) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="handoff-body">' +
            '<h3 class="handoff-goal">' + esc(h.goal || "Active branch working state") + '</h3>' +
            '<div class="handoff-grid">' +
              (h.completed.length
                ? '<div class="handoff-box"><h5>Completed</h5><ul>' + h.completed.map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul></div>'
                : '') +
              (h.blockers.length
                ? '<div class="handoff-box blockers"><h5>Open Blockers</h5><ul>' + h.blockers.map((b) => '<li>' + esc(b) + '</li>').join('') + '</ul></div>'
                : '') +
              (h.decisions.length
                ? '<div class="handoff-box"><h5>Active Decisions</h5><ul>' + h.decisions.map((d) => '<li>' + esc(d) + '</li>').join('') + '</ul></div>'
                : '') +
            '</div>' +
            (h.touchedFiles.length
              ? '<div class="handoff-files">' + h.touchedFiles.slice(0, 8).map((f) => '<span class="handoff-file-chip">' + esc(f) + '</span>').join('') + '</div>'
              : '') +
          '</div>' +
        '</article>'
      );
    }

    function renderObsCardHtml(o, cardIdx, totalCards) {
      const stackSlot = Math.min(cardIdx, 4);
      const detail = expanded.get(o.id);
      const filesHtml = o.files.length
        ? '<div class="file-chips">' + o.files.slice(0, 5).map((f) => '<span class="file-chip">' + esc(f) + '</span>').join('') + '</div>'
        : '';

      const detailHtml = detail
        ? '<div class="obs-detail">' +
            '<p class="obs-narrative">' + esc(detail.narrative) + '</p>' +
            (detail.facts && detail.facts.length
              ? '<div class="obs-facts"><h6>Atomic Facts</h6><ul>' + detail.facts.map((f) => '<li>' + esc(f) + '</li>').join('') + '</ul></div>'
              : '') +
          '</div>'
        : '';

      return (
        '<article class="deck-card obs-card" data-obs-id="' + o.id + '" data-harness="' + esc(o.harness) + '" data-card-idx="' + cardIdx + '" style="--card-idx:' + cardIdx + ';--stack-slot:' + stackSlot + ';">' +
          '<div class="obs-chrome">' +
            '<div class="obs-chrome-left">' +
              '<span class="card-slot-label">' + String(cardIdx + 1).padStart(2, '0') + '/' + String(totalCards).padStart(2, '0') + '</span>' +
              '<span class="obs-id">#' + o.id + '</span>' +
              '<span class="badge ' + esc(o.harness) + '"><span class="sig ' + harnessDotClass(o.harness) + '"></span>' + esc(o.harness) + '</span>' +
              '<span class="badge type">' + esc(o.type) + '</span>' +
              '<span class="branch-chip">' + esc(o.gitBranch) + '</span>' +
            '</div>' +
            '<div class="obs-chrome-right">' +
              '<span class="card-slot-label">' + esc(relativeTime(o.createdAt)) + '</span>' +
              '<button class="btn-del" data-del="' + o.id + '" type="button">Delete</button>' +
            '</div>' +
          '</div>' +
          '<div class="obs-body">' +
            '<h4 class="obs-title">' + esc(o.title) + '</h4>' +
            filesHtml +
            detailHtml +
            '<div class="obs-footer">' +
              '<span>' + new Date(o.createdAt).toLocaleString() + ' · ~' + o.tokenCount + ' tokens</span>' +
              '<span class="expand-cue">' + (detail ? 'Hide details ↑' : 'Inspect rationale ↓') + '</span>' +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }

    function renderDecks() {
      const allGroups = buildRepoGroups();
      renderSaveProjectSelect();

      const backBtn = document.getElementById('backToReposBtn');
      const eyebrow = document.getElementById('pageEyebrow');
      const pageTitle = document.getElementById('pageTitle');
      const heroHint = document.getElementById('heroHint');
      const harnessSel = document.getElementById('harnessFilter');
      const typeSel = document.getElementById('typeFilter');
      const modeSw = document.getElementById('modeSwitch');
      const repoStrip = document.getElementById('repoStrip');
      const searchInput = document.getElementById('searchInput');

      const repoToolbar = document.getElementById('repoToolbar');

      if (!selectedRepoId) {
        repoToolbar.classList.add('home-mode');
        backBtn.style.display = 'none';
        harnessSel.style.display = 'none';
        typeSel.style.display = 'none';
        modeSw.style.display = 'none';
        repoStrip.style.display = 'none';
        eyebrow.textContent = 'SHARED CROSS-HARNESS WORKSPACES';
        pageTitle.innerHTML = 'Your <em>repositories</em>';
        heroHint.innerHTML = '<span>Click any repository to open its scrollable context deck</span>';
        searchInput.placeholder = 'Filter repositories by name, branch, or recent goal...';
        renderRepoHome(allGroups);
        return;
      }

      const activeGroup = allGroups.find((g) => g.project.id === selectedRepoId);
      repoToolbar.classList.remove('home-mode');
      backBtn.style.display = 'inline-flex';
      harnessSel.style.display = '';
      typeSel.style.display = '';
      modeSw.style.display = 'inline-flex';
      repoStrip.style.display = 'flex';
      renderRepoStrip(allGroups);

      const activeName = activeGroup ? activeGroup.project.name : 'Repository';
      eyebrow.textContent = 'REPOSITORY CONTEXT DECK';
      pageTitle.innerHTML = esc(activeName) + ' <em>chats</em>';
      heroHint.innerHTML = '<span>Scroll to flip through stacked context cards · Click any card to inspect rationale</span>';
      searchInput.placeholder = 'Search memories in ' + activeName + '...';

      const visibleGroups = activeGroup ? [activeGroup] : [];

      const root = document.getElementById('repoSections');
      if (!visibleGroups.length) {
        root.innerHTML =
          '<div class="empty-state">' +
            '<h3>No context cards match this view</h3>' +
            '<p>Try clearing search filters, or start working in Claude Code, Codex CLI, Antigravity, or Pi.</p>' +
          '</div>';
        return;
      }

      root.innerHTML = visibleGroups
        .map((g, repoIdx) => {
          const branches = Array.from(
            new Set([
              ...g.handoffs.map((h) => h.gitBranch),
              ...g.observations.map((o) => o.gitBranch),
            ])
          ).slice(0, 4);

          const byHarness = {};
          for (const o of g.observations) {
            byHarness[o.harness] = (byHarness[o.harness] || 0) + 1;
          }
          const harnessPills = Object.entries(byHarness)
            .map(
              ([h, count]) =>
                '<span class="harness-count-chip"><span class="sig ' +
                harnessDotClass(h) +
                '"></span>' +
                esc(h) +
                ' · ' +
                count +
                '</span>'
            )
            .join('');

          const totalCards = g.handoffs.length + g.observations.length;
          const filtered = ['searchInput', 'harnessFilter', 'typeFilter'].some(
            (id) => document.getElementById(id).value.trim() !== ""
          );
          const storedCards = repoCardCount(g);
          const cardsLabel =
            !filtered && storedCards > totalCards
              ? 'NEWEST ' + totalCards + ' OF ' + storedCards + ' CARDS'
              : totalCards + ' CARDS';
          const cardsHtml = [
            ...g.handoffs.map((h, i) => renderHandoffCardHtml(h, i, totalCards)),
            ...g.observations.map((o, i) => renderObsCardHtml(o, g.handoffs.length + i, totalCards)),
          ].join('');

          const dotLimit = Math.min(totalCards, 18);
          const dotsHtml = Array.from({ length: dotLimit }, (_, idx) => {
            const isHandoff = idx < g.handoffs.length;
            return (
              '<button class="deck-dot' +
              (isHandoff ? ' is-handoff' : '') +
              (idx === 0 ? ' active' : '') +
              '" data-jump-card="' + idx + '" type="button" title="Jump to card ' + (idx + 1) + '"></button>'
            );
          }).join('');

          const rawName = String(g.project.name || '');
          const slashIdx = rawName.indexOf('/');
          const ownerPart = slashIdx > 0 ? rawName.slice(0, slashIdx) : '';
          const repoShortName = slashIdx > 0 ? rawName.slice(slashIdx + 1) : rawName;
          const cleanRemote = cleanRemoteDisplay(g.project.gitRemote || g.project.rootPath);

          const lastExport = exportHistoryCache.find((e) => e.sourceProjectId === g.project.id);
          const lastExportLabel = lastExport
            ? 'Last export: v' + lastExport.exportSequence + ' · ' + new Date(lastExport.exportedAt).toLocaleDateString()
            : 'No exports yet';

          return (
            '<section class="repo-section" data-repo-section="' + esc(g.project.id) + '">' +
              '<aside class="repo-rail">' +
                '<div class="repo-index">' +
                  '<span>REPO ' + String(repoIdx + 1).padStart(2, '0') + '</span>' +
                  '<span>' + cardsLabel + '</span>' +
                '</div>' +
                (ownerPart ? '<div class="repo-owner">' + esc(ownerPart) + ' /</div>' : '') +
                '<h2 class="repo-name">' + esc(repoShortName) + '</h2>' +
                '<p class="repo-path">' + esc(cleanRemote) + '</p>' +
                '<div class="repo-meta-grid">' +
                  branches.map((b) => '<span class="branch-chip">' + esc(b) + '</span>').join('') +
                  harnessPills +
                '</div>' +
                '<div class="deck-tracker">' +
                  '<div class="deck-tracker-head">' +
                    '<span>ACTIVE DECK CARD</span>' +
                    '<span class="deck-counter" data-deck-counter>01 / ' + String(totalCards).padStart(2, '0') + '</span>' +
                  '</div>' +
                  '<div class="deck-dots">' + dotsHtml + '</div>' +
                  '<div class="deck-nav-btns">' +
                    '<button class="deck-nav-btn" data-step="-1" type="button">↑ Prev</button>' +
                    '<button class="deck-nav-btn" data-step="1" type="button">Next ↓</button>' +
                  '</div>' +
                '</div>' +
                '<div class="rail-export-bar">' +
                  '<button class="btn-outline" data-rail-export="' + esc(g.project.id) + '" type="button">↓ Export .aimem.db</button>' +
                  '<span class="rail-export-meta">' + esc(lastExportLabel) + '</span>' +
                '</div>' +
              '</aside>' +
              '<div class="deck-stage">' + cardsHtml + '</div>' +
            '</section>'
          );
        })
        .join('');

      bindDeckInteractions();
      updateDeckScrollTransforms();
    }

    function scrollToCardInSection(section, targetIdx) {
      const cards = Array.from(section.querySelectorAll('.deck-card'));
      const clamped = Math.max(0, Math.min(cards.length - 1, targetIdx));
      const card = cards[clamped];
      if (!card) return;
      // Compute card's natural flow Y by temporarily checking its offset relative to stage
      const stage = section.querySelector('.deck-stage');
      if (!stage) return;
      const stageTop = stage.getBoundingClientRect().top + window.scrollY;
      let offsetY = 0;
      for (let i = 0; i < clamped; i++) {
        offsetY += cards[i].offsetHeight + 24;
      }
      const targetScroll = Math.max(0, stageTop + offsetY - 96 - Math.min(clamped, 4) * 14);
      window.scrollTo({ top: targetScroll, behavior: 'smooth' });
    }

    function bindDeckInteractions() {
      for (const delBtn of document.querySelectorAll('[data-del]')) {
        delBtn.onclick = async (ev) => {
          ev.stopPropagation();
          const id = Number(delBtn.getAttribute('data-del'));
          await fetch('/api/observations/' + id, { method: 'DELETE' });
          expanded.delete(id);
          await refreshAll();
        };
      }

      for (const card of document.querySelectorAll('.obs-card')) {
        card.onclick = async () => {
          const id = Number(card.getAttribute('data-obs-id'));
          if (expanded.has(id)) {
            expanded.delete(id);
            renderDecks();
            return;
          }
          const r = await fetch('/api/observations?ids=' + id);
          const list = await r.json();
          if (list[0]) expanded.set(id, list[0]);
          renderDecks();
        };
      }

      for (const railExp of document.querySelectorAll('[data-rail-export]')) {
        railExp.onclick = () => triggerRepoExport(railExp.getAttribute('data-rail-export') || "");
      }

      for (const section of document.querySelectorAll('.repo-section')) {
        for (const dot of section.querySelectorAll('[data-jump-card]')) {
          dot.onclick = () => {
            scrollToCardInSection(section, Number(dot.getAttribute('data-jump-card')));
          };
        }
        for (const stepBtn of section.querySelectorAll('[data-step]')) {
          stepBtn.onclick = () => {
            const delta = Number(stepBtn.getAttribute('data-step'));
            const activeIdx = Number(section.getAttribute('data-active-idx') || 0);
            scrollToCardInSection(section, activeIdx + delta);
          };
        }
      }
    }

    // Smooth scroll-linked card-deck depth scaling & active card tracking
    let rafPending = false;
    function updateDeckScrollTransforms() {
      rafPending = false;
      if (viewMode !== "deck") return;

      const sections = document.querySelectorAll('.repo-section');
      for (const section of sections) {
        const cards = Array.from(section.querySelectorAll('.deck-card'));
        if (!cards.length) continue;

        let frontIdx = 0;
        for (let i = 0; i < cards.length; i++) {
          const card = cards[i];
          const rect = card.getBoundingClientRect();
          const stickyTop = 96 + Math.min(i, 4) * 14;
          if (rect.top <= stickyTop + 40) {
            frontIdx = i;
          }
        }

        section.setAttribute('data-active-idx', String(frontIdx));
        const counter = section.querySelector('[data-deck-counter]');
        if (counter) {
          counter.textContent =
            String(frontIdx + 1).padStart(2, '0') + ' / ' + String(cards.length).padStart(2, '0');
        }
        const dots = section.querySelectorAll('.deck-dot');
        dots.forEach((d, idx) => d.classList.toggle('active', idx === frontIdx));

        for (let i = 0; i < cards.length; i++) {
          const card = cards[i];
          const next = cards[i + 1];
          if (!next) {
            card.style.setProperty('--deck-scale', '1');
            card.style.setProperty('--deck-opacity', '1');
            continue;
          }
          const cardRect = card.getBoundingClientRect();
          const nextRect = next.getBoundingClientRect();
          const overlapPx = Math.max(0, cardRect.bottom - nextRect.top);
          const progress = Math.min(1, overlapPx / Math.max(140, cardRect.height));
          const depthBehind = Math.max(0, frontIdx - i);
          const scale = Math.max(0.92, 1 - progress * 0.038 - Math.min(depthBehind, 3) * 0.012);
          const opacity = Math.max(0.76, 1 - Math.min(depthBehind, 3) * 0.06);
          card.style.setProperty('--deck-scale', scale.toFixed(4));
          card.style.setProperty('--deck-opacity', opacity.toFixed(3));
        }
      }
    }

    window.addEventListener(
      'scroll',
      () => {
        if (!rafPending) {
          rafPending = true;
          requestAnimationFrame(updateDeckScrollTransforms);
        }
      },
      { passive: true }
    );
    window.addEventListener('resize', () => {
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(updateDeckScrollTransforms);
      }
    });

    // Layout mode switch (Deck vs Grid)
    const modeDeckBtn = document.getElementById('modeDeckBtn');
    const modeGridBtn = document.getElementById('modeGridBtn');
    modeDeckBtn.onclick = () => {
      viewMode = "deck";
      document.body.classList.remove('view-grid');
      modeDeckBtn.classList.add('active');
      modeGridBtn.classList.remove('active');
      updateDeckScrollTransforms();
    };
    modeGridBtn.onclick = () => {
      viewMode = "grid";
      document.body.classList.add('view-grid');
      modeGridBtn.classList.add('active');
      modeDeckBtn.classList.remove('active');
    };

    // Quick Save controls
    const savePanel = document.getElementById('savePanel');
    document.getElementById('toggleSaveBtn').onclick = () => savePanel.classList.toggle('open');
    document.getElementById('cancelSaveBtn').onclick = () => savePanel.classList.remove('open');
    document.getElementById('submitSaveBtn').onclick = async () => {
      const title = document.getElementById('saveTitle').value.trim();
      const narrative = document.getElementById('saveNarrative').value.trim();
      if (!title || !narrative) return;
      const projectId = document.getElementById('saveProject').value || undefined;
      await fetch('/api/observations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          title,
          narrative,
          type: document.getElementById('saveType').value,
          harness: document.getElementById('saveHarness').value,
        }),
      });
      document.getElementById('saveTitle').value = '';
      document.getElementById('saveNarrative').value = '';
      savePanel.classList.remove('open');
      await refreshAll();
    };

    async function refreshAll() {
      await Promise.all([loadStats(), fetchAllData()]);
      renderDecks();
    }

    let searchTimer;
    document.getElementById('searchInput').oninput = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(refreshAll, 150);
    };
    document.getElementById('harnessFilter').onchange = refreshAll;
    document.getElementById('typeFilter').onchange = refreshAll;

    document.getElementById('backToReposBtn').onclick = () => navigateToRepo("");
    document.querySelector('.brand').onclick = (ev) => {
      ev.preventDefault();
      navigateToRepo("");
    };

    // Export File Viewer & Confirmed Import Modal logic
    const shareModal = document.getElementById('shareModal');
    const exportDropzone = document.getElementById('exportDropzone');
    const exportFileInput = document.getElementById('exportFileInput');
    const exportPreviewRoot = document.getElementById('exportPreviewRoot');
    const exportImportFooter = document.getElementById('exportImportFooter');
    const importTargetRepo = document.getElementById('importTargetRepo');
    const importConfirmBox = document.getElementById('importConfirmBox');
    const importConfirmText = document.getElementById('importConfirmText');
    const importStatusBox = document.getElementById('importStatusBox');

    function setImportStatus(kind, msg) {
      importStatusBox.className = 'import-status' + (kind ? ' ' + kind : '');
      importStatusBox.textContent = msg || '';
    }

    function openShareModal() {
      shareModal.classList.add('open');
      setImportStatus('', '');
      importConfirmBox.classList.remove('open');
      populateImportRepoSelect();
    }

    function closeShareModal() {
      shareModal.classList.remove('open');
      importConfirmBox.classList.remove('open');
    }

    function populateImportRepoSelect(preferredName) {
      importTargetRepo.innerHTML = projectsCache
        .map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>')
        .join('');
      if (selectedRepoId) {
        importTargetRepo.value = selectedRepoId;
      } else if (preferredName) {
        const match = projectsCache.find(
          (p) => p.name.toLowerCase() === String(preferredName).toLowerCase()
        );
        if (match) importTargetRepo.value = match.id;
      }
    }

    function renderExportPreview() {
      if (!loadedExportPreview) {
        exportPreviewRoot.innerHTML = '';
        exportImportFooter.style.display = 'none';
        return;
      }
      const m = loadedExportPreview.meta;
      const obs = loadedExportPreview.observations || [];
      const handoffs = loadedExportPreview.handoffs || [];

      const rangeText =
        m.fromObservationId !== null && m.untilObservationId !== null
          ? '#' + m.fromObservationId + ' → #' + m.untilObservationId
          : 'none';
      const untilDate = m.untilTimestamp ? new Date(m.untilTimestamp).toLocaleString() : 'n/a';

      const handoffsHtml = handoffs.length
        ? '<div class="preview-list">' +
          handoffs
            .map(
              (h) =>
                '<div class="export-meta-card" style="background:var(--terminal-head);">' +
                  '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-family:var(--font-mono);font-size:11px;">' +
                    '<span>HANDOFF · ' + esc(h.gitBranch) + '</span>' +
                    '<span>' + esc(h.lastHarness) + ' · ' + esc(new Date(h.updatedAt).toLocaleString()) + '</span>' +
                  '</div>' +
                  '<div style="font-size:16px;font-weight:600;color:#fff;">' + esc(h.goal) + '</div>' +
                  (h.completed.length ? '<div style="font-size:12.5px;color:#cbd5e1;">Done: ' + esc(h.completed.join('; ')) + '</div>' : '') +
                  (h.blockers.length ? '<div style="font-size:12.5px;color:#fdba74;">Blockers: ' + esc(h.blockers.join('; ')) + '</div>' : '') +
                '</div>'
            )
            .join('') +
          '</div>'
        : '';

      const obsHtml = obs.length
        ? '<div class="preview-list">' +
          obs
            .map((o) => {
              const isOpen = previewExpanded.has(o.id);
              return (
                '<div class="preview-obs" data-preview-obs="' + o.id + '">' +
                  '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">' +
                    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                      '<span class="obs-id">#' + o.id + '</span>' +
                      '<span class="badge ' + esc(o.harness) + '"><span class="sig ' + harnessDotClass(o.harness) + '"></span>' + esc(o.harness) + '</span>' +
                      '<span class="badge type">' + esc(o.type) + '</span>' +
                      '<span class="branch-chip">' + esc(o.gitBranch) + '</span>' +
                    '</div>' +
                    '<span class="card-slot-label">' + esc(new Date(o.createdAt).toLocaleString()) + '</span>' +
                  '</div>' +
                  '<div style="font-weight:600;font-size:15px;">' + esc(o.title) + '</div>' +
                  (isOpen
                    ? '<div class="preview-obs-detail">' +
                        esc(o.narrative) +
                        (o.facts && o.facts.length ? '\\n\\nFacts:\\n- ' + o.facts.map(esc).join('\\n- ') : '') +
                      '</div>'
                    : '') +
                '</div>'
              );
            })
            .join('') +
          '</div>'
        : '<div class="empty-state"><p>This export file contains 0 observations.</p></div>';

      exportPreviewRoot.innerHTML =
        '<div class="export-meta-card">' +
          '<div class="export-meta-grid">' +
            '<div class="export-meta-item"><span>Source Repository</span>' + esc(m.sourceProjectName) + '</div>' +
            '<div class="export-meta-item"><span>Export Version</span>v' + esc(m.exportSequence) + ' (ai-mem v' + esc(m.aiMemVersion) + ')</div>' +
            '<div class="export-meta-item"><span>Exported Date</span>' + esc(new Date(m.exportedAt).toLocaleString()) + '</div>' +
            '<div class="export-meta-item"><span>Covered Through</span>' + esc(untilDate) + ' (' + esc(rangeText) + ')</div>' +
            '<div class="export-meta-item"><span>Contents</span>' + m.observationCount + ' observations · ' + m.handoffCount + ' handoffs</div>' +
          '</div>' +
        '</div>' +
        handoffsHtml +
        obsHtml;

      for (const el of exportPreviewRoot.querySelectorAll('[data-preview-obs]')) {
        el.onclick = () => {
          const id = Number(el.getAttribute('data-preview-obs'));
          if (previewExpanded.has(id)) previewExpanded.delete(id);
          else previewExpanded.add(id);
          renderExportPreview();
        };
      }

      populateImportRepoSelect(m.sourceProjectName);
      exportImportFooter.style.display = projectsCache.length > 0 ? 'grid' : 'none';
    }

    async function handleExportFileSelected(file) {
      if (!file) return;
      setImportStatus('', '');
      importConfirmBox.classList.remove('open');
      previewExpanded.clear();
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await fetch('/api/export/inspect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: bytes,
        });
        const data = await res.json();
        if (!res.ok) {
          loadedExportBytes = null;
          loadedExportPreview = null;
          renderExportPreview();
          setImportStatus('err', data.error || 'Could not parse export file.');
          return;
        }
        loadedExportBytes = bytes;
        loadedExportPreview = data;
        renderExportPreview();
      } catch (err) {
        setImportStatus('err', 'Failed to inspect file: ' + (err && err.message ? err.message : String(err)));
      }
    }

    document.getElementById('openExportViewerBtn').onclick = openShareModal;
    document.getElementById('closeShareModalBtn').onclick = closeShareModal;
    shareModal.onclick = (ev) => {
      if (ev.target === shareModal) closeShareModal();
    };
    exportDropzone.onclick = () => exportFileInput.click();
    exportDropzone.ondragover = (ev) => {
      ev.preventDefault();
      exportDropzone.classList.add('dragover');
    };
    exportDropzone.ondragleave = () => exportDropzone.classList.remove('dragover');
    exportDropzone.ondrop = (ev) => {
      ev.preventDefault();
      exportDropzone.classList.remove('dragover');
      const file = ev.dataTransfer?.files?.[0];
      if (file) handleExportFileSelected(file);
    };
    exportFileInput.onchange = () => {
      const file = exportFileInput.files?.[0];
      if (file) handleExportFileSelected(file);
      exportFileInput.value = '';
    };

    document.getElementById('requestImportBtn').onclick = () => {
      if (!loadedExportPreview || !loadedExportBytes) return;
      const targetOpt = importTargetRepo.options[importTargetRepo.selectedIndex];
      const targetName = targetOpt ? targetOpt.textContent : 'selected repository';
      const m = loadedExportPreview.meta;
      importConfirmText.textContent =
        'Confirm import of ' +
        m.observationCount +
        ' observations & ' +
        m.handoffCount +
        ' handoffs (Export v' +
        m.exportSequence +
        ' from ' +
        m.sourceProjectName +
        ') into "' +
        targetName +
        '"?';
      importConfirmBox.classList.add('open');
    };

    document.getElementById('cancelImportConfirmBtn').onclick = () => {
      importConfirmBox.classList.remove('open');
    };

    document.getElementById('confirmImportBtn').onclick = async () => {
      if (!loadedExportBytes || !importTargetRepo.value) return;
      const targetId = importTargetRepo.value;
      try {
        const res = await fetch(
          '/api/import?project=' + encodeURIComponent(targetId) + '&confirmed=true',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Ai-Mem-Confirm': 'true',
            },
            body: loadedExportBytes,
          }
        );
        const data = await res.json();
        importConfirmBox.classList.remove('open');
        if (!res.ok) {
          setImportStatus('err', data.error || 'Import failed.');
          return;
        }
        setImportStatus(
          'ok',
          'Imported ' +
            data.importedObservations +
            ' observations and ' +
            data.importedHandoffs +
            ' handoffs into ' +
            data.targetProjectName +
            ' (' +
            data.skippedDuplicates +
            ' duplicates skipped).'
        );
        await refreshAll();
      } catch (err) {
        setImportStatus('err', 'Import error: ' + (err && err.message ? err.message : String(err)));
      }
    };

    const livePill = document.getElementById('livePill');
    const es = new EventSource('/api/stream');
    es.onmessage = () => refreshAll();
    es.onerror = () => { livePill.classList.add('offline'); };
    es.onopen = () => { livePill.classList.remove('offline'); };

    refreshAll();
  </script>
</body>
</html>`;
}
