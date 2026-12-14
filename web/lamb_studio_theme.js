import { app } from "../../scripts/app.js";

const THEME_STYLE_ID = "lamb-studio-theme-css";
const CONTAINER_SG_ID = "a1b2c3d4-1212-4a00-8b00-000000001200";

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
    color: #94a3b8;
    background: #0f1f18;
    border: 1px solid #1f3d2f;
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
    cursor: pointer;
    transition: filter 0.15s ease;
  }
  .lamb-l2-pill:hover { filter: brightness(1.18); }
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
  .lamb-subgraph-hud .skin-pill {
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    background: #0f1f18;
    border: 1px solid #1f3d2f;
    color: #94a3b8;
  }
`;

function ensureThemeStyles() {
  if (document.getElementById(THEME_STYLE_ID)) return;
  const s = document.createElement("style");
  s.id = THEME_STYLE_ID;
  s.textContent = THEME_CSS;
  document.head.appendChild(s);
}

function enforceStraightPCBLinks() {
  try {
    app.ui?.settings?.setSettingValue?.("Comfy.LinkRenderMode", 0);
    if (app.canvas) {
      app.canvas.links_render_mode = 0;
    }
  } catch (_) {}
}

function isEngineCoreHost(node) {
  if (!node) return false;
  const title = String(node.title || "");
  return (
    node.type === CONTAINER_SG_ID ||
    title.includes("LAMB 12-TOWER STUDIO") ||
    title.includes("LAMB ENGINE CORE") ||
    title.includes("EVOLUM STUDIO — ENGINE CORE")
  );
}

function centerOnTowerRow(towerNum = 1) {
  const canvas = app.canvas;
  if (!canvas?.ds || !canvas?.canvas) return;
  const cw = canvas.canvas.width / (window.devicePixelRatio || 1);
  const ch = canvas.canvas.height / (window.devicePixelRatio || 1);
  if (!cw || !ch) return;
  const y = (Math.max(1, Math.min(12, towerNum)) - 1) * 3400 + 100;
  const w = 10200;
  const h = 3100;
  const scale = Math.min(Math.max(Math.min((cw - 80) / w, (ch - 80) / h), 0.08), 0.9);
  canvas.ds.scale = scale;
  canvas.ds.offset[0] = cw / (2 * scale) - (40 + w / 2);
  canvas.ds.offset[1] = ch / (2 * scale) - (y + h / 2);
  canvas.setDirty(true, true);
}

function openLayer2Schematic(node, towerNum = 1) {
  enforceStraightPCBLinks();
  const host = node || (app.graph?._nodes || []).find(isEngineCoreHost);
  const sg = host?.subgraph || app.graph?.subgraphs?.get?.(CONTAINER_SG_ID);
  if (!sg) return false;
  if (typeof app.canvas?.openSubgraph === "function" && host) {
    app.canvas.openSubgraph(sg, host);
  } else if (typeof app.canvas?.setGraph === "function") {
    app.canvas.setGraph(sg);
  } else {
    return false;
  }
  setTimeout(() => {
    enforceStraightPCBLinks();
    centerOnTowerRow(towerNum);
  }, 110);
  return true;
}

window.LAMB_OPEN_ENGINE_CIRCUIT_BOARD = (_unitType = "1st", towerNum = null) => {
  const t = towerNum || (_unitType === "2nd" ? 10 : 1);
  return openLayer2Schematic(null, t);
};

function countArmedTowers(subgraphNode) {
  try {
    const nodes = subgraphNode?.subgraph?._nodes || [];
    if (!nodes.length) return { armed: 0, total: 12 };
    const dailies = nodes.filter(n => /DAILIES\s*\d{2}/i.test(n.title || ""));
    const pool = dailies.length ? dailies : nodes;
    const total = Math.min(12, Math.max(1, pool.length));
    const armed = pool.filter(n => (n.mode ?? 0) === 0).length;
    return { armed: Math.min(armed, total), total };
  } catch {
    return { armed: 0, total: 12 };
  }
}

function attachEngineCoreFaceplate(node) {
  if (!isEngineCoreHost(node)) return;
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
      <span class="lamb-l2-badge"><span class="lamb-l2-led"></span>ENGINE CORE ONLINE</span>
      <span class="lamb-l2-engine">Skinned by LAMB</span>
    </div>
    <div class="lamb-l2-center">
      <div class="lamb-l2-title">EVOLUM STUDIO ENGINE</div>
      <div class="lamb-l2-armed" data-armed-text="1">${stats.armed} / ${stats.total} TOWERS ACTIVE</div>
      <div class="lamb-l2-sub">True 2-Layer · Direct to Full 12-Tower Node Schematic</div>
    </div>
    <div class="lamb-l2-pills">
      <div class="lamb-l2-pill" data-tower="1" title="Jump to Tower T01 (1st Unit A)">1ST UNIT A · T01–T03</div>
      <div class="lamb-l2-pill" data-tower="4" title="Jump to Tower T04 (1st Unit B)">1ST UNIT B · T04–T06</div>
      <div class="lamb-l2-pill" data-tower="7" title="Jump to Tower T07 (1st Unit C)">1ST UNIT C · T07–T09</div>
      <div class="lamb-l2-pill broll" data-tower="10" title="Jump to Tower T10 (2nd Unit B-Roll)">2ND UNIT · B-ROLL T10–T12</div>
    </div>
    <button class="lamb-l2-dive" data-tower="1">⚡ OPEN LAYER 2: NORMAL NODE SCHEMATIC</button>
  `;

  el.querySelectorAll("[data-tower]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const t = parseInt(btn.getAttribute("data-tower") || "1", 10);
      openLayer2Schematic(node, t);
    };
  });

  node.addDOMWidget("lamb_l2_faceplate", "lamb_l2_faceplate", el, {
    serialize: false,
    hideOnZoom: false,
  });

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
  } else if (isEngineCoreHost(node)) {
    attachEngineCoreFaceplate(node);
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
    <button class="back-btn">⬅ BACK TO LAYER 1 (EVOLUM STUDIO)</button>
    <span class="level-pill" id="lamb-hud-level">LAYER 2 • NORMAL NODE SCHEMATIC (12 TOWERS)</span>
    <span class="skin-pill">Skinned by LAMB</span>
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
    if (isSub && app.canvas && app.canvas.links_render_mode !== 0) {
      app.canvas.links_render_mode = 0;
    }
  }, 500);
}

app.registerExtension({
  name: "MadBrad.LAMBStudioTheme",
  async setup() {
    ensureThemeStyles();
    ensureSubgraphHUD();
    enforceStraightPCBLinks();
    setInterval(() => {
      for (const n of app.graph?._nodes || []) {
        if (isEngineCoreHost(n)) {
          attachEngineCoreFaceplate(n);
        }
      }
    }, 1500);
  },
  async nodeCreated(node) {
    setTimeout(() => themeNode(node), 60);
  },
});
