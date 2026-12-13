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

function hasValidInputs(graph) {
  const { storyboardNode, imageNode, audioNode } = findInputNodes(graph);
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

app.registerExtension({
  name: "MadBrad.DirectorGate",
  async nodeCreated(node) {
    if (node.comfyClass !== "DirectorGateAutoDuration") return;

    const acceptWidget = node.widgets?.find((w) => w.name === "accept_settings");
    if (acceptWidget) {
      const origCallback = acceptWidget.callback;
      acceptWidget.callback = function (value) {
        syncDirectorGroupColor(app.graph, Boolean(value));
        if (origCallback) return origCallback.apply(this, arguments);
      };
      setTimeout(() => syncDirectorGroupColor(app.graph, Boolean(acceptWidget.value)), 150);
    }

    let inFlight = false;
    let lastAnalyzedKey = "";

    async function runSuggestPrompt(isManual = false) {
      if (inFlight) return;
      const { ready, image_name, storyboard_images, audio_name } = hasValidInputs(app.graph);
      if (!ready) {
        if (isManual) {
          alert("Director's Gate: Load at least 1 Storyboard Shot (1A) and Voice Audio (1B) first.");
        }
        return;
      }

      const pairKey = `${storyboard_images.join(",")}|${audio_name}`;
      if (!isManual && pairKey === lastAnalyzedKey) return;

      inFlight = true;
      suggestBtn.name = "⏳ Analyzing Storyboard & Audio...";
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
          suggestBtn.name = "🔍 Re-Analyze Storyboard + Audio";
          app.graph.setDirtyCanvas(true, true);
          return;
        }

        const promptWidget = node.widgets?.find((w) => w.name === "prompt");
        const negWidget = node.widgets?.find((w) => w.name === "negative_prompt");
        setWidgetTextForce(promptWidget, node, data.suggested_prompt || "");
        setWidgetTextForce(negWidget, node, data.suggested_negative_prompt || "");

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
        suggestBtn.name = "🔍 Re-Analyze Storyboard + Audio";
        app.graph.setDirtyCanvas(true, true);
      } finally {
        inFlight = false;
      }
    }

    const suggestBtn = node.addWidget(
      "button",
      "🔍 Waiting for Storyboard + Audio (Auto-Fills)",
      null,
      () => runSuggestPrompt(true)
    );
    suggestBtn.serialize = false;

    // Auto-trigger whenever Storyboard shots + audio are both present and change
    const pollTimer = setInterval(() => {
      if (!app.graph?._nodes?.includes(node)) {
        clearInterval(pollTimer);
        return;
      }
      const { ready, storyboard_images, audio_name } = hasValidInputs(app.graph);
      if (ready) {
        const pairKey = `${storyboard_images.join(",")}|${audio_name}`;
        if (pairKey !== lastAnalyzedKey && !inFlight) {
          runSuggestPrompt(false);
        }
      }
    }, 1000);
  },
});
