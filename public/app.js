import { DEFAULTS, layout, outputSize, placement, resizeSubtitleBox, wrap } from "./subtitle-layout.js";
import { DEFAULT_BLUR_STRENGTH, MAX_BLUR_REGIONS, normalizeBlurRegions } from "./video-editor.js";

const tg = window.Telegram?.WebApp;
const $ = (id) => document.getElementById(id);
const sections = ["gate", "form", "history", "progress", "failed", "result"];
const show = (...names) => {
  sections.forEach((s) => ($(s).hidden = !names.includes(s)));
  swipes();
};
const el = (tag, cls, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
let file, current, timer;
let config = { maxMb: 100, maxMinutes: 10 };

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
let choice = savedChoice();
let frame = null; // size of the exported video, once known
let drag = null;

function savedChoice() {
  try {
    const s = JSON.parse(localStorage.getItem("subtitle"));
    return placement(s.x, s.y, s.size, s.width, s.align);
  } catch {
    return { ...DEFAULTS };
  }
}

function saveChoice() {
  try {
    localStorage.setItem("subtitle", JSON.stringify(choice));
  } catch {} // private browsing: the choice lasts until the app is closed
}

// Telegram closes or minimises the app on a downward swipe, which would fight the drag.
function swipes() {
  if (!tg?.isVersionAtLeast("7.7")) return;
  if (!$("form").hidden && !$("subs").hidden) tg.disableVerticalSwipes();
  else tg.enableVerticalSwipes();
}

function beginSubtitleResize(e, side) {
  if (gesture || !e.isPrimary || !frame) return;
  e.preventDefault();
  e.stopPropagation();
  const sub = $("sub");
  const box = $("stage").getBoundingClientRect();
  const at = layout(frame.width, frame.height, choice);
  gesture = {
    id: e.pointerId,
    node: sub,
    mode: `resize-${side}`,
    box,
    startX: e.clientX,
    startChoice: { ...choice, x: at.x, width: at.boxWidth },
  };
  sub.setPointerCapture(e.pointerId);
  sub.classList.add("dragging");
}

function subtitleResizeHandle(side) {
  const handle = el("button", `subtitle-resize ${side}`, "↔");
  handle.type = "button";
  handle.setAttribute("aria-label", `Resize subtitle width from ${side}`);
  handle.title = `Resize subtitle width from ${side}`;
  handle.onpointerdown = (e) => beginSubtitleResize(e, side);
  return handle;
}

function drawSubtitle() {
  const burn = $("burn").value === "1";
  $("sub").hidden = !frame || !burn;
  $("subtitleTool").hidden = !burn;
  $("previewNote").textContent = !burn
    ? "Separate subtitles are placed by the video player. Choose “On the video” to position them."
    : $("preview").dataset.broken
      ? "This phone can't show this video, but you can still place the subtitle."
      : "Hold the subtitle and drag it. Tap the video to play or pause.";
  if (!frame) return;
  const at = layout(frame.width, frame.height, choice);
  const scale = $("stage").clientWidth / frame.width;
  if (!scale) return;
  Object.assign($("layer").style, { width: `${frame.width}px`, height: `${frame.height}px`, transform: `scale(${scale})` });
  const sub = $("sub");
  Object.assign(sub.style, {
    left: `${(at.x - at.boxWidth / 2) * frame.width}px`,
    top: `${at.y * frame.height}px`,
    width: `${at.boxWidth * frame.width}px`,
    transform: "translateY(-100%)",
    textAlign: at.align,
    alignItems: "stretch",
    fontSize: `${at.fontSize / 2.184}px`,
    lineHeight: `${at.fontSize}px`,
  });
  sub.style.setProperty("--outline", `${2 * at.outline}px`);
  sub.style.setProperty("--px", `${1 / scale}px`);
  const stageWidth = $("stage").clientWidth;
  const boxWidth = at.boxWidth * stageWidth;
  const handleSize = Math.min(44, Math.max(20, boxWidth));
  const halfHandle = handleSize / 2;
  const boxLeft = (at.x - at.boxWidth / 2) * stageWidth;
  const boxRight = (at.x + at.boxWidth / 2) * stageWidth;
  const leftInset = boxWidth >= handleSize * 2 ? Math.max(0, halfHandle - boxLeft) : 0;
  const rightInset = boxWidth >= handleSize * 2 ? Math.max(0, boxRight - stageWidth + halfHandle) : 0;
  sub.style.setProperty("--subtitle-handle-size", `${handleSize / scale}px`);
  const lines = el("div", "subtitle-lines");
  lines.style.alignItems = at.align === "left" ? "flex-start" : at.align === "right" ? "flex-end" : "center";
  lines.append(...wrap(SAMPLE, at.maxChars).slice(0, 2).map((row) => el("span", "", row)));
  const leftHandle = subtitleResizeHandle("left");
  const rightHandle = subtitleResizeHandle("right");
  leftHandle.style.left = `${leftInset / scale}px`;
  rightHandle.style.right = `${rightInset / scale}px`;
  sub.replaceChildren(lines, leftHandle, rightHandle);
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
  $("subtitleWidth").value = String(Math.round(choice.width * 100));
  $("subtitleWidthValue").value = `${Math.round(choice.width * 100)}%`;
  $("subtitleAlign").value = choice.align;
  sub.onpointerdown = (e) => {
    if (gesture || !e.isPrimary || !frame) return;
    e.preventDefault();
    const box = $("stage").getBoundingClientRect();
    const at = layout(frame.width, frame.height, choice);
    gesture = {
      id: e.pointerId,
      node: sub,
      mode: "move",
      box,
      startX: e.clientX,
      startY: e.clientY,
      dx: e.clientX - (box.left + at.x * box.width),
      dy: e.clientY - (box.top + at.y * box.height),
    };
    sub.setPointerCapture(e.pointerId);
    sub.classList.add("dragging");
  };
  sub.onpointermove = (e) => {
    const active = gesture;
    if (e.pointerId !== active?.id || active.node !== sub) return;
    const { box } = active;
    if (active.mode === "resize-left" || active.mode === "resize-right") {
      const resized = resizeSubtitleBox(active.startChoice, active.mode.slice("resize-".length), (e.clientX - active.startX) / box.width);
      Object.assign(choice, { x: resized.x, width: resized.width });
      const percent = Math.round(choice.width * 100);
      $("subtitleWidth").value = String(percent);
      $("subtitleWidthValue").value = `${percent}%`;
      drawSubtitle();
      return;
    }
    const { dx, dy } = active;
    const at = layout(frame.width, frame.height, {
      ...choice,
      x: (e.clientX - dx - box.left) / box.width,
      y: (e.clientY - dy - box.top) / box.height,
    });
    Object.assign(choice, { x: at.x, y: at.y });
    drawSubtitle();
  };
  sub.onpointerup = sub.onpointercancel = endEditorGesture;
  sub.onlostpointercapture = endEditorGesture;
  sub.oncontextmenu = (e) => e.preventDefault();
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
  $("form").querySelector(`[name=size][value=${choice.size}]`).defaultChecked = true;
  $("sizes").onchange = (e) => {
    choice.size = e.target.value;
    saveChoice();
    drawSubtitle();
  };
  $("subtitleWidth").oninput = (e) => {
    choice.width = Number(e.target.value) / 100;
    $("subtitleWidthValue").value = `${e.target.value}%`;
    saveChoice();
    drawSubtitle();
  };
  $("subtitleAlign").onchange = (e) => {
    choice.align = e.target.value;
    saveChoice();
    drawSubtitle();
  };
  $("resetSub").onclick = () => {
    choice = { ...DEFAULTS };
    $("form").querySelector(`[name=size][value=${choice.size}]`).checked = true;
    $("subtitleWidth").value = String(Math.round(choice.width * 100));
    $("subtitleWidthValue").value = `${Math.round(choice.width * 100)}%`;
    $("subtitleAlign").value = choice.align;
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
    background: $("background").value,
    burn: $("burn").value,
    size: choice.size,
    sw: choice.width.toFixed(4),
    align: choice.align,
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

async function home() {
  clearTimeout(timer);
  current = null;
  tg.BackButton.hide();
  closeEditor();
  $("video").pause();
  // reset() restores each control's default, so make the current size the default.
  $("form").querySelector(`[name=size][value=${choice.size}]`).defaultChecked = true;
  $("form").reset();
  $("subtitleWidth").value = String(Math.round(choice.width * 100));
  $("subtitleWidthValue").value = `${Math.round(choice.width * 100)}%`;
  $("subtitleAlign").value = choice.align;
  choose(null);
  show("form");
  try {
    const list = await api("jobs");
    if (current) return;
    const labels = { done: "Ready", failed: "Failed" };
    $("jobs").replaceChildren(
      ...list.map((j) => {
        const row = el("div", "job");
        row.append(el("span", "", j.name), el("span", "", labels[j.status] || "Working…"));
        row.onclick = () => open(j.id);
        return row;
      }),
    );
    if (list.length) show("form", "history");
  } catch (err) {
    formError(err.message);
  }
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
  setUpPreview();
  $("file").onchange = (e) => choose(e.target.files[0]);
  $("form").onsubmit = upload;
  document.querySelectorAll(".home").forEach((b) => (b.onclick = home));
  await home();
  if (!config.ready) formError("The app is not fully set up yet. The owner needs to add its API keys.");
}

start();
