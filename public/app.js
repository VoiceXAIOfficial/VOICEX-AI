const tg = window.Telegram?.WebApp;
const $ = (id) => document.getElementById(id);
const sections = ["gate", "form", "history", "progress", "failed", "result"];
const show = (...names) => sections.forEach((s) => ($(s).hidden = !names.includes(s)));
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

function choose(f) {
  formError("");
  file = f;
  if (f && f.size > config.maxMb * 1e6) {
    formError(`That file is over ${config.maxMb} MB.`);
    file = null;
  }
  $("pick").textContent = file ? `${file.name} (${(file.size / 1e6).toFixed(1)} MB)` : "Choose a video";
  $("go").disabled = !file;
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
  const q = new URLSearchParams({ name: file.name, voice: $("voice").value, background: $("background").value, burn: $("burn").value });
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
  $("file").onchange = (e) => choose(e.target.files[0]);
  $("form").onsubmit = upload;
  document.querySelectorAll(".home").forEach((b) => (b.onclick = home));
  await home();
  if (!config.ready) formError("The app is not fully set up yet. The owner needs to add its API keys.");
}

start();
