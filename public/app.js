import { DEFAULTS, layout, outputSize, placement, wrap } from "./subtitle-layout.js";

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
    return placement(s.x, s.y, s.size);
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

function drawSubtitle() {
  const burn = $("burn").value === "1";
  $("sub").hidden = !frame || !burn;
  $("sizeRow").hidden = !burn;
  $("previewNote").textContent = !burn
    ? "Separate subtitles are placed by the video player. Choose “On the video” to position them."
    : $("preview").dataset.broken
      ? "This phone can't show this video, but you can still place the subtitle."
      : "Hold the subtitle and drag it. Tap the video to play or pause.";
  if (!frame) return;
  // Lay out in the export's pixels, then scale the whole layer down to the preview.
  const at = layout(frame.width, frame.height, choice);
  const scale = $("stage").clientWidth / frame.width;
  if (!scale) return;
  Object.assign($("layer").style, { width: `${frame.width}px`, height: `${frame.height}px`, transform: `scale(${scale})` });
  const sub = $("sub");
  Object.assign(sub.style, {
    left: `${at.x * frame.width}px`,
    top: `${at.y * frame.height}px`,
    // An ASS font size is the whole line height; a CSS one is smaller (this font's line is 2.184em).
    fontSize: `${at.fontSize / 2.184}px`,
    lineHeight: `${at.fontSize}px`,
  });
  sub.style.setProperty("--outline", `${2 * at.outline}px`);
  sub.style.setProperty("--px", `${1 / scale}px`); // one pixel on the screen
  sub.replaceChildren(...wrap(SAMPLE, at.maxChars).slice(0, 2).map((row) => el("span", "", row)));
}

function showFrame(width, height) {
  frame = outputSize(width, height);
  $("stage").style.setProperty("--ratio", frame.width / frame.height);
  drawSubtitle();
}

function preview(f) {
  const video = $("preview");
  if (video.src) URL.revokeObjectURL(video.src);
  video.removeAttribute("src");
  delete video.dataset.broken;
  frame = null;
  $("subs").hidden = !f;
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
  // iPhones show no picture until a video has played.
  video.play().then(() => video.pause(), () => {});
  drawSubtitle();
}

function setUpPreview() {
  const sub = $("sub");
  sub.onpointerdown = (e) => {
    if (drag || !e.isPrimary) return;
    e.preventDefault();
    sub.setPointerCapture(e.pointerId);
    const box = $("stage").getBoundingClientRect();
    const at = layout(frame.width, frame.height, choice);
    // Keep the grabbed spot under the finger instead of jumping to it.
    drag = { id: e.pointerId, box, dx: e.clientX - at.x * box.width, dy: e.clientY - at.y * box.height };
    sub.classList.add("dragging");
  };
  sub.onpointermove = (e) => {
    if (e.pointerId !== drag?.id) return;
    const { box, dx, dy } = drag;
    const at = layout(frame.width, frame.height, { ...choice, x: (e.clientX - dx) / box.width, y: (e.clientY - dy) / box.height });
    Object.assign(choice, { x: at.x, y: at.y });
    drawSubtitle();
  };
  sub.onpointerup = sub.onpointercancel = sub.onlostpointercapture = (e) => {
    if (e.pointerId !== drag?.id) return;
    drag = null;
    sub.classList.remove("dragging");
    saveChoice();
  };
  sub.oncontextmenu = (e) => e.preventDefault(); // a long press must not open a menu
  $("preview").onclick = () => ($("preview").paused ? $("preview").play() : $("preview").pause());
  $("form").querySelector(`[name=size][value=${choice.size}]`).defaultChecked = true;
  $("sizes").onchange = (e) => {
    choice.size = e.target.value;
    saveChoice();
    drawSubtitle();
  };
  $("resetSub").onclick = () => {
    choice = { ...DEFAULTS };
    $("form").querySelector(`[name=size][value=${choice.size}]`).checked = true;
    saveChoice();
    drawSubtitle();
  };
  $("burn").onchange = drawSubtitle;
  new ResizeObserver(drawSubtitle).observe($("stage"));
}

function choose(f) {
  formError("");
  file = f;
  if (f && f.size > config.maxMb * 1e6) {
    formError(`That file is over ${config.maxMb} MB.`);
    file = null;
  }
  $("pick").textContent = file ? `${file.name} (${(file.size / 1e6).toFixed(1)} MB)` : "Choose a video";
  $("go").disabled = !file;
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
  const q = new URLSearchParams({ name: file.name, voice: $("voice").value, background: $("background").value, burn: $("burn").value, size: choice.size });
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
  $("video").pause();
  // reset() restores each control's default, so make the current size the default.
  $("form").querySelector(`[name=size][value=${choice.size}]`).defaultChecked = true;
  $("form").reset();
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
