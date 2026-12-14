import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const WALL_COLORS = {
  headerBg: "#0a110e",
  headerText: "#f3c969",
  cardBg: "#0f1915",
  cardBorder: "#10b981",
  brollBorder: "#9333ea",
  cardText: "#ecfdf5",
  cardAccent: "#d4a843",
  cardPlaceholder: "#2f5d47",
};

const TAKES_COUNT = 12;
const WALL_SIZE = [920, 920];
const GRID_COLUMNS = 3;

// Map takeNumber (1..12) -> { take_num, filename, subfolder, type, url }
const towerDailiesMap = new Map();
let wallRootRef = null;
let allMuted = true;

function buildViewUrl(filename, type = "output", subfolder = "") {
  if (!filename) return "";
  let name = String(filename);
  let sub = subfolder || "";
  if (!sub && name.includes("/")) {
    const parts = name.split("/");
    name = parts.pop();
    sub = parts.join("/");
  }
  const params = new URLSearchParams({ filename: name, type });
  if (sub) params.set("subfolder", sub);
  return `/view?${params.toString()}`;
}

function openSequencePlayerModal() {
  const takes = Array.from(towerDailiesMap.values()).sort((a, b) => a.take_num - b.take_num);
  if (!takes.length) {
    alert("No rendered takes on the Dailies Wall yet. Render shots on GPU first!");
    return;
  }

  let idx = 0;
  const bg = document.createElement("div");
  bg.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.86);z-index:99999;display:flex;align-items:center;justify-content:center;";

  const box = document.createElement("div");
  box.style.cssText = "width:860px;max-width:94vw;background:#0a110e;border:1px solid #d4a843;border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:10px;font-family:Inter,system-ui,sans-serif;color:#ecfdf5;";

  const top = document.createElement("div");
  top.style.cssText = "display:flex;align-items:center;justify-content:space-between;";
  const titleEl = document.createElement("span");
  titleEl.style.cssText = "font-size:14px;font-weight:800;color:#f3c969;";
  const closeBtn = document.createElement("button");
  closeBtn.textContent = "✕ Close";
  closeBtn.style.cssText = "background:#1e293b;color:#fff;border:1px solid #475569;border-radius:6px;padding:4px 10px;cursor:pointer;font-weight:700;";
  top.append(titleEl, closeBtn);

  const video = document.createElement("video");
  video.controls = true;
  video.autoplay = true;
  video.playsInline = true;
  video.style.cssText = "width:100%;max-height:68vh;background:#000;border-radius:6px;";

  const nav = document.createElement("div");
  nav.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;";
  const prevBtn = document.createElement("button");
  prevBtn.textContent = "⏮ Prev Take";
  const nextBtn = document.createElement("button");
  nextBtn.textContent = "Next Take ⏭";
  const statusEl = document.createElement("span");
  statusEl.style.cssText = "font-size:12px;color:#6ee7b7;";
  for (const b of [prevBtn, nextBtn]) {
    b.style.cssText = "background:#122920;color:#a7f3d0;border:1px solid #10b981;border-radius:6px;padding:6px 12px;cursor:pointer;font-weight:700;font-size:12px;";
  }
  nav.append(prevBtn, statusEl, nextBtn);

  function loadIndex(i) {
    idx = (i + takes.length) % takes.length;
    const t = takes[idx];
    titleEl.textContent = `🎬 LAMB ROUGH CUT — TAKE T${String(t.take_num).padStart(2, "0")} (${idx + 1}/${takes.length})`;
    statusEl.textContent = t.filename;
    video.src = t.url;
    video.play().catch(() => {});
  }

  video.onended = () => {
    if (idx + 1 < takes.length) loadIndex(idx + 1);
  };
  prevBtn.onclick = () => loadIndex(idx - 1);
  nextBtn.onclick = () => loadIndex(idx + 1);
  closeBtn.onclick = () => { video.pause(); bg.remove(); };
  bg.onclick = (e) => { if (e.target === bg) { video.pause(); bg.remove(); } };

  box.append(top, video, nav);
  bg.appendChild(box);
  document.body.appendChild(bg);
  loadIndex(0);
}

function createWallWidget(node) {
  const container = document.createElement("div");
  container.style.cssText = `
    width: ${WALL_SIZE[0]}px;
    height: ${WALL_SIZE[1]}px;
    background: ${WALL_COLORS.cardBg};
    border: 1px solid ${WALL_COLORS.cardBorder};
    border-radius: 8px;
    overflow-y: auto;
    padding: 14px;
    box-sizing: border-box;
    display: grid;
    grid-template-columns: repeat(${GRID_COLUMNS}, 1fr);
    grid-auto-rows: max-content;
    gap: 10px;
    font-family: Inter, system-ui, sans-serif;
  `;

  const header = document.createElement("div");
  header.style.cssText = `
    grid-column: 1 / -1;
    background: ${WALL_COLORS.headerBg};
    color: ${WALL_COLORS.headerText};
    padding: 10px 12px;
    border: 1px solid #1f4d3b;
    border-radius: 6px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-weight: 800;
    font-size: 12px;
  `;

  const btnStyle = "background:#122920;color:#a7f3d0;border:1px solid #10b981;border-radius:5px;padding:4px 9px;font-size:11px;font-weight:700;cursor:pointer;";
  const goldStyle = "background:linear-gradient(180deg,#e7bc58,#c6962d);color:#08110d;border:1px solid #f7d989;border-radius:5px;padding:4px 9px;font-size:11px;font-weight:800;cursor:pointer;";

  header.innerHTML = `
    <span>🎬 EVOLUM STUDIO — DAILIES WALL <span style="margin-left:6px;font-size:9px;font-weight:700;color:#94a3b8;background:#0f1f18;border:1px solid #1f3d2f;border-radius:999px;padding:2px 7px;letter-spacing:0.04em;">Skinned by LAMB</span></span>
    <span id="lamb-rendered-count" style="color:#34d399;">0/${TAKES_COUNT}</span>
    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      <button id="lamb-watch-cut" style="${goldStyle}">▶ Watch Full Cut</button>
      <button id="lamb-export-resolve" style="${goldStyle}">🎞 Export Resolve</button>
      <button id="lamb-download-all" style="${btnStyle}">⬇ All MP4</button>
      <button id="lamb-mute-all" style="${btnStyle}">🔇 Muted</button>
    </div>
  `;
  container.appendChild(header);

  const toast = document.createElement("div");
  toast.id = "lamb-wall-toast";
  toast.style.cssText = "grid-column:1 / -1;display:none;background:#07120e;border:1px solid #d4a843;border-radius:6px;padding:7px 10px;font-size:11px;color:#f3c969;word-break:break-all;";
  container.appendChild(toast);

  const showToast = (msg) => {
    toast.textContent = msg;
    toast.style.display = "block";
  };

  for (let i = 1; i <= TAKES_COUNT; i++) {
    const isBroll = i >= 10;
    const card = document.createElement("div");
    card.setAttribute("data-take-slot", String(i));
    card.style.cssText = `
      background: ${WALL_COLORS.cardBg};
      border: 1px solid ${isBroll ? WALL_COLORS.brollBorder : WALL_COLORS.cardBorder};
      border-radius: 6px;
      padding: 10px;
      min-height: 165px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      color: ${WALL_COLORS.cardText};
    `;
    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:11px;color:${isBroll ? "#d8b4fe" : WALL_COLORS.cardAccent};font-weight:800;">Take T${String(i).padStart(2, "0")}${isBroll ? " · B-ROLL" : ""}</span>
        <span style="font-size:10px;color:#527968;">STANDBY</span>
      </div>
      <div style="flex:1;display:flex;align-items:center;justify-content:center;color:${WALL_COLORS.cardPlaceholder};font-size:11px;border:1px dashed #1f3d2f;border-radius:4px;">
        Awaiting Take T${String(i).padStart(2, "0")}...
      </div>
    `;
    container.appendChild(card);
  }

  header.querySelector("#lamb-watch-cut").onclick = openSequencePlayerModal;

  header.querySelector("#lamb-export-resolve").onclick = async () => {
    const takes = Array.from(towerDailiesMap.values()).sort((a, b) => a.take_num - b.take_num);
    if (!takes.length) {
      showToast("No rendered takes on Dailies Wall yet.");
      return;
    }
    const name = prompt("Project name for DaVinci Resolve export:", "LAMB_Trailer") || "LAMB_Trailer";
    showToast("🎞 Packaging flat Resolve folder + FCP7 XML + Lua script...");
    try {
      const res = await fetch("/lamb/resolve/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_name: name, takes }),
      }).then(r => r.json());
      if (res.ok) {
        showToast(`✅ Resolve Ready (${res.clip_count} clips) → XML: ${res.xml_path} | Lua: ${res.lua_cmd}`);
      } else {
        showToast(`❌ Export failed: ${res.error || "Unknown"}`);
      }
    } catch (err) {
      showToast(`❌ Export error: ${err?.message || err}`);
    }
  };

  header.querySelector("#lamb-download-all").onclick = () => {
    const takes = Array.from(towerDailiesMap.values()).sort((a, b) => a.take_num - b.take_num);
    if (!takes.length) return showToast("No takes to download yet.");
    takes.forEach(t => {
      const a = document.createElement("a");
      a.href = t.url;
      a.download = t.filename;
      a.click();
    });
  };

  const muteBtn = header.querySelector("#lamb-mute-all");
  muteBtn.onclick = () => {
    allMuted = !allMuted;
    muteBtn.textContent = allMuted ? "🔇 Muted" : "🔊 Sound On";
    container.querySelectorAll("video").forEach(v => { v.muted = allMuted; });
  };

  node.addDOMWidget("wall", "wall", container, {
    serialize: false,
    hideOnZoom: false,
  });

  wallRootRef = container;
  return container;
}

function updateWallWithTake(takeNumber, filename, subfolder = "", type = "output") {
  if (!wallRootRef) return;
  const card = wallRootRef.querySelector(`[data-take-slot="${takeNumber}"]`);
  if (!card) return;

  const url = buildViewUrl(filename, type, subfolder);
  towerDailiesMap.set(takeNumber, { take_num: takeNumber, filename, subfolder, type, url });

  const isBroll = takeNumber >= 10;
  card.innerHTML = "";

  const top = document.createElement("div");
  top.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:4px;";
  top.innerHTML = `
    <span style="font-size:11px;color:${isBroll ? "#d8b4fe" : WALL_COLORS.cardAccent};font-weight:800;">Take T${String(takeNumber).padStart(2, "0")}</span>
    <span style="font-size:10px;color:#34d399;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:150px;" title="${filename}">${filename}</span>
  `;

  const video = document.createElement("video");
  video.src = url;
  video.controls = true;
  video.muted = allMuted;
  video.loop = true;
  video.playsInline = true;
  video.style.cssText = "width:100%;max-height:130px;background:#000;border-radius:4px;";

  const controls = document.createElement("div");
  controls.style.cssText = "display:flex;gap:5px;justify-content:space-between;";

  const miniBtn = "flex:1;background:#122920;color:#a7f3d0;border:1px solid #10b981;border-radius:4px;padding:3px 5px;font-size:10px;font-weight:700;cursor:pointer;text-align:center;text-decoration:none;";

  const rerollBtn = document.createElement("button");
  rerollBtn.textContent = "🔁 Re-Roll";
  rerollBtn.style.cssText = miniBtn;
  rerollBtn.onclick = () => {
    const deck = (app.graph?._nodes || []).find(n => n.comfyClass === "LAMBDirectorDeck");
    if (deck && app.canvas?.centerOnNode) app.canvas.centerOnNode(deck);
  };

  const dlLink = document.createElement("a");
  dlLink.href = url;
  dlLink.download = filename;
  dlLink.textContent = "⬇ MP4";
  dlLink.style.cssText = miniBtn;

  controls.append(rerollBtn, dlLink);
  card.append(top, video, controls);

  const count = wallRootRef.querySelector("#lamb-rendered-count");
  if (count) count.textContent = `${towerDailiesMap.size}/${TAKES_COUNT}`;
}

function resolveTakeNumber(nodeId, filename) {
  const mFile = String(filename || "").match(/T(\d{2})|DAILIES[\s_-]*(\d{2})/i);
  if (mFile) {
    const n = parseInt(mFile[1] || mFile[2], 10);
    if (n >= 1 && n <= TAKES_COUNT) return n;
  }
  const rawId = String(nodeId || "");
  const innerId = rawId.includes(":") ? rawId.split(":").pop() : rawId;
  const searchGraph = (g) => {
    for (const n of g?._nodes || []) {
      if (String(n.id) === innerId || String(n.id) === rawId) {
        const m = String(n.title || "").match(/DAILIES[\s_-]*(\d{2})|T(\d{2})/i);
        if (m) return parseInt(m[1] || m[2], 10);
      }
      if (n.subgraph) {
        const sub = searchGraph(n.subgraph);
        if (sub) return sub;
      }
    }
    return null;
  };
  const found = searchGraph(app.graph);
  if (found && found >= 1 && found <= TAKES_COUNT) return found;
  // Next open slot fallback
  for (let i = 1; i <= TAKES_COUNT; i++) {
    if (!towerDailiesMap.has(i)) return i;
  }
  return 1;
}

function handleExecutionComplete(nodeId, output) {
  if (!output) return;
  const media = output.videos || output.gifs || output.images || [];
  if (!Array.isArray(media) || !media.length) return;
  for (const item of media) {
    if (!item || !item.filename) continue;
    const takeNum = resolveTakeNumber(nodeId, item.filename);
    updateWallWithTake(takeNum, item.filename, item.subfolder || "", item.type || "output");
  }
}

app.registerExtension({
  name: "MadBrad.LAMBDailiesWall",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name === "LAMBDailiesWall") {
      const origOnNodeCreated = nodeType.prototype.onNodeCreated;
      nodeType.prototype.onNodeCreated = function () {
        const res = origOnNodeCreated ? origOnNodeCreated.apply(this, arguments) : undefined;
        createWallWidget(this);
        const wallModeWidget = this.widgets?.find(w => w.name === "wall_mode");
        if (wallModeWidget) {
          wallModeWidget.type = "hidden";
          wallModeWidget.computeSize = () => [0, -4];
        }
        return res;
      };
    }
  },
});

api.addEventListener("executed", ({ detail }) => {
  if (!detail) return;
  handleExecutionComplete(detail.nodeId || detail.node, detail.output);
});
