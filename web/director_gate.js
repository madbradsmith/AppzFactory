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

app.registerExtension({
  name: "MadBrad.DirectorGate",
  async nodeCreated(node) {
    if (node.comfyClass !== "DirectorGateAutoDuration") return;

    const widget = node.widgets?.find((w) => w.name === "accept_settings");
    if (!widget) return;

    const origCallback = widget.callback;
    widget.callback = function (value) {
      syncDirectorGroupColor(app.graph, Boolean(value));
      if (origCallback) return origCallback.apply(this, arguments);
    };

    setTimeout(() => syncDirectorGroupColor(app.graph, Boolean(widget.value)), 150);
  },
});
