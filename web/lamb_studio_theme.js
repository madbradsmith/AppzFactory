import { app } from "../../scripts/app.js";

const THEME_STYLE_ID = "lamb-studio-theme-css";
const THEME_CSS = `
  .lamb-l2-faceplate {
    width: 100%;
    height: 100%;
    min-height: 290px;
    box-sizing: border-box;
    background: linear-gradient(180deg, #0b1612 0%, #07100c 100%);
    border: 1px solid #d4a843;
    border-radius: 8px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 12px;
    font-family: Inter, system-ui, -apple-system, sans-serif;
    color: #ecfdf5;
    box-shadow: inset 0 0 24px rgba(16, 185, 129, 0.08);
  }
  .lamb-l2-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid #1d3c2e;
    padding-bottom: 8px;
  }
  .lamb-l2-badge {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: #34d399;
  }
  .lamb-l2-led {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #10b981;
    box-shadow: 0 0 8px #10b981;
  }
  .lamb-l2-engine {
    font-size: 10px;
    font-weight: 700;
    color: #f3c969;
    background: #1b170a;
    border: 1px solid #7c5f1f;
    border-radius: 999px;
    padding: 2px 8px;
  }
  .lamb-l2-center {
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .lamb-l2-title {
    font-size: 14px;
    font-weight: 800;
    letter-spacing: 0.05em;
    color: #f3c969;
  }
  .lamb-l2-armed {
    font-size: 18px;
    font-weight: 800;
    color: #ecfdf5;
  }
  .lamb-l2-sub {
    font-size: 11px;
    color: #86b8a2;
  }
  .lamb-l2-pills {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }
  .lamb-l2-pill {
    text-align: center;
    padding: 5px 6px;
    border-radius: 6px;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    background: #0e221a;
    border: 1px solid #1f513d;
    color: #6ee7b7;
  }
  .lamb-l2-pill.broll {
    background: #1f1230;
    border-color: #7e22ce;
    color: #d8b4fe;
  }
  .lamb-l2-dive {
    width: 100%;
    background: linear-gradient(180deg, #e7bc58 0%, #c6962d 100%);
    color: #08110d;
    border: 1px solid #f7d989;
    border-radius: 7px;
    padding: 9px 12px;
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.04em;
    cursor: pointer;
  }
  .lamb-l2-dive:hover { filter: brightness(1.1); }
  .lamb-subgraph-hud {
    position: fixed;
    bottom: 18px;
    left: 18px;
    background: rgba(10, 17, 14, 0.95);
    border: 1px solid #d4a843;
    border-radius: 10px;
    padding: 8px 12px;
    display: none;
    align-items: center;
    gap: 10px;
    z-index: 9999;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.65);
    font-family: Inter, system-ui, sans-serif;
  }
  .lamb-subgraph-hud .back-btn {
    background: linear-gradient(180deg, #e7bc58 0%, #c6962d 100%);
    color: #08110d;
    border: 1px solid #f7d989;
    border-radius: 6px;
    padding: 6px 12px;
    font-size: 11px;
    font-weight: 800;
    cursor: pointer;
  }
  .lamb-subgraph-hud .level-pill {
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    background: #10261d;
    border: 1px solid #10b981;
    color: #6ee7b7;
  }
`;

function ensureThemeStyles() {
  if (document.getElementById(THEME_STYLE_ID)) return;
  const s = document.createElement("style");
  s.id = THEME_STYLE_ID;
  s.textContent = THEME_CSS;
  document.head.appendChild(s);
}

function countArmedTowers(subgraphNode) {
  try {
    const nodes = subgraphNode?.subgraph?._nodes || [];
    if (!nodes.length) return { armed: 0, total: 12 };
    // Count tower subgraphs or SaveVideo nodes not bypassed/muted (mode === 0)
    const towers = nodes.filter(n => /TOWER|T\d{2}|DAILIES/i.test(n.title || ""));
    const pool = towers.length ? towers : nodes;
    const total = Math.min(12, Math.max(1, pool.length));
    const armed = pool.filter(n => (n.mode ?? 0) === 0).length;
    return { armed: Math.min(armed, total), total };
  } catch {
    return { armed: 0, total: 12 };
  }
}

function attachLevel2Faceplate(node) {
  if (!node || !node.title || !node.title.includes("LAMB 12-TOWER STUDIO")) return;
  if ((node.widgets || []).some(w => w.name === "lamb_l2_faceplate")) return;

  ensureThemeStyles();
  node.color = "#0d1b15";
  node.bgcolor = "#08120e";

  const el = document.createElement("div");
  el.className = "lamb-l2-faceplate";
  el.setAttribute("data-lamb-faceplate", "1");

  const stats = countArmedTowers(node);
  el.innerHTML = `
    <div class="lamb-l2-top">
      <span class="lamb-l2-badge"><span class="lamb-l2-led"></span>ENGINE BAY ONLINE</span>
      <span class="lamb-l2-engine">InfiniteTalk · 12 Towers</span>
    </div>
    <div class="lamb-l2-center">
      <div class="lamb-l2-title">LAMB LEVEL 2 ENGINE CORE</div>
      <div class="lamb-l2-armed" data-armed-text="1">${stats.armed} / ${stats.total} TOWERS ACTIVE</div>
      <div class="lamb-l2-sub">Clean 4-Level Nested Subgraph · Zero Noodle Clutter</div>
    </div>
    <div class="lamb-l2-pills">
      <div class="lamb-l2-pill">1ST UNIT A · T01–T03</div>
      <div class="lamb-l2-pill">1ST UNIT B · T04–T06</div>
      <div class="lamb-l2-pill">1ST UNIT C · T07–T09</div>
      <div class="lamb-l2-pill broll">2ND UNIT · B-ROLL T10–T12</div>
    </div>
    <button class="lamb-l2-dive">🔭 DIVE INTO LEVEL 2 (12-TOWER CONSOLE)</button>
  `;

  const diveBtn = el.querySelector(".lamb-l2-dive");
  diveBtn.onclick = (e) => {
    e.stopPropagation();
    if (node.subgraph && app.canvas?.openSubgraph) {
      app.canvas.openSubgraph(node.subgraph, node);
    }
  };

  node.addDOMWidget("lamb_l2_faceplate", "lamb_l2_faceplate", el, {
    serialize: false,
    hideOnZoom: false,
  });

  // Live refresh armed count every 4s
  setInterval(() => {
    if (!el.isConnected) return;
    const s = countArmedTowers(node);
    const txt = el.querySelector('[data-armed-text="1"]');
    if (txt) txt.textContent = `${s.armed} / ${s.total} TOWERS ACTIVE`;
  }, 4000);

  if (app.graph) app.graph.setDirtyCanvas(true, true);
}

function themeNode(node) {
  if (!node) return;
  const cls = node.comfyClass || node.type || "";
  const title = node.title || "";
  if (cls === "LAMBDirectorDeck" || cls === "LAMBDailiesWall") {
    node.color = "#0d1b15";
    node.bgcolor = "#08120e";
  } else if (title.includes("LAMB 12-TOWER STUDIO")) {
    attachLevel2Faceplate(node);
  } else if (/DirectorGate/i.test(cls) || /DIRECTOR/i.test(title)) {
    node.color = "#261f0d";
    node.bgcolor = "#120f08";
  } else if (/LoadImage|LoadAudio|SaveVideo|VHS_VideoCombine/i.test(cls)) {
    node.color = "#0f241c";
    node.bgcolor = "#091510";
  }
}

function ensureSubgraphHUD() {
  if (document.getElementById("lamb-subgraph-hud")) return;
  ensureThemeStyles();

  const hud = document.createElement("div");
  hud.id = "lamb-subgraph-hud";
  hud.className = "lamb-subgraph-hud";
  hud.innerHTML = `
    <button class="back-btn">⬅ BACK TO LEVEL 1 (DIRECTOR'S DECK)</button>
    <span class="level-pill" id="lamb-hud-level">LEVEL 2 • 12-TOWER CONSOLE</span>
  `;

  hud.querySelector(".back-btn").onclick = () => {
    if (app.canvas && app.graph) {
      app.canvas.setGraph(app.graph);
      const deck = (app.graph._nodes || []).find(n => n.comfyClass === "LAMBDirectorDeck");
      if (deck && app.canvas.centerOnNode) {
        app.canvas.centerOnNode(deck);
      }
    }
  };

  document.body.appendChild(hud);

  setInterval(() => {
    const active = app.canvas?.graph;
    const isSub = Boolean(active && app.graph && active !== app.graph);
    hud.style.display = isSub ? "flex" : "none";
    if (isSub) {
      const pill = hud.querySelector("#lamb-hud-level");
      const name = active?.name || "";
      pill.textContent = /T\d{2}|GATE|ENGINE/i.test(name)
        ? `LEVEL 3 • ${name}`
        : "LEVEL 2 • 12-TOWER CONSOLE";
    }
  }, 500);
}

app.registerExtension({
  name: "MadBrad.LAMBStudioTheme",
  async setup() {
    ensureThemeStyles();
    ensureSubgraphHUD();
    // Sweep existing nodes on startup & after workflow load
    setInterval(() => {
      for (const n of app.graph?._nodes || []) {
        if (n.title?.includes("LAMB 12-TOWER STUDIO")) {
          attachLevel2Faceplate(n);
        }
      }
    }, 1500);
  },
  async nodeCreated(node) {
    setTimeout(() => themeNode(node), 60);
  },
  async loadedGraphNode(node) {
    setTimeout(() => themeNode(node), 60);
  },
});
