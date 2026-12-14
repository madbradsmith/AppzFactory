import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const STYLE_ID = "lamb-gpu-bar-styles";
const GPU_BAR_CSS = `
  .lamb-gpu-bar-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: linear-gradient(180deg, #0b1612 0%, #07100c 100%);
    border: 1px solid #10b981;
    border-radius: 8px;
    padding: 8px 10px;
    margin-bottom: 8px;
    font-family: Inter, system-ui, -apple-system, sans-serif;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
  }
  .lamb-gpu-bar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .lamb-gpu-pill {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 4px 10px;
    border-radius: 999px;
    background: #091a14;
    border: 1px solid #10b981;
    color: #34d399;
    white-space: nowrap;
  }
  .lamb-gpu-pill.online {
    background: #1f2a12;
    border-color: #f3c969;
    color: #f3c969;
  }
  .lamb-gpu-url {
    flex: 1;
    min-width: 190px;
    background: #060d0a;
    border: 1px solid #1f4d3b;
    border-radius: 6px;
    padding: 5px 9px;
    color: #ecfdf5;
    font-size: 11px;
    outline: none;
  }
  .lamb-gpu-url:focus { border-color: #10b981; }
  .lamb-gpu-btn {
    background: #122920;
    border: 1px solid #10b981;
    border-radius: 6px;
    padding: 5px 10px;
    color: #a7f3d0;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
  }
  .lamb-gpu-btn:hover { filter: brightness(1.15); }
  .lamb-gpu-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .lamb-gpu-btn.gold {
    background: linear-gradient(180deg, #e7bc58 0%, #c6962d 100%);
    border-color: #f7d989;
    color: #08110d;
  }
  .lamb-gpu-btn.red {
    background: #5c1616;
    border-color: #ef4444;
    color: #fecaca;
  }
  .lamb-gpu-ticker {
    font-size: 11px;
    color: #9ae6c5;
    background: #060d0a;
    border: 1px solid #163629;
    border-radius: 5px;
    padding: 4px 8px;
    display: none;
  }
  .lamb-gpu-ticker.show { display: block; }
  .lamb-gpu-modal-bg {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.72);
    z-index: 99999;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .lamb-gpu-modal {
    width: 440px;
    max-width: 92vw;
    background: #0a1410;
    border: 1px solid #d4a843;
    border-radius: 10px;
    padding: 16px;
    color: #ecfdf5;
    font-family: Inter, system-ui, sans-serif;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.75);
  }
  .lamb-gpu-modal h3 {
    margin: 0;
    font-size: 14px;
    color: #f3c969;
  }
  .lamb-gpu-modal label {
    font-size: 11px;
    color: #9ae6c5;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .lamb-gpu-modal input[type="text"],
  .lamb-gpu-modal input[type="password"],
  .lamb-gpu-modal select {
    background: #060d0a;
    border: 1px solid #1f4d3b;
    border-radius: 6px;
    padding: 6px 8px;
    color: #ecfdf5;
    font-size: 12px;
  }
`;

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement("style");
  s.id = STYLE_ID;
  s.textContent = GPU_BAR_CSS;
  document.head.appendChild(s);
}

let activeInstanceId = null;
let currentJobPoll = null;

function openConfigModal(onSaved) {
  fetch("/lamb/gpu/config")
    .then(r => r.json())
    .then(cfg => {
      const bg = document.createElement("div");
      bg.className = "lamb-gpu-modal-bg";

      const box = document.createElement("div");
      box.className = "lamb-gpu-modal";
      box.innerHTML = `
        <h3>⚙ LAMB Cloud GPU Settings (Vast.ai Bridge)</h3>
        <label>
          Vast.ai API Key ${cfg.has_vast_key ? `(saved: ${cfg.vast_api_key})` : "(not set)"}
          <input id="lamb-cfg-key" type="password" placeholder="Paste Vast.ai API key (leave blank to keep current)" />
        </label>
        <label>
          Remote ComfyUI URL (optional direct tunnel / proxy)
          <input id="lamb-cfg-url" type="text" value="${cfg.remote_url || ""}" placeholder="http://127.0.0.1:18188 or https://..." />
        </label>
        <label>
          Vast.ai Template Hash (optional — defaults to vastai/comfy:latest)
          <input id="lamb-cfg-tmpl" type="text" value="${cfg.vast_template_hash || ""}" placeholder="e.g. your LAMB RTX 5090 template hash" />
        </label>
        <label>
          Preferred GPU Tier
          <select id="lamb-cfg-gpu">
            <option value="RTX 5090" ${cfg.gpu_preference === "RTX 5090" ? "selected" : ""}>RTX 5090 (Fastest · 32GB VRAM)</option>
            <option value="RTX 4090" ${cfg.gpu_preference === "RTX 4090" ? "selected" : ""}>RTX 4090 (Budget · 24GB VRAM)</option>
            <option value="A100" ${cfg.gpu_preference === "A100" ? "selected" : ""}>A100 (80GB VRAM)</option>
          </select>
        </label>
        <label style="flex-direction:row;align-items:center;gap:8px;cursor:pointer;">
          <input id="lamb-cfg-autostop" type="checkbox" ${cfg.auto_stop ? "checked" : ""} />
          <span>Auto-Stop / Destroy Vast.ai GPU when render finishes</span>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px;">
          <button id="lamb-cfg-cancel" class="lamb-gpu-btn">Cancel</button>
          <button id="lamb-cfg-save" class="lamb-gpu-btn gold">💾 Save Settings</button>
        </div>
      `;
      bg.appendChild(box);
      document.body.appendChild(bg);

      box.querySelector("#lamb-cfg-cancel").onclick = () => bg.remove();
      bg.onclick = (e) => { if (e.target === bg) bg.remove(); };
      box.querySelector("#lamb-cfg-save").onclick = async () => {
        const payload = {
          remote_url: box.querySelector("#lamb-cfg-url").value.trim(),
          vast_template_hash: box.querySelector("#lamb-cfg-tmpl").value.trim(),
          gpu_preference: box.querySelector("#lamb-cfg-gpu").value,
          auto_stop: box.querySelector("#lamb-cfg-autostop").checked,
        };
        const rawKey = box.querySelector("#lamb-cfg-key").value.trim();
        if (rawKey) payload.vast_api_key = rawKey;
        await fetch("/lamb/gpu/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        bg.remove();
        if (onSaved) onSaved(payload.remote_url);
      };
    })
    .catch(() => {});
}

function buildGPUBar() {
  ensureStyles();
  const wrap = document.createElement("div");
  wrap.className = "lamb-gpu-bar-wrap";
  wrap.setAttribute("data-lamb-gpu-bar", "1");

  const row = document.createElement("div");
  row.className = "lamb-gpu-bar-row";

  const pill = document.createElement("span");
  pill.className = "lamb-gpu-pill";
  pill.textContent = "● LOCAL $0 SANDBOX";

  const urlInput = document.createElement("input");
  urlInput.className = "lamb-gpu-url";
  urlInput.placeholder = "Remote GPU ComfyUI URL (e.g. http://127.0.0.1:18188)";

  const connectBtn = document.createElement("button");
  connectBtn.className = "lamb-gpu-btn";
  connectBtn.textContent = "🔌 Connect";

  const renderBtn = document.createElement("button");
  renderBtn.className = "lamb-gpu-btn gold";
  renderBtn.textContent = "🚀 RENDER ON GPU";

  const spinBtn = document.createElement("button");
  spinBtn.className = "lamb-gpu-btn";
  spinBtn.textContent = "⚡ Spin Up 5090";

  const killBtn = document.createElement("button");
  killBtn.className = "lamb-gpu-btn red";
  killBtn.textContent = "🛑 KILL GPU";
  killBtn.disabled = true;

  const cfgBtn = document.createElement("button");
  cfgBtn.className = "lamb-gpu-btn";
  cfgBtn.textContent = "⚙ GPU";
  cfgBtn.title = "Vast.ai API Key, Template & Auto-Stop Settings";

  const ticker = document.createElement("div");
  ticker.className = "lamb-gpu-ticker";

  const setTicker = (msg, show = true) => {
    ticker.textContent = msg;
    ticker.classList.toggle("show", show);
  };

  async function refreshStatus() {
    try {
      const st = await fetch("/lamb/gpu/status").then(r => r.json());
      if (st.remote_url && !urlInput.value) urlInput.value = st.remote_url;
      activeInstanceId = st.active_instance_id || null;
      killBtn.disabled = !activeInstanceId;

      const dph = (st.instances && st.instances[0] && st.instances[0].dph_total)
        ? ` · $${st.instances[0].dph_total}/hr`
        : "";
      if (st.connected) {
        pill.className = "lamb-gpu-pill online";
        pill.textContent = `● ${st.gpu_name || "GPU ONLINE"}${dph}`;
      } else if (activeInstanceId) {
        pill.className = "lamb-gpu-pill online";
        pill.textContent = `● VAST #${activeInstanceId} STARTING${dph}`;
      } else {
        pill.className = "lamb-gpu-pill";
        pill.textContent = "● LOCAL $0 SANDBOX";
      }
    } catch {
      // Ignore transient poll error
    }
  }

  connectBtn.onclick = async () => {
    const u = urlInput.value.trim();
    setTicker(u ? `Connecting to ${u}...` : "Clearing remote URL (returning to Local $0 Sandbox)...");
    await fetch("/lamb/gpu/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ remote_url: u }),
    });
    await refreshStatus();
    setTicker(pill.classList.contains("online") ? `Connected: ${pill.textContent}` : "Not reachable yet — check URL/tunnel.");
  };

  renderBtn.onclick = async () => {
    const u = urlInput.value.trim();
    if (!u) {
      setTicker("Paste your Vast.ai ComfyUI URL and click Connect first (or click ⚡ Spin Up 5090).");
      return;
    }
    renderBtn.disabled = true;
    setTicker("📦 Packaging armed shots & uploading local media to GPU...");
    try {
      const p = await app.graphToPrompt();
      const resp = await fetch("/lamb/gpu/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: p.output, remote_url: u }),
      }).then(r => r.json());

      if (!resp.ok) {
        setTicker(`❌ Dispatch failed: ${resp.error || "Unknown error"}`);
        renderBtn.disabled = false;
        return;
      }

      setTicker(`🚀 Queued on GPU (${resp.uploaded_count || 0} asset(s) uploaded) · Job ${resp.job_id}...`);
      if (currentJobPoll) clearInterval(currentJobPoll);
      currentJobPoll = setInterval(async () => {
        try {
          const j = await fetch(`/lamb/gpu/job/${resp.job_id}`).then(r => r.json());
          const takesCount = (j.takes || []).length;
          setTicker(`🎬 GPU Status: ${String(j.status || "").toUpperCase()} · ${j.elapsed_s || 0}s · ${takesCount} take(s) synced to Dailies Wall`);
          if (["completed", "error", "timeout"].includes(j.status)) {
            clearInterval(currentJobPoll);
            currentJobPoll = null;
            renderBtn.disabled = false;
            if (j.error) setTicker(`❌ ${j.error}`);
            refreshStatus();
          }
        } catch {
          // Keep polling
        }
      }, 2000);
    } catch (err) {
      setTicker(`❌ Error: ${err?.message || err}`);
      renderBtn.disabled = false;
    }
  };

  spinBtn.onclick = async () => {
    if (!confirm("Spin up a Vast.ai GPU instance now?")) return;
    spinBtn.disabled = true;
    setTicker("⚡ Searching cheapest verified Vast.ai GPU offer...");
    try {
      const res = await fetch("/lamb/gpu/vast/spinup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }).then(r => r.json());
      if (res.ok) {
        setTicker(`⚡ Instance #${res.instance_id} (${res.gpu_name} · $${res.dph_total}/hr) booting!`);
        await refreshStatus();
      } else {
        setTicker(`❌ Spin-up failed: ${res.error || "Check GPU Config"}`);
      }
    } catch (err) {
      setTicker(`❌ Spin-up error: ${err?.message || err}`);
    } finally {
      spinBtn.disabled = false;
    }
  };

  killBtn.onclick = async () => {
    if (!activeInstanceId) return;
    if (!confirm(`DESTROY Vast.ai GPU instance #${activeInstanceId} immediately?`)) return;
    killBtn.disabled = true;
    setTicker(`🛑 Destroying Vast.ai instance #${activeInstanceId}...`);
    try {
      const res = await fetch("/lamb/gpu/vast/kill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instance_id: activeInstanceId }),
      }).then(r => r.json());
      setTicker(res.ok ? `✅ GPU #${res.instance_id} destroyed ($0/hr).` : `❌ Kill failed: ${res.error || "Unknown"}`);
      await refreshStatus();
    } catch (err) {
      setTicker(`❌ Kill error: ${err?.message || err}`);
    }
  };

  cfgBtn.onclick = () => openConfigModal((newUrl) => {
    if (typeof newUrl === "string") urlInput.value = newUrl;
    refreshStatus();
  });

  row.append(pill, urlInput, connectBtn, renderBtn, spinBtn, killBtn, cfgBtn);
  wrap.append(row, ticker);

  refreshStatus();
  setInterval(refreshStatus, 25000);
  return wrap;
}

function mountOnDeckNode(node) {
  if (!node || node.comfyClass !== "LAMBDirectorDeck") return;
  const domWidget = (node.widgets || []).find(w => w.element && w.element instanceof HTMLElement);
  if (domWidget && domWidget.element) {
    if (domWidget.element.querySelector('[data-lamb-gpu-bar="1"]')) return;
    domWidget.element.prepend(buildGPUBar());
    return;
  }
  if ((node.widgets || []).some(w => w.name === "lamb_gpu_bar")) return;
  node.addDOMWidget("lamb_gpu_bar", "lamb_gpu_bar", buildGPUBar(), {
    serialize: false,
    hideOnZoom: false,
  });
}

app.registerExtension({
  name: "MadBrad.LAMBGPUBridge",
  async nodeCreated(node) {
    if (node.comfyClass === "LAMBDirectorDeck") {
      setTimeout(() => mountOnDeckNode(node), 180);
    }
  },
});

// Forward remote downloaded MP4 takes directly into Card 3 Dailies Wall
api.addEventListener("lamb_remote_take", ({ detail }) => {
  if (!detail || !detail.filename) return;
  api.dispatchCustomEvent("executed", {
    node: detail.node_id,
    nodeId: detail.node_id,
    output: {
      videos: [{
        filename: detail.filename,
        subfolder: detail.subfolder || "",
        type: detail.type || "output",
      }],
    },
  });
});
