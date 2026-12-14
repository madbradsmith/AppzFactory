import { app } from "../../scripts/app.js";

class LAMBStudioTheme {
  constructor() {
    this.themeName = "MadBrad.LAMBStudioTheme";
    this.init();
  }

  init() {
    this.injectStyles();
    this.setupLevel1Faceplate();
    this.setupSubgraphHUD();
    this.applyNodeColors();
  }

  injectStyles() {
    const style = document.createElement("style");
    style.textContent = `
      .lamb-studio-faceplate {
        position: absolute;
        bottom: 0;
        left: 0;
        right: 0;
        background: #0a110e;
        border-top: 1px solid #2f5d47;
        padding: 12px;
        display: flex;
        align-items: center;
        gap: 16px;
        z-index: 1000;
      }
      .lamb-studio-faceplate .led {
        width: 12px;
        height: 12px;
        border-radius: 50%;
        background: #10b981;
        box-shadow: 0 0 8px #10b981;
      }
      .lamb-studio-faceplate .status {
        color: #f3c969;
        font-size: 14px;
        font-weight: 500;
      }
      .lamb-studio-faceplate .pill {
        padding: 4px 8px;
        border-radius: 12px;
        font-size: 12px;
        font-weight: 500;
        background: #1e3a2f;
        color: #6ee7b7;
      }
      .lamb-studio-faceplate .pill.broll {
        background: #9333ea;
        color: #e9d5ff;
      }
      .lamb-studio-faceplate .dive-btn {
        margin-left: auto;
        background: #d4a843;
        color: #0a110e;
        border: none;
        border-radius: 6px;
        padding: 8px 16px;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
      }
      .lamb-studio-hud {
        position: fixed;
        bottom: 16px;
        left: 16px;
        background: #0a110e;
        border: 1px solid #2f5d47;
        border-radius: 8px;
        padding: 8px 12px;
        display: flex;
        align-items: center;
        gap: 12px;
        z-index: 1000;
      }
      .lamb-studio-hud .back-btn {
        background: #d4a843;
        color: #0a110e;
        border: none;
        border-radius: 4px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .lamb-studio-hud .level-pill {
        padding: 4px 8px;
        border-radius: 12px;
        font-size: 12px;
        font-weight: 500;
        background: #1e3a2f;
        color: #6ee7b7;
      }
    `;
    document.head.appendChild(style);
  }

  setupLevel1Faceplate() {
    app.graph.onNodeCreated = (node) => {
      if (node.title?.includes("LAMB 12-TOWER STUDIO")) {
        const faceplate = document.createElement("div");
        faceplate.className = "lamb-studio-faceplate";
        
        const led = document.createElement("div");
        led.className = "led";
        faceplate.appendChild(led);

        const status = document.createElement("div");
        status.className = "status";
        status.textContent = "ENGINE ONLINE";
        faceplate.appendChild(status);

        const armedStatus = document.createElement("div");
        armedStatus.className = "status";
        armedStatus.textContent = "6 / 12 TOWERS ARMED";
        faceplate.appendChild(armedStatus);

        const pills = ["1A", "1B", "1C", "B-ROLL"].map(label => {
          const pill = document.createElement("div");
          pill.className = `pill ${label === "B-ROLL" ? "broll" : ""}`;
          pill.textContent = label;
          return pill;
        });
        pills.forEach(p => faceplate.appendChild(p));

        const diveBtn = document.createElement("button");
        diveBtn.className = "dive-btn";
        diveBtn.innerHTML = "🔭 DIVE INTO LEVEL 2 (12-TOWER CONSOLE)";
        diveBtn.onclick = () => app.canvas.openSubgraph(node.subgraph, node);
        faceplate.appendChild(diveBtn);

        node.addControl(faceplate, { serialize: false, hideOnZoom: false });
      }
    };
  }

  setupSubgraphHUD() {
    const hud = document.createElement("div");
    hud.className = "lamb-studio-hud";
    hud.style.display = "none";

    const backBtn = document.createElement("button");
    backBtn.className = "back-btn";
    backBtn.textContent = "⬅ BACK TO LEVEL 1 (DIRECTOR'S DECK)";
    backBtn.onclick = () => {
      app.canvas.setGraph(app.graph);
      app.canvas.centerOnNode("LAMBDirectorDeck");
    };
    hud.appendChild(backBtn);

    const levelPill = document.createElement("div");
    levelPill.className = "level-pill";
    hud.appendChild(levelPill);

    document.body.appendChild(hud);

    app.canvas.onGraphChanged = () => {
      const isSubgraph = app.canvas.graph !== app.graph;
      hud.style.display = isSubgraph ? "flex" : "none";
      if (isSubgraph) {
        const level = app.canvas.graph.title?.includes("FUSED GATE") ? 3 : 2;
        levelPill.textContent = `LEVEL ${level} • ${level === 2 ? "12-TOWER CONSOLE" : "FUSED GATE + ENGINE"}`;
      }
    };
  }

  applyNodeColors() {
    const lambNodeTypes = ["LoadImage", "LoadAudio", "Director's Gate", "SaveVideo"];
    app.graph.onNodeCreated = (node) => {
      if (lambNodeTypes.includes(node.type) && app.canvas.graph !== app.graph) {
        node.color = "#0a110e";
        node.bgcolor = "#d4a843";
      }
    };
  }
}

app.registerExtension(new LAMBStudioTheme());
