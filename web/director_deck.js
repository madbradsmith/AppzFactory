import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const UNIT_COLUMNS = [
  { id: "U1A", label: "1ST UNIT A", accent: "#10b981", towers: [1, 2, 3], isBroll: false },
  { id: "U1B", label: "1ST UNIT B", accent: "#10b981", towers: [4, 5, 6], isBroll: false },
  { id: "U1C", label: "1ST UNIT C", accent: "#10b981", towers: [7, 8, 9], isBroll: false },
  { id: "U2B", label: "2ND UNIT B-ROLL", accent: "#a855f7", towers: [10, 11, 12], isBroll: true },
];

const PLACEHOLDER_IMAGES = new Set(["", "example.png", "none", "null"]);

// Track rendered video outputs per tower number (1..12) across executions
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

async function uploadMediaToComfy(file) {
  const form = new FormData();
  form.append("image", file, file.name);
  form.append("overwrite", "true");
  form.append("type", "input");
  const resp = await fetch("/upload/image", { method: "POST", body: form });
  if (!resp.ok) {
    throw new Error(`Upload failed (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
}

function getWidget(node, names) {
  if (!node?.widgets) return null;
  for (const name of names) {
    const w = node.widgets.find((item) => item.name === name);
    if (w) return w;
  }
  return null;
}

function setWidgetValue(node, widget, val) {
  if (!widget) return;
  if (widget.options?.values && Array.isArray(widget.options.values)) {
    if (!widget.options.values.includes(val)) {
      widget.options.values.push(val);
    }
  }
  widget.value = val;
  if (widget.inputEl) {
    widget.inputEl.value = val;
    widget.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    widget.inputEl.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (typeof widget.callback === "function") {
    try {
      widget.callback(val, app.canvas, node, [0, 0], null);
    } catch (_) {
      try {
        widget.callback(val);
      } catch (_) {}
    }
  }
  node?.setDirtyCanvas?.(true, true);
}

function getSubgraphNodeAndGraph(rootGraph) {
  const nodes = rootGraph?._nodes || [];
  for (const n of nodes) {
    if (n.subgraph && typeof n.subgraph === "object") {
      const inner = n.subgraph._nodes || n.subgraph.nodes || [];
      if (inner.some((inNode) => /^T\d{2}\s*\/\//i.test(String(inNode.title || "")))) {
        return { hostNode: n, targetGraph: n.subgraph };
      }
    }
  }
  // Fallback: check rootGraph.subgraphs Map (ComfyUI v1 subgraph registry)
  if (rootGraph?.subgraphs && typeof rootGraph.subgraphs.values === "function") {
    for (const sg of rootGraph.subgraphs.values()) {
      const inner = sg._nodes || sg.nodes || [];
      if (inner.some((inNode) => /^T\d{2}\s*\/\//i.test(String(inNode.title || "")))) {
        const hostNode = nodes.find((n) => n.type === sg.id || n.subgraph === sg) || null;
        return { hostNode, targetGraph: sg };
      }
    }
  }
  return { hostNode: null, targetGraph: rootGraph };
}

function discoverTowers(graph) {
  const towers = {};
  for (let i = 1; i <= 12; i++) {
    towers[i] = {
      num: i,
      imageNode: null,
      audioNode: null,
      gateNode: null,
      promptNode: null,
      seedNode: null,
      strengthNode: null,
      outputNode: null,
      allNodes: [],
      ownerGraph: null,
    };
  }
  const { targetGraph } = getSubgraphNodeAndGraph(graph);
  const nodes = targetGraph?._nodes || targetGraph?.nodes || [];
  for (const n of nodes) {
    const title = String(n.title || "");
    const cls = n.type || n.comfyClass || "";
    const tMatch = title.match(/^T(\d{2})\s*\/\//i);
    if (tMatch) {
      const idx = parseInt(tMatch[1], 10);
      if (idx >= 1 && idx <= 12) {
        const tw = towers[idx];
        tw.ownerGraph = targetGraph;
        tw.allNodes.push(n);
        if (cls === "LoadImage") {
          tw.imageNode = n;
        } else if (cls === "LoadAudio") {
          tw.audioNode = n;
        } else if (cls === "CLIPTextEncode" && /Positive Prompt/i.test(title)) {
          tw.promptNode = n;
        } else if (cls === "RandomNoise") {
          tw.seedNode = n;
        } else if (cls === "LTXVImgToVideoInplace") {
          tw.strengthNode = n;
        } else if (cls === "DirectorGateAutoDuration" || /Director's Gate|DIRECTOR'S GATE/i.test(title)) {
          tw.gateNode = n;
        } else if (!tw.gateNode && n.subgraph) {
          tw.gateNode = n;
        }
      }
      continue;
    }
    const dMatch = title.match(/DAILIES\s*(\d{2})/i);
    if (dMatch) {
      const idx = parseInt(dMatch[1], 10);
      if (idx >= 1 && idx <= 12) {
        towers[idx].ownerGraph = targetGraph;
        towers[idx].outputNode = n;
        towers[idx].allNodes.push(n);
      }
    }
  }
  return towers;
}

function getTowerNodes(tower) {
  if (tower.allNodes && tower.allNodes.length) return tower.allNodes;
  return [tower.imageNode, tower.audioNode, tower.gateNode, tower.outputNode].filter(Boolean);
}

function isTowerArmed(tower) {
  const keyNodes = [tower.imageNode, tower.outputNode].filter(Boolean);
  const nodes = keyNodes.length ? keyNodes : getTowerNodes(tower);
  if (!nodes.length) return false;
  return nodes.every((n) => (n.mode ?? 0) === 0);
}

function setTowerArmed(tower, armed) {
  const targetMode = armed ? 0 : 2;
  for (const n of getTowerNodes(tower)) {
    n.mode = targetMode;
    n.setDirtyCanvas?.(true, true);
  }
  if (armed && tower.gateNode) {
    const acceptW = getWidget(tower.gateNode, ["accept_settings"]);
    if (acceptW) setWidgetValue(tower.gateNode, acceptW, true);
  }
  tower.ownerGraph?.setDirtyCanvas?.(true, true);
  app.graph?.setDirtyCanvas?.(true, true);
}

function openLayer2CircuitBoard(towerNum = null) {
  try {
    app.ui?.settings?.setSettingValue?.("Comfy.LinkRenderMode", 0);
    if (app.canvas) app.canvas.links_render_mode = 0;
  } catch (_) {}
  const { hostNode, targetGraph } = getSubgraphNodeAndGraph(app.graph);
  if (hostNode && targetGraph && targetGraph !== app.graph && typeof app.canvas?.openSubgraph === "function") {
    app.canvas.openSubgraph(targetGraph, hostNode);
    setTimeout(() => {
      if (app.canvas) app.canvas.links_render_mode = 0;
      if (towerNum && towerNum >= 1 && towerNum <= 12) {
        const baseY = (towerNum - 1) * 3400 + 100;
        centerCanvasOnRect(40, baseY, 10200, 3100, 40);
      } else {
        centerCanvasOnRect(40, 100, 10200, 3100, 40);
      }
    }, 120);
    return;
  }
}

function getTowerImage(tower) {
  const w = getWidget(tower.imageNode, ["image"]) || tower.imageNode?.widgets?.[0];
  return w?.value ? String(w.value).trim() : "";
}

function getTowerAudio(tower) {
  const w = getWidget(tower.audioNode, ["audio"]) || tower.audioNode?.widgets?.[0];
  return w?.value ? String(w.value).trim() : "";
}

function getTowerPrompt(tower) {
  const pNode = tower.promptNode || tower.gateNode;
  const w = getWidget(pNode, ["text", "prompt"]) || pNode?.widgets?.[0];
  return w?.value ? String(w.value) : "";
}

function hasRealImage(fname) {
  return Boolean(fname) && !PLACEHOLDER_IMAGES.has(String(fname).trim().toLowerCase());
}

function centerCanvasOnRect(x, y, w, h, padding = 40) {
  const canvas = app.canvas;
  if (!canvas?.ds || !canvas?.canvas) return;
  const cw = canvas.canvas.width / (window.devicePixelRatio || 1);
  const ch = canvas.canvas.height / (window.devicePixelRatio || 1);
  if (!cw || !ch) return;
  const scaleX = (cw - padding * 2) / w;
  const scaleY = (ch - padding * 2) / h;
  const scale = Math.min(Math.max(Math.min(scaleX, scaleY), 0.08), 1.15);
  canvas.ds.scale = scale;
  canvas.ds.offset[0] = cw / (2 * scale) - (x + w / 2);
  canvas.ds.offset[1] = ch / (2 * scale) - (y + h / 2);
  canvas.setDirty(true, true);
}

function openPromptModal(tower, unitInfo, onSaved) {
  const existing = document.getElementById("lamb-deck-modal");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "lamb-deck-modal";
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:rgba(4,9,7,0.82);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;";

  const panel = document.createElement("div");
  panel.style.cssText =
    "width:min(680px,92vw);background:#0d1713;border:1px solid #d4a843;border-radius:12px;padding:18px;color:#ecfdf5;box-shadow:0 24px 60px rgba(0,0,0,0.75);display:flex;flex-direction:column;gap:12px;";

  const imgName = getTowerImage(tower);
  const audName = getTowerAudio(tower);
  const promptNode = tower.promptNode || tower.gateNode;
  const seedNode = tower.seedNode || tower.gateNode;
  const strNode = tower.strengthNode || tower.gateNode;
  const promptW = getWidget(promptNode, ["text", "prompt"]) || promptNode?.widgets?.[0];
  const seedW = getWidget(seedNode, ["noise_seed", "seed"]);
  const strW = getWidget(strNode, ["img_strength", "strength"]);
  const acceptW = getWidget(tower.gateNode, ["accept_settings"]);

  const header = document.createElement("div");
  header.style.cssText = "display:flex;justify-content:space-between;align-items:center;";
  header.innerHTML = `<div style="font-weight:800;font-size:15px;color:#f3c969;letter-spacing:0.04em;">T${String(
    tower.num
  ).padStart(2, "0")} // ${unitInfo.label} — DIRECTOR'S GATE</div>`;

  const closeX = document.createElement("button");
  closeX.type = "button";
  closeX.textContent = "×";
  closeX.style.cssText =
    "background:transparent;border:none;color:#94a3b8;font-size:22px;cursor:pointer;line-height:1;";
  closeX.onclick = () => overlay.remove();
  header.appendChild(closeX);
  panel.appendChild(header);

  const meta = document.createElement("div");
  meta.style.cssText = "display:flex;gap:12px;align-items:center;font-size:12px;color:#a7f3d0;";
  if (hasRealImage(imgName)) {
    const thumb = document.createElement("img");
    thumb.src = buildViewUrl(imgName, "input");
    thumb.style.cssText = "width:96px;height:54px;object-fit:cover;border-radius:6px;border:1px solid #2f5d47;";
    meta.appendChild(thumb);
  }
  const metaTxt = document.createElement("div");
  metaTxt.innerHTML = `<div><b>Image:</b> ${imgName || "(none)"}</div><div><b>Audio:</b> ${
    audName || "(none)"
  }</div>`;
  meta.appendChild(metaTxt);
  panel.appendChild(meta);

  const textarea = document.createElement("textarea");
  textarea.value = promptW?.value || "";
  textarea.placeholder = "Write sequential action-first stage direction, or click Auto-Prompt below...";
  textarea.style.cssText =
    "width:100%;height:150px;box-sizing:border-box;background:#07100c;color:#f8fafc;border:1px solid #264d3b;border-radius:8px;padding:10px;font-size:13px;line-height:1.45;resize:vertical;";
  panel.appendChild(textarea);

  const knobsRow = document.createElement("div");
  knobsRow.style.cssText = "display:flex;gap:14px;align-items:center;flex-wrap:wrap;font-size:12px;";

  const seedInput = document.createElement("input");
  seedInput.type = "number";
  seedInput.value = seedW ? seedW.value : 44;
  seedInput.style.cssText =
    "width:90px;background:#07100c;color:#f8fafc;border:1px solid #264d3b;border-radius:6px;padding:5px 8px;";
  const seedLbl = document.createElement("label");
  seedLbl.style.cssText = "display:flex;align-items:center;gap:6px;";
  seedLbl.append("Seed:", seedInput);
  knobsRow.appendChild(seedLbl);

  const strInput = document.createElement("input");
  strInput.type = "number";
  strInput.step = "0.05";
  strInput.min = "0";
  strInput.max = "1";
  strInput.value = strW ? strW.value : 0.85;
  strInput.style.cssText =
    "width:74px;background:#07100c;color:#f8fafc;border:1px solid #264d3b;border-radius:6px;padding:5px 8px;";
  const strLbl = document.createElement("label");
  strLbl.style.cssText = "display:flex;align-items:center;gap:6px;";
  strLbl.append("Img Strength:", strInput);
  knobsRow.appendChild(strLbl);

  const autoBtn = document.createElement("button");
  autoBtn.type = "button";
  autoBtn.textContent = "✨ Auto-Prompt (Analyze Image + Audio)";
  autoBtn.style.cssText =
    "margin-left:auto;background:#1e3a2f;color:#6ee7b7;border:1px solid #10b981;border-radius:6px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;";
  autoBtn.onclick = async () => {
    if (!hasRealImage(imgName) || !audName) {
      alert("Load an image and audio on this shot first.");
      return;
    }
    autoBtn.disabled = true;
    autoBtn.textContent = "⏳ Analyzing...";
    try {
      const resp = await fetch("/director_gate/suggest_prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_name: imgName,
          storyboard_images: [imgName],
          audio_name: audName,
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok && data.suggested_prompt) {
        textarea.value = data.suggested_prompt;
        autoBtn.textContent = "✅ Auto-Filled";
      } else {
        autoBtn.textContent = "⚠️ Analyze Failed";
      }
    } catch (err) {
      console.error("[LAMBDirectorDeck] Auto-prompt error:", err);
      autoBtn.textContent = "⚠️ Error";
    } finally {
      autoBtn.disabled = false;
    }
  };
  knobsRow.appendChild(autoBtn);
  panel.appendChild(knobsRow);

  const footer = document.createElement("div");
  footer.style.cssText = "display:flex;justify-content:flex-end;gap:10px;margin-top:4px;";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.textContent = "Cancel";
  cancelBtn.style.cssText =
    "background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:6px;padding:7px 14px;cursor:pointer;";
  cancelBtn.onclick = () => overlay.remove();

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.textContent = "Save to Tower";
  saveBtn.style.cssText =
    "background:#d4a843;color:#0a0f0d;border:none;border-radius:6px;padding:7px 16px;font-weight:800;cursor:pointer;";
  saveBtn.onclick = () => {
    if (promptW) setWidgetValue(promptNode, promptW, textarea.value);
    if (seedW) setWidgetValue(seedNode, seedW, Number(seedInput.value));
    if (strW) setWidgetValue(strNode, strW, Number(strInput.value));
    if (acceptW) setWidgetValue(tower.gateNode, acceptW, true);
    overlay.remove();
    onSaved?.();
  };
  footer.append(cancelBtn, saveBtn);
  panel.appendChild(footer);

  overlay.appendChild(panel);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
}

function openVideoModal(towerNum, videoInfo) {
  const existing = document.getElementById("lamb-deck-modal");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "lamb-deck-modal";
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:rgba(4,9,7,0.88);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;";

  const panel = document.createElement("div");
  panel.style.cssText =
    "width:min(860px,94vw);background:#0b1210;border:1px solid #d4a843;border-radius:12px;padding:16px;color:#ecfdf5;display:flex;flex-direction:column;gap:10px;";

  const top = document.createElement("div");
  top.style.cssText = "display:flex;justify-content:space-between;align-items:center;";
  top.innerHTML = `<div style="font-weight:800;color:#f3c969;">🎬 DAILIES T${String(towerNum).padStart(
    2,
    "0"
  )} — ${videoInfo.filename}</div>`;
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "×";
  closeBtn.style.cssText = "background:none;border:none;color:#cbd5e1;font-size:24px;cursor:pointer;";
  closeBtn.onclick = () => overlay.remove();
  top.appendChild(closeBtn);
  panel.appendChild(top);

  const video = document.createElement("video");
  video.src = videoInfo.url;
  video.controls = true;
  video.autoplay = true;
  video.loop = true;
  video.style.cssText = "width:100%;max-height:70vh;border-radius:8px;background:#000;";
  panel.appendChild(video);

  const bar = document.createElement("div");
  bar.style.cssText = "display:flex;justify-content:flex-end;";
  const dl = document.createElement("a");
  dl.href = videoInfo.url;
  dl.download = videoInfo.filename;
  dl.textContent = "⬇ Download MP4";
  dl.style.cssText =
    "background:#d4a843;color:#0a0f0d;text-decoration:none;padding:6px 14px;border-radius:6px;font-weight:800;font-size:12px;";
  bar.appendChild(dl);
  panel.appendChild(bar);

  overlay.appendChild(panel);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
}

app.registerExtension({
  name: "MadBrad.LAMBDirectorDeck",

  setup() {
    // Capture live SaveVideo outputs as each Tower finishes rendering (root OR inside Level 2 subgraph)
    api.addEventListener("executed", (ev) => {
      const detail = ev?.detail;
      if (!detail?.node || !detail?.output) return;
      const rawId = String(detail.node);
      const innerId = Number(rawId.includes(":") ? rawId.split(":").pop() : rawId);
      const { targetGraph } = getSubgraphNodeAndGraph(app.graph);
      const searchList = [
        ...(app.graph?._nodes || []),
        ...((targetGraph && targetGraph !== app.graph ? targetGraph._nodes || targetGraph.nodes : []) || []),
      ];
      const graphNode = searchList.find((n) => Number(n.id) === innerId);
      if (!graphNode) return;
      const dMatch = String(graphNode.title || "").match(/DAILIES\s*(\d{2})/i);
      if (!dMatch) return;
      const towerNum = parseInt(dMatch[1], 10);
      const items = detail.output.videos || detail.output.gifs || detail.output.images || [];
      if (items.length > 0) {
        const item = items[0];
        const url = buildViewUrl(item.filename, item.type || "output", item.subfolder || "");
        towerDailiesMap.set(towerNum, { filename: item.filename, url });
        window.dispatchEvent(new CustomEvent("lamb-deck-refresh"));
      }
    });
  },

  async nodeCreated(node) {
    if (node.comfyClass !== "LAMBDirectorDeck") return;

    // Hide deck_layout dropdown so the node is 100% pure studio control surface
    const layoutW = getWidget(node, ["deck_layout"]);
    if (layoutW) {
      layoutW.type = "hidden";
      layoutW.computeSize = () => [0, -4];
    }

    const root = document.createElement("div");
    root.style.cssText = [
      "display:flex",
      "flex-direction:column",
      "gap:10px",
      "width:100%",
      "height:100%",
      "overflow-y:auto",
      "box-sizing:border-box",
      "padding:12px",
      "background:#0a110e",
      "border:2px solid #d4a843",
      "border-radius:10px",
      "font-family:system-ui,-apple-system,sans-serif",
      "color:#ecfdf5",
      "user-select:none",
    ].join(";");

    // Top Master Bar
    const topBar = document.createElement("div");
    topBar.style.cssText =
      "display:flex;align-items:center;justify-content:space-between;gap:10px;padding-bottom:8px;border-bottom:1px solid #1f3d2e;flex-wrap:wrap;";

    const titleWrap = document.createElement("div");
    titleWrap.style.cssText = "display:flex;align-items:center;gap:10px;";
    const brand = document.createElement("div");
    brand.innerHTML = `🎬 EVOLUM STUDIO — DIRECTOR'S DECK <span style="margin-left:8px;font-size:10px;font-weight:700;color:#94a3b8;background:#0f1f18;border:1px solid #1f3d2f;border-radius:999px;padding:2px 8px;letter-spacing:0.04em;">Skinned by LAMB</span>`;
    brand.style.cssText = "font-size:15px;font-weight:900;letter-spacing:0.06em;color:#f3c969;";
    const countBadge = document.createElement("span");
    countBadge.style.cssText =
      "background:#122b20;border:1px solid #10b981;color:#6ee7b7;font-size:11px;font-weight:800;padding:3px 9px;border-radius:999px;";
    titleWrap.append(brand, countBadge);

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;";

    function makeTopBtn(text, bg, border, color, onClick) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.style.cssText = `background:${bg};border:1px solid ${border};color:${color};font-size:11px;font-weight:700;padding:5px 10px;border-radius:6px;cursor:pointer;`;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
      });
      return b;
    }

    const syncAllAudioBtn = makeTopBtn(
      "🎵 Load Audio → All Armed 1st Unit",
      "#13261d",
      "#2a6f4e",
      "#a7f3d0",
      () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "audio/*,.mp3,.wav,.m4a,.ogg,.flac";
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file) return;
          syncAllAudioBtn.textContent = "⏳ Uploading Audio...";
          try {
            const uploaded = await uploadMediaToComfy(file);
            const towers = discoverTowers(app.graph);
            for (let i = 1; i <= 9; i++) {
              const t = towers[i];
              if (t?.audioNode && isTowerArmed(t)) {
                const w = getWidget(t.audioNode, ["audio"]) || t.audioNode.widgets?.[0];
                setWidgetValue(t.audioNode, w, uploaded);
              }
            }
            renderDeck();
          } catch (err) {
            alert(`Audio upload failed: ${err.message}`);
          } finally {
            syncAllAudioBtn.textContent = "🎵 Load Audio → All Armed 1st Unit";
          }
        };
        input.click();
      }
    );

    const autoArmBtn = makeTopBtn(
      "⚡ Auto-Arm Filled / Mute Empty",
      "#1e293b",
      "#475569",
      "#f8fafc",
      () => {
        const towers = discoverTowers(app.graph);
        for (let i = 1; i <= 12; i++) {
          const t = towers[i];
          if (!t) continue;
          setTowerArmed(t, hasRealImage(getTowerImage(t)));
        }
        renderDeck();
      }
    );

    const viewL2Btn = makeTopBtn(
      "⚡ Open Layer 2 (Node Schematic)",
      "#1c1917",
      "#d4a843",
      "#f3c969",
      () => {
        openLayer2CircuitBoard(null);
      }
    );

    const snapL1Btn = makeTopBtn(
      "🎯 Center Layer 1",
      "#1c1917",
      "#78716c",
      "#e7e5e4",
      () => {
        centerCanvasOnRect(node.pos[0], node.pos[1], node.size[0], node.size[1], 36);
      }
    );

    const autoPromptAllBtn = makeTopBtn(
      "✨ Auto-Prompt Armed",
      "#172554",
      "#3b82f6",
      "#bfdbfe",
      async () => {
        const towers = discoverTowers(app.graph);
        const targets = [];
        for (let i = 1; i <= 12; i++) {
          const t = towers[i];
          if (t && isTowerArmed(t) && hasRealImage(getTowerImage(t)) && getTowerAudio(t)) {
            targets.push(t);
          }
        }
        if (!targets.length) {
          alert("Arm at least one tower with a real image + audio first.");
          return;
        }
        autoPromptAllBtn.disabled = true;
        let done = 0;
        autoPromptAllBtn.textContent = `⏳ Auto-Prompting 0/${targets.length}...`;
        for (const t of targets) {
          const imgName = getTowerImage(t);
          const audName = getTowerAudio(t);
          try {
            const resp = await fetch("/director_gate/suggest_prompt", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ image_name: imgName, storyboard_images: [imgName], audio_name: audName }),
            });
            const data = await resp.json();
            const pNode = t.promptNode || t.gateNode;
            if (resp.ok && data.ok && data.suggested_prompt && pNode) {
              const pw = getWidget(pNode, ["text", "prompt"]) || pNode.widgets?.[0];
              const aw = getWidget(t.gateNode, ["accept_settings"]);
              if (pw) setWidgetValue(pNode, pw, data.suggested_prompt);
              if (aw) setWidgetValue(t.gateNode, aw, true);
            }
          } catch (err) {
            console.error(`[LAMBDirectorDeck] Auto-prompt T${t.num} error:`, err);
          }
          done++;
          autoPromptAllBtn.textContent = `⏳ Auto-Prompting ${done}/${targets.length}...`;
        }
        autoPromptAllBtn.disabled = false;
        autoPromptAllBtn.textContent = "✨ Auto-Prompt Armed";
        renderDeck();
      }
    );

    actions.append(syncAllAudioBtn, autoPromptAllBtn, autoArmBtn, viewL2Btn, snapL1Btn);
    actions.dataset.evolumActionBar = "1";
    topBar.append(titleWrap, actions);
    root.appendChild(topBar);
    window.addEventListener("evolum:deck-refresh", () => { try { renderDeck(); } catch (_) {} });

    // 4-Column x 3-Row Studio Grid matching Level 2 exact column layout
    const grid = document.createElement("div");
    grid.style.cssText =
      "display:grid;grid-template-columns:repeat(4, minmax(0, 1fr));gap:10px;width:100%;flex:1;";
    root.appendChild(grid);

    function renderDeck() {
      const towers = discoverTowers(app.graph);
      let armedCount = 0;
      for (let i = 1; i <= 12; i++) {
        if (isTowerArmed(towers[i])) armedCount++;
      }
      countBadge.textContent = `ARMED: ${armedCount} / 12 TOWERS`;

      grid.innerHTML = "";

      for (const col of UNIT_COLUMNS) {
        const colWrap = document.createElement("div");
        colWrap.style.cssText = [
          "display:flex",
          "flex-direction:column",
          "gap:8px",
          "background:#0f1915",
          `border:1px solid ${col.isBroll ? "#4c1d95" : "#1f3d2e"}`,
          "border-radius:8px",
          "padding:8px",
        ].join(";");

        // Column Header
        const colHead = document.createElement("div");
        colHead.style.cssText =
          "display:flex;justify-content:space-between;align-items:center;padding-bottom:4px;border-bottom:1px solid #1e293b;";
        const colTitle = document.createElement("span");
        colTitle.textContent = col.label;
        colTitle.style.cssText = `font-size:11px;font-weight:900;letter-spacing:0.06em;color:${col.accent};`;
        colHead.appendChild(colTitle);

        if (!col.isBroll) {
          const unitAudBtn = document.createElement("button");
          unitAudBtn.type = "button";
          unitAudBtn.textContent = "🎵 Unit Audio";
          unitAudBtn.title = `Upload 1 audio file to all 3 towers in ${col.label}`;
          unitAudBtn.style.cssText =
            "background:#13261d;color:#6ee7b7;border:1px solid #1f5c3e;border-radius:4px;padding:2px 6px;font-size:10px;font-weight:700;cursor:pointer;";
          unitAudBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "audio/*,.mp3,.wav,.m4a,.ogg,.flac";
            input.onchange = async () => {
              const file = input.files?.[0];
              if (!file) return;
              unitAudBtn.textContent = "⏳...";
              try {
                const uploaded = await uploadMediaToComfy(file);
                for (const tNum of col.towers) {
                  const t = towers[tNum];
                  if (t?.audioNode) {
                    const w = getWidget(t.audioNode, ["audio"]) || t.audioNode.widgets?.[0];
                    setWidgetValue(t.audioNode, w, uploaded);
                  }
                }
                renderDeck();
              } catch (err) {
                alert(`Audio upload failed: ${err.message}`);
              } finally {
                unitAudBtn.textContent = "🎵 Unit Audio";
              }
            };
            input.click();
          });
          colHead.appendChild(unitAudBtn);
        } else {
          const silentTag = document.createElement("span");
          silentTag.textContent = "SILENT CLOCK";
          silentTag.style.cssText = "font-size:9px;color:#c084fc;font-weight:700;";
          colHead.appendChild(silentTag);
        }

        colWrap.appendChild(colHead);

        // 3 Shot Cards in this Column
        for (const tNum of col.towers) {
          const tower = towers[tNum];
          const armed = isTowerArmed(tower);
          const imgName = getTowerImage(tower);
          const audName = getTowerAudio(tower);
          const promptTxt = getTowerPrompt(tower);
          const filled = hasRealImage(imgName);
          const daily = towerDailiesMap.get(tNum);

          const card = document.createElement("div");
          card.style.cssText = [
            "display:flex",
            "flex-direction:column",
            "gap:5px",
            "padding:6px",
            "border-radius:7px",
            `background:${armed ? "#11221b" : "#0b110f"}`,
            `border:1px solid ${armed ? (col.isBroll ? "#9333ea" : "#10b981") : "#26322d"}`,
            `opacity:${armed ? "1" : "0.62"}`,
            "transition:all 0.12s ease",
          ].join(";");

          // Card Header Row: T01 + ARM/MUTE + Jump
          const cHead = document.createElement("div");
          cHead.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:4px;";

          const tLabel = document.createElement("span");
          tLabel.textContent = `T${String(tNum).padStart(2, "0")}`;
          tLabel.style.cssText = "font-size:11px;font-weight:900;color:#f3c969;";

          const rightBtns = document.createElement("div");
          rightBtns.style.cssText = "display:flex;align-items:center;gap:4px;";

          const armBtn = document.createElement("button");
          armBtn.type = "button";
          armBtn.textContent = armed ? "● ARMED" : "○ MUTED";
          armBtn.style.cssText = armed
            ? "background:#065f46;color:#ecfdf5;border:1px solid #10b981;border-radius:4px;padding:1px 6px;font-size:9px;font-weight:800;cursor:pointer;"
            : "background:#1e293b;color:#94a3b8;border:1px solid #334155;border-radius:4px;padding:1px 6px;font-size:9px;font-weight:700;cursor:pointer;";
          armBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            setTowerArmed(tower, !armed);
            renderDeck();
          });

          const jumpBtn = document.createElement("button");
          jumpBtn.type = "button";
          jumpBtn.textContent = "⚡";
          jumpBtn.title = `Open Layer 2 Engine Circuit Board for Tower T${String(tNum).padStart(2, "0")}`;
          jumpBtn.style.cssText =
            "background:#1c1917;color:#f3c969;border:1px solid #44403c;border-radius:4px;padding:1px 5px;font-size:10px;cursor:pointer;";
          jumpBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            openLayer2CircuitBoard(tNum);
          });

          rightBtns.append(armBtn, jumpBtn);
          cHead.append(tLabel, rightBtns);
          card.appendChild(cHead);

          // 16:9 Click-to-Upload Stage
          const stage = document.createElement("div");
          stage.style.cssText = [
            "position:relative",
            "aspect-ratio:16/9",
            "width:100%",
            "background:#070e0b",
            `border:1px dashed ${filled ? "#10b981" : "#335244"}`,
            "border-radius:5px",
            "overflow:hidden",
            "display:flex",
            "align-items:center",
            "justify-content:center",
            "cursor:pointer",
          ].join(";");

          if (filled) {
            const img = document.createElement("img");
            img.src = buildViewUrl(imgName, "input");
            img.alt = imgName;
            img.style.cssText = "width:100%;height:100%;object-fit:cover;display:block;";
            stage.appendChild(img);

            const clearBtn = document.createElement("button");
            clearBtn.type = "button";
            clearBtn.textContent = "×";
            clearBtn.title = "Clear image & mute tower";
            clearBtn.style.cssText =
              "position:absolute;top:3px;right:4px;z-index:3;width:18px;height:18px;border:none;border-radius:50%;background:rgba(0,0,0,0.78);color:#f87171;font-size:13px;font-weight:800;cursor:pointer;line-height:16px;padding:0;";
            clearBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              if (tower.imageNode) {
                const w = getWidget(tower.imageNode, ["image"]) || tower.imageNode.widgets?.[0];
                setWidgetValue(tower.imageNode, w, "example.png");
              }
              setTowerArmed(tower, false);
              renderDeck();
            });
            stage.appendChild(clearBtn);
          } else {
            const hint = document.createElement("div");
            hint.innerHTML = `<div style="text-align:center;font-size:11px;font-weight:700;color:#64748b;">+ Click or Drop Shot</div>`;
            stage.appendChild(hint);
          }

          // Live Dailies Play Badge if this tower rendered a take
          if (daily) {
            const playBadge = document.createElement("button");
            playBadge.type = "button";
            playBadge.textContent = "▶ PLAY TAKE";
            playBadge.style.cssText =
              "position:absolute;bottom:4px;right:4px;z-index:4;background:#d4a843;color:#0a0f0d;border:none;border-radius:4px;padding:2px 7px;font-size:9px;font-weight:900;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.6);";
            playBadge.addEventListener("click", (e) => {
              e.stopPropagation();
              openVideoModal(tNum, daily);
            });
            stage.appendChild(playBadge);
          }

          async function handleImageUpload(file) {
            if (!file || !tower.imageNode) return;
            stage.style.opacity = "0.5";
            try {
              const uploaded = await uploadMediaToComfy(file);
              const w = getWidget(tower.imageNode, ["image"]) || tower.imageNode.widgets?.[0];
              setWidgetValue(tower.imageNode, w, uploaded);
              setTowerArmed(tower, true);
              renderDeck();
            } catch (err) {
              alert(`Image upload failed: ${err.message}`);
            } finally {
              stage.style.opacity = "1";
            }
          }

          stage.addEventListener("click", (e) => {
            e.stopPropagation();
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "image/*";
            input.onchange = () => {
              if (input.files?.[0]) handleImageUpload(input.files[0]);
            };
            input.click();
          });
          stage.addEventListener("dragover", (e) => {
            e.preventDefault();
            e.stopPropagation();
            stage.style.borderColor = "#f3c969";
          });
          stage.addEventListener("dragleave", () => {
            stage.style.borderColor = filled ? "#10b981" : "#335244";
          });
          stage.addEventListener("drop", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const f = e.dataTransfer?.files?.[0];
            if (f) handleImageUpload(f);
          });

          card.appendChild(stage);

          // Bottom Strip: Audio Pill + Prompt Button
          const bottomRow = document.createElement("div");
          bottomRow.style.cssText = "display:flex;gap:4px;align-items:center;";

          const audBtn = document.createElement("button");
          audBtn.type = "button";
          const shortAud = audName ? audName.split("/").pop().slice(0, 18) : "Load Audio";
          audBtn.textContent = `🎵 ${shortAud}`;
          audBtn.title = audName || "Click to upload audio for this tower";
          audBtn.style.cssText =
            "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;background:#0a1511;color:#93c5fd;border:1px solid #1e3a5f;border-radius:4px;padding:3px 6px;font-size:10px;cursor:pointer;";
          audBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "audio/*,.mp3,.wav,.m4a,.ogg,.flac";
            input.onchange = async () => {
              const f = input.files?.[0];
              if (!f || !tower.audioNode) return;
              audBtn.textContent = "⏳...";
              try {
                const uploaded = await uploadMediaToComfy(f);
                const w = getWidget(tower.audioNode, ["audio"]) || tower.audioNode.widgets?.[0];
                setWidgetValue(tower.audioNode, w, uploaded);
                renderDeck();
              } catch (err) {
                alert(`Audio upload failed: ${err.message}`);
              }
            };
            input.click();
          });

          const promptBtn = document.createElement("button");
          promptBtn.type = "button";
          promptBtn.textContent = promptTxt.trim() ? "✏️ Prompt ✓" : "✏️ Prompt";
          promptBtn.title = promptTxt.trim() || "Click to edit prompt or run Auto-Prompt";
          promptBtn.style.cssText = promptTxt.trim()
            ? "background:#1e3a2f;color:#6ee7b7;border:1px solid #10b981;border-radius:4px;padding:3px 7px;font-size:10px;font-weight:700;cursor:pointer;white-space:nowrap;"
            : "background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:4px;padding:3px 7px;font-size:10px;font-weight:600;cursor:pointer;white-space:nowrap;";
          promptBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            openPromptModal(tower, col, renderDeck);
          });

          bottomRow.append(audBtn, promptBtn);
          card.appendChild(bottomRow);

          colWrap.appendChild(card);
        }

        grid.appendChild(colWrap);
      }
    }

    node.addDOMWidget("lamb_director_deck", "div", root, {
      serialize: false,
      hideOnZoom: false,
    });

    // Lock comfortable full-screen 4x3 Director's Deck dimensions (zero bottom-row clipping)
    if (node.size[0] < 1380 || node.size[1] < 900) {
      node.setSize([1440, 920]);
    }

    const onRefresh = () => renderDeck();
    window.addEventListener("lamb-deck-refresh", onRefresh);

    // Keep deck synced if user edits a Level 2 tower directly
    const syncTimer = setInterval(() => {
      if (!app.graph?._nodes?.includes(node)) {
        clearInterval(syncTimer);
        window.removeEventListener("lamb-deck-refresh", onRefresh);
        return;
      }
      // Only re-render if no modal is open (so we never steal focus)
      if (!document.getElementById("lamb-deck-modal")) {
        renderDeck();
      }
    }, 3000);

    setTimeout(renderDeck, 180);
  },

  async afterConfigureGraph() {
    const deckNode = (app.graph?._nodes || []).find((n) => n.comfyClass === "LAMBDirectorDeck");
    if (deckNode) {
      setTimeout(() => {
        centerCanvasOnRect(deckNode.pos[0], deckNode.pos[1], deckNode.size[0], deckNode.size[1], 36);
        window.dispatchEvent(new CustomEvent("lamb-deck-refresh"));
      }, 220);
    }
  },
});
