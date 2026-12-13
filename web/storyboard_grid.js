import { app } from "../../scripts/app.js";

const LAYOUT_DIMS = {
  "4x3 (12-Frame Storyboard)": [4, 3],
  "4x2 (8-Shot Scene)": [4, 2],
  "3x2 (6-Shot Sequence)": [3, 2],
  "2x2 (4-Shot Coverage)": [2, 2],
  "2x1 (2-Shot / Reverse)": [2, 1],
  "1x1 (Single Shot)": [1, 1],
};

function parseSlots(raw) {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function uploadImageToComfy(file) {
  const form = new FormData();
  form.append("image", file, file.name);
  form.append("overwrite", "true");
  form.append("type", "input");
  const resp = await fetch("/upload/image", { method: "POST", body: form });
  if (!resp.ok) {
    throw new Error(`Upload failed (${resp.status})`);
  }
  const data = await resp.json();
  return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
}

function buildThumbUrl(filename) {
  const parts = String(filename).split("/");
  const name = parts.pop();
  const subfolder = parts.join("/");
  const params = new URLSearchParams({ filename: name, type: "input" });
  if (subfolder) params.set("subfolder", subfolder);
  return `/view?${params.toString()}`;
}

app.registerExtension({
  name: "MadBrad.DirectorGateStoryboard",
  async nodeCreated(node) {
    if (node.comfyClass !== "DirectorGateStoryboard") return;

    const layoutWidget = node.widgets?.find((w) => w.name === "grid_layout");
    const slotsWidget = node.widgets?.find((w) => w.name === "slots_json");

    // Hide raw JSON string widget from cluttering the node UI
    if (slotsWidget) {
      slotsWidget.type = "hidden";
      slotsWidget.computeSize = () => [0, -4];
    }

    const container = document.createElement("div");
    container.style.cssText = [
      "display:flex",
      "flex-direction:column",
      "gap:6px",
      "width:100%",
      "box-sizing:border-box",
      "padding:6px",
      "background:#0d1713",
      "border:1px solid #1f5c3e",
      "border-radius:8px",
      "font-family:system-ui,-apple-system,sans-serif",
      "color:#d1fae5",
      "user-select:none",
    ].join(";");

    const header = document.createElement("div");
    header.style.cssText =
      "display:flex;justify-content:space-between;align-items:center;font-size:11px;font-weight:600;letter-spacing:0.03em;color:#6ee7b7;";
    const statusLabel = document.createElement("span");
    const clearAllBtn = document.createElement("button");
    clearAllBtn.type = "button";
    clearAllBtn.textContent = "Clear All";
    clearAllBtn.style.cssText =
      "background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:4px;padding:2px 7px;font-size:10px;cursor:pointer;";
    header.appendChild(statusLabel);
    header.appendChild(clearAllBtn);

    const gridEl = document.createElement("div");
    gridEl.style.cssText = "display:grid;gap:6px;width:100%;";

    container.appendChild(header);
    container.appendChild(gridEl);

    function getSlots() {
      return parseSlots(slotsWidget?.value);
    }

    function saveSlots(arr) {
      if (slotsWidget) {
        slotsWidget.value = JSON.stringify(arr);
        if (typeof slotsWidget.callback === "function") {
          slotsWidget.callback(slotsWidget.value);
        }
      }
      node.setDirtyCanvas?.(true, true);
      app.graph?.setDirtyCanvas?.(true, true);
    }

    clearAllBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      saveSlots([]);
      renderGrid();
    });

    function renderGrid() {
      const layoutName = layoutWidget?.value || "4x3 (12-Frame Storyboard)";
      const [cols, rows] = LAYOUT_DIMS[layoutName] || [4, 3];
      const total = cols * rows;
      const slots = getSlots();
      while (slots.length < total) slots.push("");

      const filledCount = slots.slice(0, total).filter(Boolean).length;
      statusLabel.textContent = `STORYBOARD • ${filledCount}/${total} SHOTS LOADED`;
      gridEl.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      gridEl.innerHTML = "";

      for (let i = 0; i < total; i++) {
        const fname = slots[i] || "";
        const cell = document.createElement("div");
        cell.style.cssText = [
          "position:relative",
          "aspect-ratio:16/9",
          "background:#11231b",
          `border:1px dashed ${fname ? "#10b981" : "#2f5d47"}`,
          "border-radius:6px",
          "overflow:hidden",
          "display:flex",
          "flex-direction:column",
          "align-items:center",
          "justify-content:center",
          "cursor:pointer",
          "transition:border-color 0.15s ease",
        ].join(";");

        const badge = document.createElement("div");
        badge.textContent = `SHOT ${String(i + 1).padStart(2, "0")}`;
        badge.style.cssText =
          "position:absolute;top:3px;left:4px;z-index:2;background:rgba(0,0,0,0.72);color:#6ee7b7;font-size:9px;font-weight:700;padding:1px 4px;border-radius:3px;pointer-events:none;";
        cell.appendChild(badge);

        if (fname) {
          const img = document.createElement("img");
          img.src = buildThumbUrl(fname);
          img.alt = fname;
          img.style.cssText = "width:100%;height:100%;object-fit:cover;display:block;";
          cell.appendChild(img);

          const clearBtn = document.createElement("button");
          clearBtn.type = "button";
          clearBtn.textContent = "×";
          clearBtn.title = "Remove shot";
          clearBtn.style.cssText =
            "position:absolute;top:2px;right:3px;z-index:3;width:16px;height:16px;line-height:14px;text-align:center;border:none;border-radius:50%;background:rgba(0,0,0,0.78);color:#f87171;font-size:12px;font-weight:700;cursor:pointer;padding:0;";
          clearBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const updated = getSlots();
            while (updated.length < total) updated.push("");
            updated[i] = "";
            saveSlots(updated);
            renderGrid();
          });
          cell.appendChild(clearBtn);
        } else {
          const hint = document.createElement("div");
          hint.textContent = "+ Upload";
          hint.style.cssText = "font-size:10px;color:#64748b;font-weight:600;margin-top:8px;";
          cell.appendChild(hint);
        }

        async function handleFile(file) {
          if (!file) return;
          badge.textContent = "UPLOADING...";
          try {
            const uploadedName = await uploadImageToComfy(file);
            const updated = getSlots();
            while (updated.length < total) updated.push("");
            updated[i] = uploadedName;
            saveSlots(updated);
            renderGrid();
          } catch (err) {
            console.error("[DirectorGateStoryboard] upload error:", err);
            badge.textContent = "ERR";
          }
        }

        cell.addEventListener("click", (e) => {
          e.stopPropagation();
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/*";
          input.onchange = () => {
            if (input.files && input.files[0]) {
              handleFile(input.files[0]);
            }
          };
          input.click();
        });

        cell.addEventListener("dragover", (e) => {
          e.preventDefault();
          e.stopPropagation();
          cell.style.borderColor = "#34d399";
        });
        cell.addEventListener("dragleave", () => {
          cell.style.borderColor = fname ? "#10b981" : "#2f5d47";
        });
        cell.addEventListener("drop", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const file = e.dataTransfer?.files?.[0];
          if (file) handleFile(file);
        });

        gridEl.appendChild(cell);
      }

      const targetH = Math.max(240, 110 + rows * 95);
      const targetW = Math.max(440, cols * 118 + 36);
      if (node.size[0] < targetW || Math.abs(node.size[1] - targetH) > 40) {
        node.setSize([Math.max(node.size[0], targetW), targetH]);
      }
    }

    node.addDOMWidget("storyboard_grid", "div", container, {
      serialize: false,
      hideOnZoom: false,
    });

    if (layoutWidget) {
      const origCb = layoutWidget.callback;
      layoutWidget.callback = function () {
        const res = origCb ? origCb.apply(this, arguments) : undefined;
        renderGrid();
        return res;
      };
    }

    // Re-render once workflow state finishes hydrating
    setTimeout(renderGrid, 120);
  },
});
