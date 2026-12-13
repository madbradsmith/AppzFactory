import { app } from "../../scripts/app.js";

const YELLOW_WARN = "#b58b2a";
const LOCKED_OK = "#2a6f4e";
const LTX_SUBGRAPH_TYPE = "3458504c-2bd1-4267-8722-6f2478115b42";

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

function findWorkflowNodes(graph) {
  const nodes = graph?._nodes || [];
  const imageNode = nodes.find((n) => n.comfyClass === "LoadImage" || n.type === "LoadImage");
  const audioNode = nodes.find((n) => n.comfyClass === "LoadAudio" || n.type === "LoadAudio");
  const engineNode = nodes.find(
    (n) =>
      n.type === LTX_SUBGRAPH_TYPE ||
      (n.title && n.title.toUpperCase().includes("LTX-2.0 AUDIO-TO-VIDEO"))
  );
  return { imageNode, audioNode, engineNode };
}

function findPositivePromptWidget(engineNode) {
  if (!engineNode?.widgets) return null;
  const exact = engineNode.widgets.find(
    (w) =>
      w.name === "text" ||
      w.label === "text" ||
      w.name === "prompt" ||
      w.name === "positive_prompt"
  );
  if (exact) return exact;
  const textareaWidget = engineNode.widgets.find(
    (w) =>
      w.inputEl &&
      w.inputEl.tagName === "TEXTAREA" &&
      w.name !== "negative_prompt"
  );
  if (textareaWidget) return textareaWidget;
  const multiline = engineNode.widgets.find(
    (w) =>
      (w.type === "customtext" || w.type === "text" || w.type === "STRING") &&
      w.name !== "negative_prompt" &&
      w.name !== "start_time" &&
      w.name !== "end_time"
  );
  return multiline || engineNode.widgets[2] || null;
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

function injectPromptIntoEngine(engineNode, text) {
  if (!engineNode) return false;
  let injected = false;

  // 1. Update proxy widget on the Subgraph node itself (Node 994)
  const promptWidget = findPositivePromptWidget(engineNode);
  if (promptWidget) {
    injected = setWidgetTextForce(promptWidget, engineNode, text) || injected;
  }

  // 2. Also update the underlying CLIPTextEncode node (id 921) inside the subgraph
  const subNodes = engineNode.subgraph?._nodes || engineNode.subgraph?.nodes || [];
  for (const sn of subNodes) {
    if (sn.id === 921 || (sn.type === "CLIPTextEncode" && sn.title !== "Negative Prompt")) {
      const innerW = sn.widgets?.find((w) => w.name === "text") || sn.widgets?.[0];
      if (innerW) {
        injected = setWidgetTextForce(innerW, sn, text) || injected;
      }
    }
  }

  // 3. Fallback: update Node 994's DOM textarea directly if ComfyUI wrapped it in a custom element
  if (engineNode.widgets) {
    for (const w of engineNode.widgets) {
      if (w.name === "text" && w.element) {
        const ta = w.element.tagName === "TEXTAREA" ? w.element : w.element.querySelector?.("textarea");
        if (ta) {
          ta.value = text;
          ta.dispatchEvent(new Event("input", { bubbles: true }));
          ta.dispatchEvent(new Event("change", { bubbles: true }));
          injected = true;
        }
      }
    }
  }

  return injected;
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

    const suggestBtn = node.addWidget(
      "button",
      "🔍 Suggest Prompt (Image + Audio)",
      null,
      async () => {
        const { imageNode, audioNode, engineNode } = findWorkflowNodes(app.graph);
        const image_name = getWidgetValue(imageNode, ["image"]);
        const audio_name = getWidgetValue(audioNode, ["audio"]);

        if (!image_name && !audio_name) {
          alert("Director's Gate: Drop a Reference Image (1A) and Voice Audio (1B) first.");
          return;
        }

        const prevLabel = suggestBtn.name;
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
            alert(`Director's Gate: ${data.error || "Could not analyze inputs."}`);
            suggestBtn.name = prevLabel;
            app.graph.setDirtyCanvas(true, true);
            return;
          }

          const promptText = data.suggested_prompt || "";
          // Write directly into Director's Gate's own native multiline 'prompt' widget (wired straight into LTX-2.0 Engine)
          const ownPromptWidget = node.widgets?.find((w) => w.name === "prompt");
          let injected = false;
          if (ownPromptWidget) {
            injected = setWidgetTextForce(ownPromptWidget, node, promptText) || injected;
          }
          // Also sync Node 994 if not wired
          injected = injectPromptIntoEngine(engineNode, promptText) || injected;
          if (!injected && promptText) {
            alert("Director's Gate Suggested Prompt:\n\n" + promptText);
          }

          // Reset accept_settings to Review (Yellow) so director reviews & edits before running
          if (acceptWidget) {
            acceptWidget.value = false;
            syncDirectorGroupColor(app.graph, false);
          }

          const faces = data.face_count || 1;
          const dur = data.duration_sec ? `${data.duration_sec}s` : "";
          suggestBtn.name = `✅ Suggested (${faces} face${faces > 1 ? "s" : ""}${dur ? ", " + dur : ""}) — Click to Re-Run`;
          app.graph.setDirtyCanvas(true, true);
        } catch (err) {
          console.error("[DirectorGate] Suggest Prompt error:", err);
          alert(`Director's Gate error: ${err?.message || err}`);
          suggestBtn.name = prevLabel;
          app.graph.setDirtyCanvas(true, true);
        }
      }
    );
    suggestBtn.serialize = false;
  },
});
