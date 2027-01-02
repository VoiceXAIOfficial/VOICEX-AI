import {


  DEFAULTS,
  DEFAULT_STYLE,
  layout,
  nearestPosition,
  normalizeSubtitleStyle,
  outputSize,
  placement,
  positionCenter,
  resizeSubtitleBox,
  scaleSubtitlePinch,
  setSubtitleBoxDimension,
  snapToCenter,
  STYLE_NAMES,
  wrap,
} from "./subtitle-layout.js";
import { DEFAULT_BLUR_STRENGTH, MAX_BLUR_REGIONS, normalizeBlurRegions } from "./video-editor.js";
import { mountVoiceStudio, resetVoiceStudioHeaderPill } from "./voice-studio.js";

const tg = window.Telegram?.WebApp;
const $ = (id) => document.getElementById(id);
const sections = ["vxHome", "vxPlaceholder", "gate", "form", "history", "progress", "failed", "result"];
const show = (...names) => {
  sections.forEach((s) => ($(s).hidden = !names.includes(s)));
  const stitch = names.includes("vxHome") || names.includes("vxPlaceholder");
  document.body.classList.toggle("vx-stitch", stitch);
  const tts = names.includes("vxPlaceholder") && $("vxPlaceholderTitle")?.textContent === "TTS Studio";
  document.body.classList.toggle("vx-tts", tts);
  if ($("vxNavWrap")) $("vxNavWrap").hidden = !stitch;
  swipes();
};
const el = (tag, cls, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
let file, current, timer;
let cleanupTtsStudio;
let config = { maxMb: 100, maxMinutes: 10 };

function disposeTtsStudio() {
  cleanupTtsStudio?.();
  cleanupTtsStudio = undefined;
}

async function api(path, options = {}) {
  const res = await fetch("/api/" + path, { ...options, headers: { Authorization: "tma " + tg.initData } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || "Something went wrong."), { status: res.status });
  return body;
}

function formError(text) {
  $("formError").textContent = text || "";
  $("formError").hidden = !text;
}

// The subtitle preview. Positions are shares of the frame; see subtitle-layout.js.
const SAMPLE = "ဒါက မြန်မာစာတန်းထိုး နမူနာ ဖြစ်ပါတယ်။ လက်နဲ့ ဖိဆွဲပြီး ကြိုက်တဲ့နေရာကို ရွှေ့နိုင်ပါတယ်။ အရွယ်အစားကိုလည်း ပြောင်းနိုင်ပါတယ်။";
let sampleText = SAMPLE;
let choice = savedChoice();
let frame = null; // size of the exported video, once known
let drag = null;
let subLinesEl = null;
let pinch = null;

function savedChoice() {
  try {
    const s = JSON.parse(localStorage.getItem("subtitle"));
    return {
      ...placement(s.x, s.y, s.size, s.width, s.align, s.height, s.position, s.visible, s.fontScale),
      style: normalizeSubtitleStyle(s.style),
    };
  } catch {
    return { ...DEFAULTS, style: DEFAULT_STYLE };
  }
}

function saveChoice() {
  try {
    localStorage.setItem("subtitle", JSON.stringify(choice));
  } catch {} // private browsing: the choice lasts until the app is closed
}

function setSnapGuides(snapX = false, snapY = false) {
  const snapV = $("snapV");
  const snapH = $("snapH");
  if (snapV) snapV.hidden = !snapX;
  if (snapH) snapH.hidden = !snapY;
  const sub = $("sub");
  if (sub) {
    sub.classList.toggle("snapped-x", snapX);
    sub.classList.toggle("snapped-y", snapY);
  }
}

function selectSubTab(tab) {
  document.querySelectorAll(".sub-tab").forEach((btn) => {
    const active = btn.dataset.subTab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".sub-panel").forEach((panel) => {
    panel.hidden = panel.dataset.subPanel !== tab;
  });
}

function syncSubtitleControls() {
  const at = layout(frame?.width || 100, frame?.height || 100, choice);
  const style = normalizeSubtitleStyle(choice.style);
  document.querySelectorAll('input[name="subtitlePosition"]').forEach((input) => {
    input.checked = input.value === choice.position;
  });
  document.querySelectorAll('input[name="subtitleAlignment"]').forEach((input) => {
    input.checked = input.value === choice.align;
  });
  document.querySelectorAll('input[name="subtitleStyle"]').forEach((input) => {
    input.checked = input.value === style;
  });
  $("subtitleFontSize").value = String(Math.round(at.fontScale * 100));
  $("subtitleFontSizeValue").value = `${Math.round(at.fontScale * 100)}%`;
  $("subtitleWidth").value = String(Math.round(at.boxWidth * 100));
  $("subtitleWidthValue").value = `${Math.round(at.boxWidth * 100)}%`;
  $("subtitleHeight").value = String(Math.round(at.boxHeight * 100));
  $("subtitleHeightValue").value = `${Math.round(at.boxHeight * 100)}%`;
  const textInput = $("subtitleSampleText");
  if (textInput && document.activeElement !== textInput) textInput.value = sampleText;
  $("addSubtitle").hidden = choice.visible;
}

// Telegram closes or minimises the app on a downward swipe, which would fight the drag.
function swipes() {
  if (!tg?.isVersionAtLeast("7.7")) return;
  if (!$("form").hidden && !$("subs").hidden) tg.disableVerticalSwipes();
  else tg.enableVerticalSwipes();
}

function beginSubtitleGesture(e, mode) {
  if (gesture || pinch || !e.isPrimary || !frame) return;
  e.preventDefault();
  e.stopPropagation();
  const sub = $("sub");
  const box = $("stage").getBoundingClientRect();
  const at = layout(frame.width, frame.height, choice);
  gesture = {
    id: e.pointerId,
    node: sub,
    mode,
    box,
    startX: e.clientX,
    startY: e.clientY,
    dx: e.clientX - (box.left + at.x * box.width),
    dy: e.clientY - (box.top + at.y * box.height),
    startChoice: { ...choice, x: at.x, y: at.y, width: at.boxWidth, height: at.boxHeight },
  };
  sub.setPointerCapture(e.pointerId);
  sub.classList.add("dragging");
}

function ensureSubtitleControls() {
  const sub = $("sub");
  if (subLinesEl) return;
  subLinesEl = el("div", "subtitle-lines");
  const hideBtn = el("button", "subtitle-hide", "×");
  hideBtn.type = "button";
  hideBtn.setAttribute("aria-label", "Hide subtitle overlay");
  hideBtn.title = "Hide subtitle overlay";
  hideBtn.onpointerdown = (e) => e.stopPropagation();
  hideBtn.onclick = (e) => {
    e.stopPropagation();
    choice.visible = false;
    setSnapGuides(false, false);
    saveChoice();
    drawSubtitle();
  };
  const resizeHandle = el("button", "subtitle-resize se", "↘");
  resizeHandle.type = "button";
  resizeHandle.setAttribute("aria-label", "Resize subtitle box");
  resizeHandle.title = "Resize subtitle box";
  resizeHandle.onpointerdown = (e) => beginSubtitleGesture(e, "resize-se");
  sub.replaceChildren(subLinesEl, hideBtn, resizeHandle);
}

function drawSubtitle() {
  ensureSubtitleControls();
  const burn = $("burn").value === "1";
  const style = normalizeSubtitleStyle(choice.style);
  $("sub").hidden = !frame || !burn || !choice.visible;
  $("subtitleTool").hidden = !burn;
  $("addSubtitle").hidden = choice.visible;
  if (!choice.visible || !burn) setSnapGuides(false, false);
  $("previewNote").textContent = !burn
    ? "Separate subtitles are placed by the video player. Choose “On the video” to position them."
    : !choice.visible
      ? "Subtitle overlay hidden. Tap “Show subtitle” to restore it without changing timing."
    : $("preview").dataset.broken
      ? "This phone can't show this video, but you can still place the subtitle."
      : "Drag subtitle to move · corner handle or pinch to resize · double-tap to edit text.";
  if (!frame) return;
  const at = layout(frame.width, frame.height, choice);
  const scale = $("stage").clientWidth / frame.width;
  if (!scale) return;
  Object.assign($("layer").style, { width: `${frame.width}px`, height: `${frame.height}px`, transform: `scale(${scale})` });
  $("layer").style.setProperty("--px", `${1 / scale}px`);
  const sub = $("sub");
  for (const name of STYLE_NAMES) sub.classList.toggle(`sub-style-${name}`, name === style);
  Object.assign(sub.style, {
    left: `${at.x * frame.width}px`,
    top: `${at.y * frame.height}px`,
    width: `${at.boxWidth * frame.width}px`,
    height: `${at.boxHeight * frame.height}px`,
    transform: "translate(-50%, -50%)",
    textAlign: at.align,
    alignItems: "stretch",
    fontSize: `${at.fontSize}px`,
    lineHeight: `${at.fontSize * 1.35}px`,
  });
  sub.style.setProperty("--outline", `${2 * at.outline}px`);
  sub.style.setProperty("--px", `${1 / scale}px`);
  sub.style.setProperty("--subtitle-handle-size", `${28 / scale}px`);
  sub.style.setProperty("--subtitle-delete-size", `${28 / scale}px`);
  subLinesEl.style.alignItems = at.align === "left" ? "flex-start" : at.align === "right" ? "flex-end" : "center";
  subLinesEl.style.justifyContent = at.position === "top" ? "flex-start" : at.position === "middle" ? "center" : "flex-end";
  const textToShow = sampleText.trim() ? sampleText : SAMPLE;
  subLinesEl.replaceChildren(...wrap(textToShow, at.maxChars).slice(0, at.maxRows).map((row) => el("span", "", row)));
}

function showFrame(width, height) {
  frame = outputSize(width, height);
  $("stage").style.setProperty("--ratio", frame.width / frame.height);
  drawEditor();
}

function preview(f) {
  const video = $("preview");
  if (video.src) URL.revokeObjectURL(video.src);
  video.removeAttribute("src");
  delete video.dataset.broken;
  frame = null;
  $("subs").hidden = true;
  document.body.classList.remove("editor-open");
  swipes();
  if (!f) return video.load();
  video.onloadedmetadata = () => {
    if (video.videoWidth) showFrame(video.videoWidth, video.videoHeight);
    else video.onerror();
  };
  video.onerror = () => {
    video.dataset.broken = "1";
    showFrame(720, 1280);
  };
  video.src = URL.createObjectURL(f);
  video.play().then(() => video.pause(), () => {});
  drawEditor();
}

let blurRegions = [];
let selectedBlur = null;
let gesture = null;

function openEditor() {
  if (!file) return;
  $("subs").hidden = false;
  document.body.classList.add("editor-open");
  swipes();
  requestAnimationFrame(drawEditor);
}

function closeEditor() {
  $("preview").pause();
  $("subs").hidden = true;
  document.body.classList.remove("editor-open");
  swipes();
}

function drawEditor() {
  drawSubtitle();
  drawBlurRegions();
  updateBlurTools();
}

function blurStyle(node, region) {
  Object.assign(node.style, {
    left: `${region.x * frame.width}px`,
    top: `${region.y * frame.height}px`,
    width: `${region.width * frame.width}px`,
    height: `${region.height * frame.height}px`,
  });
  const scale = $("stage").clientWidth / frame.width;
  node.style.setProperty("--blur", `${region.strength * scale}px`);
}

function removeBlur(index) {
  blurRegions.splice(index, 1);
  selectedBlur = blurRegions.length ? Math.min(index, blurRegions.length - 1) : null;
  drawBlurRegions();
  updateBlurTools();
}

function beginBlurGesture(e, node, index, mode) {
  if (!e.isPrimary || !frame || gesture) return;
  e.preventDefault();
  e.stopPropagation();
  selectedBlur = index;
  document.querySelectorAll(".blur-region.selected").forEach((region) => region.classList.remove("selected"));
  node.classList.add("selected");
  const box = $("stage").getBoundingClientRect();
  gesture = {
    id: e.pointerId,
    node,
    index,
    mode,
    box,
    startX: e.clientX,
    startY: e.clientY,
    startRegion: { ...blurRegions[index] },
  };
  node.setPointerCapture(e.pointerId);
  updateBlurTools();
}

function moveBlurGesture(e) {
  if (e.pointerId !== gesture?.id) return;
  const { box, index, mode, startRegion, startX, startY } = gesture;
  const dx = (e.clientX - startX) / box.width;
  const dy = (e.clientY - startY) / box.height;
  const region = blurRegions[index];
  if (mode === "move") {
    region.x = Math.min(Math.max(startRegion.x + dx, 0), 1 - region.width);
    region.y = Math.min(Math.max(startRegion.y + dy, 0), 1 - region.height);
  } else {
    region.width = Math.min(Math.max(startRegion.width + dx, 0.04), 1 - region.x);
    region.height = Math.min(Math.max(startRegion.height + dy, 0.04), 1 - region.y);
  }
  blurStyle(gesture.node, region);
}

function endEditorGesture(e) {
  if (e.pointerId !== gesture?.id) return;
  const wasSubtitle = gesture.node === $("sub");
  gesture = null;
  if (wasSubtitle) {
    $("sub").classList.remove("dragging");
    saveChoice();
  } else {
    updateBlurTools();
  }
}

function drawBlurRegions() {
  const holder = $("blurRegions");
  if (!frame) {
    holder.replaceChildren();
    return;
  }
  holder.replaceChildren(
    ...blurRegions.map((region, index) => {
      const node = el("div", `blur-region${index === selectedBlur ? " selected" : ""}`);
      node.setAttribute("aria-label", `Blur area ${index + 1}; drag to move or use resize handle`);
      blurStyle(node, region);
      const remove = el("button", "blur-remove", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove blur area ${index + 1}`);
      remove.onpointerdown = (e) => e.stopPropagation();
      remove.onclick = (e) => {
        e.stopPropagation();
        removeBlur(index);
      };
      const resize = el("button", "blur-resize", "↘");
      resize.type = "button";
      resize.setAttribute("aria-label", `Resize blur area ${index + 1}`);
      resize.onpointerdown = (e) => beginBlurGesture(e, node, index, "resize");
      node.onpointerdown = (e) => {
        if (e.target.closest("button")) return;
        beginBlurGesture(e, node, index, "move");
      };
      node.onpointermove = moveBlurGesture;
      node.onpointerup = node.onpointercancel = endEditorGesture;
      node.onlostpointercapture = endEditorGesture;
      node.onclick = () => {
        selectedBlur = index;
        drawBlurRegions();
        updateBlurTools();
      };
      node.append(remove, resize);
      return node;
    }),
  );
}

function updateBlurTools() {
  const hasSelection = selectedBlur !== null && Boolean(blurRegions[selectedBlur]);
  $("selectedBlurTools").hidden = !hasSelection;
  $("blurHint").hidden = hasSelection;
  $("addBlur").disabled = blurRegions.length >= MAX_BLUR_REGIONS;
  if (!hasSelection) return;
  const { strength } = blurRegions[selectedBlur];
  $("blurStrength").value = strength;
  $("blurStrengthValue").value = String(strength);
}

function addBlur() {
  if (!frame || blurRegions.length >= MAX_BLUR_REGIONS) return;
  blurRegions.push({ x: 0.36, y: 0.35, width: 0.28, height: 0.24, strength: DEFAULT_BLUR_STRENGTH });
  selectedBlur = blurRegions.length - 1;
  drawBlurRegions();
  updateBlurTools();
}

function setUpPreview() {
  const sub = $("sub");
  syncSubtitleControls();
  sub.onpointerdown = (e) => {
    if (e.target.closest("button")) return;
    beginSubtitleGesture(e, "move");
  };
  sub.onpointermove = (e) => {
    const active = gesture;
    if (e.pointerId !== active?.id || active.node !== sub) return;
    const { box } = active;
    if (active.mode.startsWith("resize-")) {
      const direction = active.mode.slice("resize-".length);
      const resized = resizeSubtitleBox(
        active.startChoice,
        direction,
        (e.clientX - active.startX) / box.width,
        (e.clientY - active.startY) / box.height,
      );
      Object.assign(choice, { x: resized.x, y: resized.y, width: resized.width, height: resized.height });
      syncSubtitleControls();
      drawSubtitle();
      return;
    }
    const { dx, dy } = active;
    const rawX = (e.clientX - dx - box.left) / box.width;
    const rawY = (e.clientY - dy - box.top) / box.height;
    const snapped = snapToCenter(rawX, rawY);
    const at = layout(frame.width, frame.height, {
      ...choice,
      x: snapped.x,
      y: snapped.y,
    });
    setSnapGuides(snapped.snapX && Math.abs(at.x - 0.5) < 0.001, snapped.snapY && Math.abs(at.y - 0.5) < 0.001);
    Object.assign(choice, { x: at.x, y: at.y, position: nearestPosition(at.y) });
    syncSubtitleControls();
    drawSubtitle();
  };
  sub.onpointerup = sub.onpointercancel = endEditorGesture;
  sub.onlostpointercapture = endEditorGesture;
  sub.oncontextmenu = (e) => e.preventDefault();
  sub.ondblclick = (e) => {
    if (e.target.closest("button")) return;
    selectSubTab("text");
    $("subtitleSampleText")?.focus();
  };
  const touchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
  sub.ontouchstart = (e) => {
    if (e.touches.length !== 2 || !frame) return;
    e.preventDefault();
    e.stopPropagation();
    if (gesture?.node === sub) {
      gesture = null;
      sub.classList.remove("dragging");
      setSnapGuides(false, false);
    }
    const at = layout(frame.width, frame.height, choice);
    pinch = {
      startDist: Math.max(10, touchDist(e.touches[0], e.touches[1])),
      startChoice: { ...choice, x: at.x, y: at.y, width: at.boxWidth, height: at.boxHeight },
    };
  };
  sub.ontouchmove = (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    e.stopPropagation();
    const scaled = scaleSubtitlePinch(pinch.startChoice, touchDist(e.touches[0], e.touches[1]) / pinch.startDist);
    Object.assign(choice, { x: scaled.x, y: scaled.y, width: scaled.width, height: scaled.height });
    syncSubtitleControls();
    drawSubtitle();
  };
  sub.ontouchend = sub.ontouchcancel = (e) => {
    if (pinch && e.touches.length < 2) {
      pinch = null;
      saveChoice();
    }
  };
  document.querySelectorAll(".sub-tab").forEach((btn) => {
    btn.onclick = () => selectSubTab(btn.dataset.subTab);
  });
  $("subtitleSampleText").oninput = (e) => {
    sampleText = e.target.value;
    drawSubtitle();
  };
  $("resetSampleText").onclick = () => {
    sampleText = SAMPLE;
    $("subtitleSampleText").value = SAMPLE;
    drawSubtitle();
  };
  $("subtitleStyle").onchange = (e) => {
    if (e.target.name !== "subtitleStyle") return;
    choice.style = normalizeSubtitleStyle(e.target.value);
    syncSubtitleControls();
    saveChoice();
    drawSubtitle();
  };
  $("preview").onclick = () => ($("preview").paused ? $("preview").play() : $("preview").pause());
  $("preview").onplay = () => ($("previewPlay").textContent = "Pause");
  $("preview").onpause = () => ($("previewPlay").textContent = "Play");
  $("previewPlay").onclick = () => ($("preview").paused ? $("preview").play() : $("preview").pause());
  $("editVideo").onclick = openEditor;
  $("closeEditor").onclick = closeEditor;
  $("saveEditor").onclick = closeEditor;
  $("addBlur").onclick = addBlur;
  $("removeBlur").onclick = () => selectedBlur !== null && removeBlur(selectedBlur);
  $("blurStrength").oninput = (e) => {
    if (selectedBlur === null) return;
    const region = blurRegions[selectedBlur];
    region.strength = Number(e.target.value);
    $("blurStrengthValue").value = e.target.value;
    blurStyle($("blurRegions").children[selectedBlur], region);
  };
  $("subtitlePosition").onchange = (e) => {
    if (e.target.name !== "subtitlePosition") return;
    choice.position = e.target.value;
    choice.y = positionCenter(choice.position);
    const at = layout(frame?.width || 100, frame?.height || 100, choice);
    Object.assign(choice, { x: at.x, y: at.y });
    syncSubtitleControls();
    saveChoice();
    drawSubtitle();
  };
  $("subtitleFontSize").oninput = (e) => {
    choice.fontScale = Number(e.target.value) / 100;
    $("subtitleFontSizeValue").value = `${e.target.value}%`;
    saveChoice();
    drawSubtitle();
  };
  $("subtitleWidth").oninput = (e) => {
    choice = setSubtitleBoxDimension(choice, "width", Number(e.target.value) / 100);
    syncSubtitleControls();
    saveChoice();
    drawSubtitle();
  };
  $("subtitleHeight").oninput = (e) => {
    choice = setSubtitleBoxDimension(choice, "height", Number(e.target.value) / 100);
    syncSubtitleControls();
    saveChoice();
    drawSubtitle();
  };
  $("subtitleAlignment").onchange = (e) => {
    if (e.target.name !== "subtitleAlignment") return;
    choice.align = e.target.value;
    syncSubtitleControls();
    saveChoice();
    drawSubtitle();
  };
  $("resetSub").onclick = () => {
    choice = { ...DEFAULTS, style: DEFAULT_STYLE };
    setSnapGuides(false, false);
    syncSubtitleControls();
    saveChoice();
    drawSubtitle();
  };
  $("addSubtitle").onclick = () => {
    choice.visible = true;
    syncSubtitleControls();
    saveChoice();
    drawSubtitle();
  };
  $("burn").onchange = drawSubtitle;
  new ResizeObserver(drawEditor).observe($("stage"));
}

function choose(f) {
  formError("");
  if (f !== file) {
    blurRegions = [];
    selectedBlur = null;
  }
  file = f;
  if (f && f.size > config.maxMb * 1e6) {
    formError(`That file is over ${config.maxMb} MB.`);
    file = null;
  }
  $("pick").textContent = file ? `${file.name} (${(file.size / 1e6).toFixed(1)} MB)` : "Choose a video";
  $("go").disabled = !file;
  $("editVideo").disabled = !file;
  preview(file);
}

function step(name, percent, label) {
  const items = [...$("steps").children];
  const at = items.findIndex((li) => li.dataset.s === name);
  items.forEach((li, i) => (li.className = i < at ? "done" : i === at ? "now" : ""));
  $("fill").style.width = percent + "%";
  $("status").textContent = label || (at >= 0 ? items[at].textContent + "…" : "Waiting for the video ahead of yours…");
}

function upload(e) {
  e.preventDefault();
  if (!file) return;
  formError("");
  show("progress");
  step("uploading", 0);
  tg.enableClosingConfirmation();
  const q = new URLSearchParams({
    name: file.name,
    voice: $("voice").value,
    language: $("language").value,
    background: $("background").value,
    burn: $("burn").value,
    size: choice.size,
    fontScale: choice.fontScale.toFixed(3),
    sw: choice.width.toFixed(4),
    sh: choice.height.toFixed(4),
    align: choice.align,
    position: choice.position,
    visible: choice.visible ? "1" : "0",
    style: normalizeSubtitleStyle(choice.style),
    blur: JSON.stringify(blurRegions),
  });
  // Send what the preview shows.
  const at = frame ? layout(frame.width, frame.height, choice) : choice;
  q.set("sx", at.x.toFixed(4));
  q.set("sy", at.y.toFixed(4));
  $("preview").pause();
  const xhr = new XMLHttpRequest();
  const fail = (text) => {
    tg.disableClosingConfirmation();
    show("form");
    formError(text);
  };
  xhr.open("POST", "/api/jobs?" + q);
  xhr.setRequestHeader("Authorization", "tma " + tg.initData);
  xhr.upload.onprogress = (ev) => ev.lengthComputable && step("uploading", (ev.loaded / ev.total) * 5, `Uploading ${Math.round((ev.loaded / ev.total) * 100)}%`);
  xhr.onload = () => {
    let body = {};
    try {
      body = JSON.parse(xhr.responseText);
    } catch {}
    if (xhr.status !== 201) return fail(body.error || "Upload failed.");
    tg.disableClosingConfirmation();
    open(body.id);
  };
  xhr.onerror = () => fail("Upload failed. Check your connection.");
  xhr.send(file);
}

async function open(id) {
  clearTimeout(timer);
  current = id;
  tg.BackButton.show();
  let job;
  try {
    job = await api("jobs/" + id);
  } catch (err) {
    if (current !== id) return;
    if (!err.status) return void (timer = setTimeout(() => open(id), 3000)); // offline for a moment
    $("failText").textContent = err.message;
    return show("failed");
  }
  if (current !== id) return;
  if (job.status === "failed") {
    $("failText").textContent = job.error;
    return show("failed");
  }
  if (job.status === "done") return result(job);
  show("progress");
  step(job.status, job.progress);
  timer = setTimeout(() => open(id), 2000);
}

const absolute = (path) => new URL(path, location.href).href;

function download(path, name) {
  const url = absolute(path + "&download");
  if (tg.isVersionAtLeast("8.0")) tg.downloadFile({ url, file_name: name });
  else tg.openLink(url);
}

function result(job) {
  const video = $("video");
  const base = job.name.replace(/\.[^.]+$/, "");
  video.replaceChildren();
  video.src = job.files.video;
  if (!job.options.burn) video.append(Object.assign(document.createElement("track"), { kind: "subtitles", srclang: "my", label: "မြန်မာ", src: job.files.vtt, default: true }));
  $("note").textContent = "Kept for 24 hours.";
  $("dlVideo").onclick = () => download(job.files.video, `${base}.myanmar.mp4`);
  $("dlSrt").onclick = () => download(job.files.srt, `${base}.my.srt`);
  $("send").onclick = () => {
    $("send").disabled = true;
    $("note").textContent = "Sending…";
    const send = async () => {
      try {
        await api(`jobs/${job.id}/send`, { method: "POST" });
        $("note").textContent = "Sent. Check your chat with the bot.";
      } catch (err) {
        $("note").textContent = err.message;
      }
      $("send").disabled = false;
    };
    if (tg.isVersionAtLeast("6.9")) tg.requestWriteAccess(send);
    else send();
  };
  $("remove").onclick = () => {
    const run = async (ok) => {
      if (!ok) return;
      try {
        await api("jobs/" + job.id, { method: "DELETE" });
        home();
      } catch (err) {
        $("note").textContent = err.message;
      }
    };
    if (tg.isVersionAtLeast("6.2")) tg.showConfirm("Delete this video?", run);
    else run(confirm("Delete this video?"));
  };
  $("lines").replaceChildren(
    ...job.lines.map((l) => {
      const row = el("div", "line");
      const body = el("div", "");
      body.append(el("div", "my", l.my), el("div", "src", l.source));
      row.append(el("time", "", `${Math.floor(l.start / 60)}:${String(Math.floor(l.start % 60)).padStart(2, "0")}`), body);
      row.onclick = () => {
        video.currentTime = l.dubStart;
        video.play();
      };
      return row;
    }),
  );
  show("result");
}

let vxToastTimer;
function vxToast(text) {
  const node = $("vxToast");
  if (!node) return;
  node.textContent = text;
  node.hidden = false;
  clearTimeout(vxToastTimer);
  vxToastTimer = setTimeout(() => { node.hidden = true; }, 1800);
}

function vxSetTab(id) {
  document.querySelectorAll("#vxBottomNav .vx-nav-btn").forEach((btn) => {
    const active = btn.dataset.vxTab === id;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
}

function vxTelegramId() {
  return tg?.initDataUnsafe?.user?.id ?? "Telegram ID (auto)";
}

function openPlaceholder(route) {
  disposeTtsStudio();
  closeEditor();
  vxSetTab(route === "voice" || route === "tts" || route === "settings" ? route : "home");
  tg.BackButton.show();
  resetVoiceStudioHeaderPill();
  const titleEl = $("vxPlaceholderTitle");
  const subEl = $("vxPlaceholderSub");
  const bodyEl = $("vxPlaceholderBody");

  if (route === "voice") {
    titleEl.textContent = "Voice Studio";
    subEl.textContent = "စာသားမှ အသံတူ Clone ဖန်တီးရန်";
    bodyEl.replaceChildren();
    show("vxPlaceholder");
    window.scrollTo({ top: 0, behavior: "smooth" });
    mountVoiceStudio({ container: bodyEl, tg, api });
    return;
  }
  if (route === "tts") {
    titleEl.textContent = "TTS Studio";
    subEl.textContent = "မြန်မာစာသားမှ အသံဖိုင် အမြန်ဖန်တီးရန်";
    bodyEl.replaceChildren();
    show("vxPlaceholder");
    $("vxPlaceholder").scrollTop = 0;
    window.scrollTo({ top: 0, behavior: "smooth" });

    void import("./tts-studio.js")
      .then(({ mountTtsStudio }) => {
        if ($("vxPlaceholder").hidden || titleEl.textContent !== "TTS Studio") return;
        cleanupTtsStudio = mountTtsStudio({ container: bodyEl });
      })
      .catch((error) => {
        console.error("TTS Studio initialization failed.", error);
        if ($("vxPlaceholder").hidden || titleEl.textContent !== "TTS Studio") return;
        bodyEl.replaceChildren(el("p", "vx-info-note", "TTS Studio could not be loaded. Please try again later."));
      });
    return;
  }

  const copy = {
    voice: {
      title: "Voice Studio",
      sub: "စာသားမှ အသံတူ Clone ဖန်တီးရန်",
      body: [el("p", "", "Voice cloning tools will be connected in a later phase. Use Back to Home to return to the dashboard.")],
    },
    tts: {
      title: "TTS Studio",
      sub: "မြန်မာစာသားမှ အသံဖိုင် အမြန်ဖန်တီးရန်",
      body: [el("p", "", "Standalone Myanmar text-to-speech controls will be connected in a later phase without affecting existing backend endpoints.")],
    },
    download: {
      title: "ဗီဒီယို ဒေါင်းလုဒ်",
      sub: "YouTube၊ TikTok၊ Facebook link downloader",
      body: [el("p", "", "Link import and media download controls will be implemented in a later phase.")],
    },
    support: {
      title: "Support သို့ ဆက်သွယ်ရန်",
      sub: "@VoiceXAIAdmin",
      body: [el("p", "", "Contact @VoiceXAIAdmin in Telegram if you run into any issue with dubbing, subtitles, or exports.")],
    },
    settings: {
      title: "Settings",
      sub: "Account & App Info (Read-Only)",
      body: (() => {
        const nameRow = el("div", "vx-info-row");
        nameRow.append(el("span", "dim", "Telegram Name"), el("strong", "", config.name || "Owner"));
        const idRow = el("div", "vx-info-row");
        idRow.append(el("span", "dim", "User ID"), el("strong", "", String(vxTelegramId())));
        const statusRow = el("div", "vx-info-row");
        statusRow.append(el("span", "dim", "Server Status"), el("strong", "", config.ready ? "အဆင်သင့်" : "ပြင်ဆင်နေဆဲ"));
        const limitRow = el("div", "vx-info-row");
        limitRow.append(el("span", "dim", "Video Limit"), el("strong", "", `${config.maxMinutes} min · ${config.maxMb} MB`));
        const note = el("p", "vx-info-note", "API keys are configured strictly on the server and are never entered in this interface.");
        return [nameRow, idRow, statusRow, limitRow, note];
      })(),
    },
  };

  const view = copy[route] || copy.settings;
  titleEl.textContent = view.title;
  subEl.textContent = view.sub;
  bodyEl.replaceChildren(...view.body);
  show("vxPlaceholder");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openRecap() {
  disposeTtsStudio();
  closeEditor();
  vxSetTab("recap");
  tg.BackButton.show();
  show("form");
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (!config.ready) formError("The app is not fully set up yet. The owner needs to add its API keys.");
}

async function openHistory() {
  disposeTtsStudio();
  closeEditor();
  tg.BackButton.show();
  show("history");
  window.scrollTo({ top: 0, behavior: "smooth" });
  await refreshJobs(false);
}

function vxNavigate(route) {
  if (route === "home") return home();
  if (route === "recap") return openRecap();
  if (route === "history") return openHistory();
  return openPlaceholder(route);
}

function setupVxHome() {
  $("vxUserName").textContent = config.name || "Owner";
  $("vxUserId").textContent = `User ID: ${vxTelegramId()}`;
  const badge = $("vxReadyBadge");
  const readyText = $("vxReadyText");
  if (config.ready) {
    badge.classList.remove("is-pending");
    readyText.textContent = "အဆင်သင့်";
  } else {
    badge.classList.add("is-pending");
    readyText.textContent = "ပြင်ဆင်နေဆဲ";
  }
  document.querySelectorAll("[data-vx-route]").forEach((btn) => {
    btn.onclick = () => vxNavigate(btn.dataset.vxRoute);
  });
  document.querySelectorAll("[data-vx-toast]").forEach((btn) => {
    btn.onclick = () => vxToast(btn.dataset.vxToast);
  });
  document.querySelectorAll("#vxBottomNav .vx-nav-btn").forEach((btn) => {
    btn.onclick = () => vxNavigate(btn.dataset.vxTab);
  });
}

async function refreshJobs(showWithForm = false) {
  try {
    const list = await api("jobs");
    if (current) return;
    const labels = { done: "Ready", failed: "Failed" };
    $("jobs").replaceChildren(
      ...(list.length
        ? list.map((j) => {
            const row = el("div", "job");
            row.append(el("span", "", j.name), el("span", "", labels[j.status] || "Working…"));
            row.onclick = () => open(j.id);
            return row;
          })
        : [el("p", "dim", "No videos yet.")]),
    );
    if (showWithForm && list.length) show("form", "history");
  } catch (err) {
    formError(err.message);
  }
}

async function home() {
  disposeTtsStudio();
  clearTimeout(timer);
  current = null;
  tg.BackButton.hide();
  closeEditor();
  $("video").pause();
  $("form").reset();
  syncSubtitleControls();
  choose(null);
  resetVoiceStudioHeaderPill();
  vxSetTab("home");
  show("vxHome");
  window.scrollTo({ top: 0, behavior: "smooth" });
  await refreshJobs(false);
}

async function start() {
  if (!tg?.initData) return show("gate");
  tg.ready();
  tg.expand();
  tg.BackButton.onClick(home);
  try {
    config = await api("me");
  } catch (err) {
    $("gateText").textContent = err.message;
    return show("gate");
  }
  $("greeting").textContent = `Hi ${config.name}. Video in, Myanmar voice and subtitles out.`;
  $("limits").textContent = `Any language · up to ${config.maxMinutes} minutes and ${config.maxMb} MB`;
  setupVxHome();
  setUpPreview();
  $("file").onchange = (e) => choose(e.target.files[0]);
  $("form").onsubmit = upload;
  document.querySelectorAll(".home").forEach((b) => (b.onclick = home));
  await home();
  if (!config.ready) formError("The app is not fully set up yet. The owner needs to add its API keys.");
}

start();
