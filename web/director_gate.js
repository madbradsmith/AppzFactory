import { app } from "../../scripts/app.js";

const YELLOW_WARN = "#b58b2a";
const LOCKED_OK = "#2a6f4e";

function syncDirectorGroupColor(graph, accepted) {
  if (!graph?._groups) return;
  for (const group of graph._groups) {
    if (group.title && group.title.toUpperCase().includes("DIRECTOR")) {
      group.color = accepted ? LOCKED_OK : YELLOW_WARN;
    }
  }
  graph.setDirtyCanvas(true, true);
}

function getWidgetValue(node, names) {
  if (!node?.widgets) return "";
  for (const name of names) {
    const w = node.widgets.find((item) => item.name === name);
    if (w && w.value !== undefined && w.value !== null) {
      return String(w.value).trim();
    }
  }
  return node.widgets[0]?.value ? String(node.widgets[0].value).trim() : "";
}

function findInputNodes(graph) {
  const nodes = graph?._nodes || [];
  const storyboardNode = nodes.find(
    (n) => n.comfyClass === "DirectorGateStoryboard" || n.type === "DirectorGateStoryboard"
  );
  const imageNode = nodes.find((n) => n.comfyClass === "LoadImage" || n.type === "LoadImage");
  const audioNode = nodes.find((n) => n.comfyClass === "LoadAudio" || n.type === "LoadAudio");
  return { storyboardNode, imageNode, audioNode };
}

function setWidgetTextForce(widget, node, text) {
  if (!widget) return false;
  widget.value = text;
  if (widget.inputEl) {
    widget.inputEl.value = text;
    widget.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    widget.inputEl.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (typeof widget.callback === "function") {
    try {
      widget.callback(text, app.canvas, node, [0, 0], null);
    } catch (_) {
      try {
        widget.callback(text);
      } catch (_) {}
    }
  }
  node?.setDirtyCanvas?.(true, true);
  return true;
}

function getLinkedSourceNode(graph, node, inputName) {
  if (!graph || !node?.inputs) return null;
  const inp = node.inputs.find((i) => i.name === inputName);
  if (!inp || inp.link == null) return null;
  const link = graph.links?.[inp.link];
  if (!link) return null;
  return graph.getNodeById?.(link.origin_id) || (graph._nodes || []).find((n) => n.id === link.origin_id) || null;
}

function findInputNodesForNode(graph, gateNode) {
  // Prefer the exact LoadImage / LoadAudio wired into THIS tower (supports 12-tower 4x3 racks!)
  const linkedImg = getLinkedSourceNode(graph, gateNode, "image");
  const linkedAud = getLinkedSourceNode(graph, gateNode, "audio");
  if (linkedImg || linkedAud) {
    const storyboardNode =
      linkedImg && (linkedImg.comfyClass === "DirectorGateStoryboard" || linkedImg.type === "DirectorGateStoryboard")
        ? linkedImg
        : null;
    const imageNode = storyboardNode ? null : linkedImg;
    return { storyboardNode, imageNode, audioNode: linkedAud };
  }
  return findInputNodes(graph);
}

function hasValidInputs(graph, gateNode = null) {
  const { storyboardNode, imageNode, audioNode } = gateNode
    ? findInputNodesForNode(graph, gateNode)
    : findInputNodes(graph);
  const audio_name = getWidgetValue(audioNode, ["audio"]);
  let storyboard_images = [];
  let image_name = "";

  if (storyboardNode) {
    const rawSlots = getWidgetValue(storyboardNode, ["slots_json"]);
    try {
      const parsed = JSON.parse(rawSlots || "[]");
      if (Array.isArray(parsed)) {
        storyboard_images = parsed.map((s) => String(s || "").trim()).filter(Boolean);
      }
    } catch {}
    image_name = storyboard_images[0] || "";
  } else {
    image_name = getWidgetValue(imageNode, ["image"]);
    if (image_name && image_name.toLowerCase() !== "example.png") {
      storyboard_images = [image_name];
    }
  }

  const imageReady = storyboard_images.length > 0;
  const audioReady = Boolean(audio_name);
  return { ready: imageReady && audioReady, image_name, storyboard_images, audio_name };
}

function isFusedDirectorGateNode(node) {
  if (!node) return false;
  if (node.comfyClass === "DirectorGateAutoDuration") return true;
  const hasAccept = Boolean(node.widgets?.some((w) => w.name === "accept_settings"));
  const hasPrompt = Boolean(node.widgets?.some((w) => w.name === "text" || w.name === "prompt"));
  const titleMatch = String(node.title || "").toUpperCase().includes("DIRECTOR'S GATE");
  return hasAccept && (hasPrompt || titleMatch);
}

function attachDirectorGateBehavior(node) {
  if (!node || node.__madbradDirectorGateAttached) return;
  if (!isFusedDirectorGateNode(node)) return;
  node.__madbradDirectorGateAttached = true;

  const ownerGraph = () => node.graph || app.graph;

  const acceptWidget = node.widgets?.find((w) => w.name === "accept_settings");
  if (acceptWidget) {
    const origCallback = acceptWidget.callback;
    acceptWidget.callback = function (value) {
      syncDirectorGroupColor(ownerGraph(), Boolean(value));
      if (origCallback) return origCallback.apply(this, arguments);
    };
    setTimeout(() => syncDirectorGroupColor(ownerGraph(), Boolean(acceptWidget.value)), 150);
  }

  let inFlight = false;
  let lastAnalyzedKey = "";

  async function runSuggestPrompt(isManual = false) {
    if (inFlight) return;
    const g = ownerGraph();
    const { ready, image_name, storyboard_images, audio_name } = hasValidInputs(g, node);
    if (!ready) {
      if (isManual) {
        alert("Director's Gate: Load a Reference Image (1A) and Voice Audio (1B) first.");
      }
      return;
    }

    const pairKey = `${storyboard_images.join(",")}|${audio_name}`;
    if (!isManual && pairKey === lastAnalyzedKey) return;

    inFlight = true;
    suggestBtn.name = "⏳ Analyzing Image & Audio...";
    app.graph.setDirtyCanvas(true, true);

    try {
      const resp = await fetch("/director_gate/suggest_prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_name, storyboard_images, audio_name }),
      });
      const data = await resp.json();

      if (!resp.ok || !data.ok) {
        if (isManual) {
          alert(`Director's Gate: ${data.error || "Could not analyze inputs."}`);
        }
        suggestBtn.name = "🔍 Re-Analyze Image + Audio";
        app.graph.setDirtyCanvas(true, true);
        return;
      }

      const promptWidget = node.widgets?.find((w) => w.name === "prompt" || w.name === "text");
      const negWidget = node.widgets?.find((w) => w.name === "negative_prompt");
      setWidgetTextForce(promptWidget, node, data.suggested_prompt || "");
      if (negWidget) {
        setWidgetTextForce(negWidget, node, data.suggested_negative_prompt || "");
      }

      // Reset accept_settings to Yellow Review so director reviews & edits before running
      if (acceptWidget) {
        acceptWidget.value = false;
        syncDirectorGroupColor(app.graph, false);
      }

      lastAnalyzedKey = pairKey;
      const shots = data.shot_count || 1;
      const dur = data.duration_sec ? `${data.duration_sec}s` : "";
      suggestBtn.name = `✅ Auto-Filled (${shots} shot${shots > 1 ? "s" : ""}${dur ? ", " + dur : ""}) — Re-Run`;
      app.graph.setDirtyCanvas(true, true);
    } catch (err) {
      console.error("[DirectorGate] Suggest Prompt error:", err);
      if (isManual) {
        alert(`Director's Gate error: ${err?.message || err}`);
      }
      suggestBtn.name = "🔍 Re-Analyze Image + Audio";
      app.graph.setDirtyCanvas(true, true);
    } finally {
      inFlight = false;
    }
  }

  const suggestBtn = node.addWidget(
    "button",
    "🔍 Waiting for Image + Audio (Auto-Fills)",
    null,
    () => runSuggestPrompt(true)
  );
  suggestBtn.serialize = false;

  // Auto-trigger whenever THIS tower's image + audio are both present and change
  const pollTimer = setInterval(() => {
    const g = ownerGraph();
    if (!g?._nodes?.includes(node)) {
      clearInterval(pollTimer);
      return;
    }
    const { ready, storyboard_images, audio_name } = hasValidInputs(g, node);
    if (ready) {
      const pairKey = `${storyboard_images.join(",")}|${audio_name}`;
      if (pairKey !== lastAnalyzedKey && !inFlight) {
        runSuggestPrompt(false);
      }
    }
  }, 1000);
}

app.registerExtension({
  name: "MadBrad.DirectorGate",
  async nodeCreated(node) {
    attachDirectorGateBehavior(node);
    // Subgraph proxy widgets hydrate asynchronously right after nodeCreated
    setTimeout(() => attachDirectorGateBehavior(node), 250);
  },
  async afterConfigureGraph() {
    for (const node of app.graph?._nodes || []) {
      attachDirectorGateBehavior(node);
      if (node.subgraph?._nodes) {
        for (const inner of node.subgraph._nodes) {
          attachDirectorGateBehavior(inner);
        }
      }
    }
    if (app.graph?.subgraphs && typeof app.graph.subgraphs.values === "function") {
      for (const sg of app.graph.subgraphs.values()) {
        for (const inner of sg._nodes || []) {
          attachDirectorGateBehavior(inner);
        }
      }
    }
  },
});
