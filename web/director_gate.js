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
  const imageNode = nodes.find((n) => n.comfyClass === "LoadImage" || n.type === "LoadImage");
  const audioNode = nodes.find((n) => n.comfyClass === "LoadAudio" || n.type === "LoadAudio");
  return { imageNode, audioNode };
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
  const { imageNode, audioNode } = findInputNodes(graph);
  const image_name = getWidgetValue(imageNode, ["image"]);
  const audio_name = getWidgetValue(audioNode, ["audio"]);
  const imageReady = Boolean(image_name && image_name.toLowerCase() !== "example.png");
  const audioReady = Boolean(audio_name);
  return { ready: imageReady && audioReady, image_name, audio_name };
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
      const { ready, image_name, audio_name } = hasValidInputs(app.graph);
      if (!ready) {
        if (isManual) {
          alert("Director's Gate: Load BOTH a Reference Image (1A) and Voice Audio (1B) first.");
        }
        return;
      }

      const pairKey = `${image_name}|${audio_name}`;
      if (!isManual && pairKey === lastAnalyzedKey) return;

      inFlight = true;
      suggestBtn.name = "⏳ Analyzing Image & Audio...";
      app.graph.setDirtyCanvas(true, true);

      try {
        const resp = await fetch("/director_gate/suggest_prompt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image_name, audio_name }),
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
        const faces = data.face_count || 1;
        const dur = data.duration_sec ? `${data.duration_sec}s` : "";
        suggestBtn.name = `✅ Auto-Filled (${faces} face${faces > 1 ? "s" : ""}${dur ? ", " + dur : ""}) — Re-Run`;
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

    // Auto-trigger whenever BOTH image & audio are present and change
    const pollTimer = setInterval(() => {
      if (!app.graph?._nodes?.includes(node)) {
        clearInterval(pollTimer);
        return;
      }
      const { ready, image_name, audio_name } = hasValidInputs(app.graph);
      if (ready) {
        const pairKey = `${image_name}|${audio_name}`;
        if (pairKey !== lastAnalyzedKey && !inFlight) {
          runSuggestPrompt(false);
        }
      }
    }, 1000);
  },
});
