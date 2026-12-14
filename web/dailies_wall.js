import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const WALL_COLORS = {
  headerBg: "#0a110e",
  headerText: "#f3c969",
  cardBg: "#0f1915",
  cardBorder: "#10b981",
  cardText: "#ecfdf5",
  cardAccent: "#d4a843",
  cardPlaceholder: "#2f5d47",
};

const TAKES_COUNT = 12;
const WALL_SIZE = [920, 920];
const GRID_COLUMNS = 3;

const towerDailiesMap = new Map();

function buildViewUrl(filename, type = "input", subfolder = "") {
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

function createWallWidget(node) {
  const container = document.createElement("div");
  container.style.cssText = `
    width: ${WALL_SIZE[0]}px;
    height: ${WALL_SIZE[1]}px;
    background: ${WALL_COLORS.cardBg};
    border: 1px solid ${WALL_COLORS.cardBorder};
    border-radius: 8px;
    overflow-y: auto;
    padding: 16px;
    display: grid;
    grid-template-columns: repeat(${GRID_COLUMNS}, 1fr);
    gap: 12px;
  `;

  const header = document.createElement("div");
  header.style.cssText = `
    grid-column: 1 / -1;
    background: ${WALL_COLORS.headerBg};
    color: ${WALL_COLORS.headerText};
    padding: 12px;
    border-radius: 6px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: bold;
    font-size: 14px;
  `;
  header.innerHTML = `
    <span>🎬 LAMB DAILIES OUTPUT WALL — LEVEL 1</span>
    <span id="rendered-count">0/${TAKES_COUNT}</span>
    <div>
      <button id="download-all" style="margin-right:8px;">⬇ Download All Takes</button>
      <button id="mute-all">🔇 Mute All</button>
    </div>
  `;
  container.appendChild(header);

  for (let i = 1; i <= TAKES_COUNT; i++) {
    const card = document.createElement("div");
    card.style.cssText = `
      background: ${WALL_COLORS.cardBg};
      border: 1px solid ${WALL_COLORS.cardBorder};
      border-radius: 6px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      color: ${WALL_COLORS.cardText};
    `;
    card.innerHTML = `
      <div style="font-size:12px;color:${WALL_COLORS.cardAccent};font-weight:bold;">Take T${String(i).padStart(2, "0")}</div>
      <div style="flex:1;display:flex;align-items:center;justify-content:center;color:${WALL_COLORS.cardPlaceholder};">
        Awaiting Take T${String(i).padStart(2, "0")}...
      </div>
    `;
    container.appendChild(card);
  }

  node.addDOMWidget("wall", "wall", container, {
    serialize: false,
    hideOnZoom: false,
  });

  return container;
}

function updateWallWithTake(wall, takeNumber, filename) {
  const card = wall.children[takeNumber];
  if (!card) return;

  const video = document.createElement("video");
  video.src = buildViewUrl(filename, "output");
  video.controls = true;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.style.cssText = `
    width: 100%;
    height: auto;
    border-radius: 4px;
  `;

  const controls = document.createElement("div");
  controls.style.cssText = `
    display: flex;
    gap: 8px;
    font-size: 12px;
  `;
  controls.innerHTML = `
    <span>${filename}</span>
    <button>🔍 Fullscreen</button>
    <a href="${buildViewUrl(filename, "output")}" download="${filename}">⬇ MP4</a>
  `;

  card.innerHTML = `
    <div style="font-size:12px;color:${WALL_COLORS.cardAccent};font-weight:bold;">Take T${String(takeNumber + 1).padStart(2, "0")}</div>
  `;
  card.appendChild(video);
  card.appendChild(controls);
}

function handleExecutionComplete(nodeId, output) {
  const node = app.graph._nodes.find(n => n.id === nodeId);
  if (!node || node.comfyClass !== "LAMBDailiesWall") return;

  const wall = node.widgets.find(w => w.name === "wall")?.container;
  if (!wall) return;

  for (const [filename, data] of Object.entries(output)) {
    const match = filename.match(/T(\d{2})/i);
    if (match) {
      const takeNumber = parseInt(match[1], 10) - 1;
      if (takeNumber >= 0 && takeNumber < TAKES_COUNT) {
        updateWallWithTake(wall, takeNumber, filename);
        towerDailiesMap.set(takeNumber + 1, filename);
      }
    }
  }

  const count = wall.querySelector("#rendered-count");
  if (count) {
    count.textContent = `${towerDailiesMap.size}/${TAKES_COUNT}`;
  }
}

app.registerExtension({
  name: "MadBrad.LAMBDailiesWall",
  async beforeRegisterNodeDef(nodeType, nodeData, app) {
    if (nodeData.name === "LAMBDailiesWall") {
      nodeType.prototype.onNodeCreated = function () {
        createWallWidget(this);
        const wallModeWidget = this.widgets.find(w => w.name === "wall_mode");
        if (wallModeWidget) {
          wallModeWidget.hide();
        }
      };
    }
  },
});

api.addEventListener("executed", ({ detail }) => {
  const { nodeId, output } = detail;
  handleExecutionComplete(nodeId, output);
});
