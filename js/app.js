import { SMALL_GHOST_MAPS, BIG_GHOST_MAPS, BAOTU_MAPS, renderGhostMap } from "./maps.js";
import { ScreenGhostRecognizer, DEFAULT_ROI_800X600 } from "./ocr.js";

const STORAGE_KEY = "mhxy_zg_settings_v4";
const ROI_STORAGE_KEY = "mhxy_zg_roi_v3";

const defaultState = {
  mode: "zhuogui",
  smallMap: SMALL_GHOST_MAPS[0].name,
  smallPos: "66,66",
  bigMap: BIG_GHOST_MAPS[0].name,
  bigPos: "175,75",
  baotuMap: BAOTU_MAPS[0].name,
  baotuPos: "50,50",
  showFlags: false,
  gray: false,
  showHighProb: false,
  hideBigGhost: true,
  color: "#FF5722",
  threshold: 155,
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...defaultState, ...JSON.parse(raw) } : { ...defaultState };
  } catch {
    return { ...defaultState };
  }
}

function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

function loadRoi() {
  try {
    const raw = localStorage.getItem(ROI_STORAGE_KEY);
    return raw ? { ...DEFAULT_ROI_800X600, ...JSON.parse(raw) } : { ...DEFAULT_ROI_800X600 };
  } catch {
    return { ...DEFAULT_ROI_800X600 };
  }
}

function saveRoi(roi) {
  try {
    localStorage.setItem(ROI_STORAGE_KEY, JSON.stringify(roi));
  } catch {}
}

const state = loadState();
let roi = loadRoi();
let pipWin = null;

// DOM elements
const els = {
  tabZhuogui: document.getElementById("tabZhuogui"),
  tabBaotu: document.getElementById("tabBaotu"),
  btnStart: document.getElementById("btnStart"),
  btnStop: document.getElementById("btnStop"),
  btnPip: document.getElementById("btnPip"),
  btnToggleRoi: document.getElementById("btnToggleRoi"),
  btnResetRoi: document.getElementById("btnResetRoi"),
  statusText: document.getElementById("statusText"),

  chkFlags: document.getElementById("chkFlags"),
  chkGray: document.getElementById("chkGray"),
  chkHighProb: document.getElementById("chkHighProb"),
  chkHideBig: document.getElementById("chkHideBig"),
  highProbLabel: document.getElementById("highProbLabel"),
  highProbRow: document.getElementById("highProbRow"),
  hideBigLabel: document.getElementById("hideBigLabel"),
  hideBigRow: document.getElementById("hideBigRow"),

  inputColor: document.getElementById("inputColor"),
  inputThreshold: document.getElementById("inputThreshold"),
  thresholdVal: document.getElementById("thresholdVal"),

  primaryCoordLabel: document.getElementById("primaryCoordLabel"),
  smallMapSelect: document.getElementById("smallMapSelect"),
  smallPosInput: document.getElementById("smallPosInput"),
  baotuPosInput: document.getElementById("baotuPosInput"),
  baotuScenesLabel: document.getElementById("baotuScenesLabel"),
  baotuScenesRow: document.getElementById("baotuScenesRow"),
  bigMapSelect: document.getElementById("bigMapSelect"),
  bigPosInput: document.getElementById("bigPosInput"),
  bigManualRow: document.getElementById("bigManualRow"),
  bigManualControls: document.getElementById("bigManualControls"),

  mapsWrap: document.getElementById("mapsWrap"),
  mapsHome: document.getElementById("mapsHome"),
  smallBox: document.getElementById("smallBox"),
  bigBox: document.getElementById("bigBox"),
  smallCanvas: document.getElementById("smallCanvas"),
  bigCanvas: document.getElementById("bigCanvas"),
  smallTag: document.getElementById("smallTag"),
  bigTag: document.getElementById("bigTag"),

  roiPanel: document.getElementById("roiPanel"),
  roiPreviewCanvas: document.getElementById("roiPreviewCanvas"),
  ocrBinaryCanvas: document.getElementById("ocrBinaryCanvas"),
  ocrDebugText: document.getElementById("ocrDebugText"),
};

function populateSelects() {
  SMALL_GHOST_MAPS.forEach((m) => {
    const opt = document.createElement("option");
    opt.value = m.name;
    opt.textContent = m.name;
    els.smallMapSelect.appendChild(opt);
  });
  BIG_GHOST_MAPS.forEach((m) => {
    const opt = document.createElement("option");
    opt.value = m.name;
    opt.textContent = m.name;
    els.bigMapSelect.appendChild(opt);
  });
  BAOTU_MAPS.forEach((m) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "scene-pill";
    btn.textContent = m.name;
    btn.dataset.mapName = m.name;
    btn.addEventListener("click", () => {
      state.baotuMap = m.name;
      saveState(state);
      syncUiFromState();
      renderAllMaps();
    });
    els.baotuScenesRow.appendChild(btn);
  });
}

function syncUiFromState() {
  const isBaotu = state.mode === "baotu";
  els.tabZhuogui.classList.toggle("active", !isBaotu);
  els.tabBaotu.classList.toggle("active", isBaotu);

  els.chkFlags.checked = state.showFlags;
  els.chkGray.checked = state.gray;
  els.chkHighProb.checked = state.showHighProb;
  els.chkHideBig.checked = state.hideBigGhost;
  els.inputColor.value = state.color;
  els.inputThreshold.value = state.threshold;
  els.thresholdVal.textContent = String(state.threshold);

  els.smallMapSelect.value = state.smallMap;
  els.smallPosInput.value = state.smallPos;
  els.bigMapSelect.value = state.bigMap;
  els.bigPosInput.value = state.bigPos;
  els.baotuPosInput.value = state.baotuPos;

  els.highProbLabel.classList.toggle("hidden", isBaotu);
  els.highProbRow.classList.toggle("hidden", isBaotu);
  els.hideBigLabel.classList.toggle("hidden", isBaotu);
  els.hideBigRow.classList.toggle("hidden", isBaotu);

  els.primaryCoordLabel.textContent = isBaotu ? "宝图坐标：" : "小鬼手动/当前：";
  els.smallMapSelect.classList.toggle("hidden", isBaotu);
  els.smallPosInput.classList.toggle("hidden", isBaotu);
  els.baotuPosInput.classList.toggle("hidden", !isBaotu);
  els.baotuScenesLabel.classList.toggle("hidden", !isBaotu);
  els.baotuScenesRow.classList.toggle("hidden", !isBaotu);

  els.baotuScenesRow.querySelectorAll(".scene-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mapName === state.baotuMap);
  });

  const hideBig = isBaotu || state.hideBigGhost;
  els.bigBox.classList.toggle("hidden", hideBig);
  els.bigManualRow.classList.toggle("hidden", hideBig);
  els.bigManualControls.classList.toggle("hidden", hideBig);
}

async function renderAllMaps() {
  if (state.mode === "baotu") {
    const bMap = BAOTU_MAPS.find((m) => m.name === state.baotuMap) || BAOTU_MAPS[0];
    els.smallTag.textContent = `宝图：${bMap.name} (${state.baotuPos})`;
    await renderGhostMap(els.smallCanvas, {
      mapInfo: bMap,
      pos: state.baotuPos,
      color: state.color,
      gray: state.gray,
      showFlags: state.showFlags,
      showHighProb: false,
      showBox: false,
    });
    return;
  }

  const sMap = SMALL_GHOST_MAPS.find((m) => m.name === state.smallMap) || SMALL_GHOST_MAPS[0];
  els.smallTag.textContent = `小鬼：${sMap.name} (${state.smallPos})`;
  await renderGhostMap(els.smallCanvas, {
    mapInfo: sMap,
    pos: state.smallPos,
    color: state.color,
    gray: state.gray,
    showFlags: state.showFlags,
    showHighProb: state.showHighProb,
    showBox: true,
  });

  if (!state.hideBigGhost) {
    const bMap = BIG_GHOST_MAPS.find((m) => m.name === state.bigMap) || BIG_GHOST_MAPS[0];
    els.bigTag.textContent = `大鬼：${bMap.name} (${state.bigPos})`;
    await renderGhostMap(els.bigCanvas, {
      mapInfo: bMap,
      pos: state.bigPos,
      color: state.color,
      gray: state.gray,
      showFlags: state.showFlags,
      showHighProb: state.showHighProb,
      showBox: true,
    });
  }
}

const recognizer = new ScreenGhostRecognizer({
  onResult: ({ small, big, baotu }) => {
    let changed = false;
    if (baotu) {
      if (state.baotuMap !== baotu.map.name || state.baotuPos !== baotu.pos) {
        state.baotuMap = baotu.map.name;
        state.baotuPos = baotu.pos;
        changed = true;
      }
    }
    if (small) {
      if (state.smallMap !== small.map.name || state.smallPos !== small.pos) {
        state.smallMap = small.map.name;
        state.smallPos = small.pos;
        changed = true;
      }
    }
    if (big && !state.hideBigGhost) {
      if (state.bigMap !== big.map.name || state.bigPos !== big.pos) {
        state.bigMap = big.map.name;
        state.bigPos = big.pos;
        changed = true;
      }
    }
    if (changed) {
      saveState(state);
      syncUiFromState();
      renderAllMaps();
    }
  },
  onStatus: (msg) => {
    els.statusText.textContent = msg;
    els.statusText.className = "status-text " + (recognizer.running ? "ok" : "");
  },
  onDebug: ({ text, parsed, canvas }) => {
    if (!els.roiPanel.classList.contains("hidden")) {
      els.ocrBinaryCanvas.width = canvas.width;
      els.ocrBinaryCanvas.height = canvas.height;
      els.ocrBinaryCanvas.getContext("2d").drawImage(canvas, 0, 0);
      const modeLabel = state.mode === "baotu" ? "打宝图" : "捉鬼";
      const parsedSummary = state.mode === "baotu"
        ? `打宝图=${parsed.baotu ? parsed.baotu.map.name + " " + parsed.baotu.pos : "无"}`
        : `小鬼=${parsed.small ? parsed.small.map.name + " " + parsed.small.pos : "无"} | 大鬼=${parsed.big ? parsed.big.map.name + " " + parsed.big.pos : "无"}`;
      els.ocrDebugText.textContent = `当前模式: ${modeLabel}\n\n${text || "(空)"}\n\n解析结果: ${parsedSummary}`;
    }
  },
  onStop: () => {
    els.btnStart.disabled = false;
    els.btnStop.disabled = true;
  },
});

recognizer.setMode(state.mode);
recognizer.setRoi(roi);
recognizer.setThreshold(state.threshold);

// 定期刷新校准预览（选中窗口后立即显示，无需等模型加载完毕）
setInterval(() => {
  if (recognizer.hasVideo() && !els.roiPanel.classList.contains("hidden")) {
    recognizer.drawVideoFrameToPreview(els.roiPreviewCanvas);
  }
}, 500);

// 在预览画布上拖拽框选 ROI
let dragStart = null;
els.roiPreviewCanvas.addEventListener("mousedown", (e) => {
  const rect = els.roiPreviewCanvas.getBoundingClientRect();
  dragStart = {
    x: (e.clientX - rect.left) / rect.width,
    y: (e.clientY - rect.top) / rect.height,
  };
});

window.addEventListener("mouseup", (e) => {
  if (!dragStart) return;
  const rect = els.roiPreviewCanvas.getBoundingClientRect();
  const endX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const endY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  const x = Math.min(dragStart.x, endX);
  const y = Math.min(dragStart.y, endY);
  const w = Math.abs(endX - dragStart.x);
  const h = Math.abs(endY - dragStart.y);
  dragStart = null;

  if (w > 0.04 && h > 0.04) {
    roi = { x, y, w, h };
    saveRoi(roi);
    recognizer.setRoi(roi);
    recognizer.drawVideoFrameToPreview(els.roiPreviewCanvas);
  }
});

// 画中画弹窗（把地图放到浏览器外面）
async function togglePip() {
  if (pipWin) {
    pipWin.close();
    pipWin = null;
    return;
  }
  if (!("documentPictureInPicture" in window)) {
    alert("当前浏览器不支持 Document Picture-in-Picture，请使用最新版 Chrome 或 Edge。");
    return;
  }
  const width = Math.max(360, els.mapsWrap.offsetWidth || 583);
  const height = Math.max(280, els.mapsWrap.offsetHeight || 380);
  pipWin = await window.documentPictureInPicture.requestWindow({ width, height });
  pipWin.document.body.className = "pip-mode";

  // 复制样式
  const styleLink = pipWin.document.createElement("link");
  styleLink.rel = "stylesheet";
  styleLink.href = new URL("./styles.css", window.location.href).href;
  pipWin.document.head.appendChild(styleLink);

  pipWin.document.body.appendChild(els.mapsWrap);
  pipWin.addEventListener("pagehide", () => {
    els.mapsHome.appendChild(els.mapsWrap);
    pipWin = null;
  });
}

// 事件绑定
function switchMode(mode) {
  state.mode = mode;
  saveState(state);
  recognizer.setMode(mode);
  syncUiFromState();
  renderAllMaps();
}

els.tabZhuogui.addEventListener("click", () => switchMode("zhuogui"));
els.tabBaotu.addEventListener("click", () => switchMode("baotu"));

els.baotuPosInput.addEventListener("input", () => {
  state.baotuPos = els.baotuPosInput.value;
  saveState(state);
  renderAllMaps();
});

els.btnStart.addEventListener("click", async () => {
  try {
    els.btnStart.disabled = true;
    els.btnStop.disabled = false;
    await recognizer.start();
    if (!recognizer.running) {
      els.btnStart.disabled = false;
      els.btnStop.disabled = true;
    }
  } catch (err) {
    els.btnStart.disabled = false;
    els.btnStop.disabled = true;
    els.statusText.textContent = err.message || String(err);
    els.statusText.className = "status-text err";
  }
});

els.btnStop.addEventListener("click", () => recognizer.stop());
els.btnPip.addEventListener("click", togglePip);

els.btnToggleRoi.addEventListener("click", () => {
  els.roiPanel.classList.toggle("hidden");
});

els.btnResetRoi.addEventListener("click", () => {
  roi = { ...DEFAULT_ROI_800X600 };
  saveRoi(roi);
  recognizer.setRoi(roi);
});

els.chkFlags.addEventListener("change", () => {
  state.showFlags = els.chkFlags.checked;
  saveState(state);
  renderAllMaps();
});

els.chkGray.addEventListener("change", () => {
  state.gray = els.chkGray.checked;
  saveState(state);
  renderAllMaps();
});

els.chkHighProb.addEventListener("change", () => {
  state.showHighProb = els.chkHighProb.checked;
  saveState(state);
  renderAllMaps();
});

els.chkHideBig.addEventListener("change", () => {
  state.hideBigGhost = els.chkHideBig.checked;
  saveState(state);
  syncUiFromState();
  renderAllMaps();
});

els.inputColor.addEventListener("input", () => {
  state.color = els.inputColor.value;
  saveState(state);
  renderAllMaps();
});

els.inputThreshold.addEventListener("input", () => {
  state.threshold = Number(els.inputThreshold.value);
  els.thresholdVal.textContent = String(state.threshold);
  saveState(state);
  recognizer.setThreshold(state.threshold);
});

els.smallMapSelect.addEventListener("change", () => {
  state.smallMap = els.smallMapSelect.value;
  saveState(state);
  renderAllMaps();
});

els.smallPosInput.addEventListener("input", () => {
  state.smallPos = els.smallPosInput.value;
  saveState(state);
  renderAllMaps();
});

els.bigMapSelect.addEventListener("change", () => {
  state.bigMap = els.bigMapSelect.value;
  saveState(state);
  renderAllMaps();
});

els.bigPosInput.addEventListener("input", () => {
  state.bigPos = els.bigPosInput.value;
  saveState(state);
  renderAllMaps();
});

// 初始化
populateSelects();
syncUiFromState();
renderAllMaps();
