// Voice Studio Phase 1 frontend module (CAMB.AI /tts-stream via server-side API only).
// Uses safe DOM APIs only (no innerHTML with untrusted data) and never stores API keys.

const make = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== "") node.textContent = text;
  return node;
};

let activePollTimer = null;
let lastHeaderBtn = null;
let savedHeaderText = "Credit";

export function resetVoiceStudioHeaderPill() {
  if (activePollTimer) {
    clearTimeout(activePollTimer);
    activePollTimer = null;
  }
  if (lastHeaderBtn) {
    lastHeaderBtn.textContent = savedHeaderText;
    lastHeaderBtn = null;
  }
}

function setHeaderMinutes(balance, unlimited = false) {
  const btn = document.querySelector("#vxPlaceholder .vx-topbar-actions button");
  if (!btn) return;
  if (!lastHeaderBtn) {
    lastHeaderBtn = btn;
    savedHeaderText = btn.textContent || "Credit";
  }
  if (unlimited) {
    btn.textContent = "Unlimited";
    return;
  }
  const formatted = Number.isInteger(balance) ? String(balance) : Number(balance || 0).toFixed(2).replace(/\.?0+$/, "");
  btn.textContent = `${formatted} မိနစ်`;
}

function newIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `vs-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function mountVoiceStudio({ container, tg, api }) {
  resetVoiceStudioHeaderPill();
  const root = make("div", "vs-stack");
  container.replaceChildren(root);

  const state = {
    isOwner: false, // always overwritten by server /api/voice-studio/me
    unlimitedMinutes: false,
    minutesBalance: 0,
    maxChars: 500,
    cambReady: false,
    model: "mars-8.1-pro",
    maxSampleMb: 25,
    voices: [],
    selectedVoiceId: null,
    activeTab: "own",
    speed: 12,
    pitch: 0,
    busy: false,
    pendingIdemKey: null,
    lastJob: null,
    usageHistory: [],
  };

  setHeaderMinutes(0);

  const alertBox = make("div", "vs-alert");
  alertBox.hidden = true;
  const setAlert = (kind, msg) => {
    if (!msg) {
      alertBox.hidden = true;
      alertBox.textContent = "";
      return;
    }
    alertBox.hidden = false;
    alertBox.className = `vs-alert ${kind === "error" ? "vs-tglass-red" : "vs-tglass-green"}`;
    alertBox.textContent = msg;
  };
  root.append(alertBox);

  // Card 1: Text input
  const textCard = make("section", "vs-card");
  const textHead = make("div", "vs-head");
  const tTitleRow = make("div", "vs-title-row");
  tTitleRow.append(make("span", "vs-num", "1"), make("strong", "vx-my-tight", "အသံထွက်မည့် စာသား"));
  const counterEl = make("span", "vs-meta", `0 / ${state.maxChars} လုံး`);
  textHead.append(tTitleRow, counterEl);

  const textarea = make("textarea", "vs-textarea vx-my");
  textarea.placeholder = "မြန်မာစာသား ရိုက်ထည့်ပါ / ကူးထည့်ပါ...";
  textarea.maxLength = state.maxChars;
  const syncCounter = () => {
    counterEl.textContent = `${textarea.value.length} / ${state.maxChars} လုံး`;
    state.pendingIdemKey = null; // new text creates a new idempotency key
  };
  textarea.oninput = syncCounter;

  const chipRow = make("div", "vs-row");
  const btnGreet = make("button", "vs-pill vs-tglass-purple", "မင်္ဂလာပါ");
  btnGreet.type = "button";
  btnGreet.onclick = () => {
    textarea.value = "မင်္ဂလာပါ။ VoiceX AI မှ ကြိုဆိုပါတယ်။";
    syncCounter();
  };
  const btnPaste = make("button", "vs-pill vs-tglass-green", "ကူးထည့်မည်");
  btnPaste.type = "button";
  btnPaste.onclick = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      textarea.value = clip.slice(0, state.maxChars);
      syncCounter();
    } catch {
      setAlert("error", "စာသားကူးထည့်ခွင့် မရှိပါ။ အကွက်ထဲ ဖိနှိပ်ပြီး Paste လုပ်ပါ။");
    }
  };
  const btnClear = make("button", "vs-pill vs-tglass-red", "ရှင်းမည်");
  btnClear.type = "button";
  btnClear.onclick = () => {
    textarea.value = "";
    syncCounter();
    setAlert("", "");
  };
  chipRow.append(btnGreet, btnPaste, btnClear);
  textCard.append(textHead, textarea, chipRow);

  // Card 2: Voice selection (ကိုယ်ပိုင်အသံ | Persona)
  const voiceCard = make("section", "vs-card");
  const vHead = make("div", "vs-head");
  const vTitleRow = make("div", "vs-title-row");
  vTitleRow.append(make("span", "vs-num", "2"), make("strong", "vx-my-tight", "အသံ ရွေးချယ်ရန်"));
  vHead.append(vTitleRow);

  const seg = make("div", "vs-seg");
  const tabOwn = make("button", "vs-seg-btn vs-tglass-purple", "ကိုယ်ပိုင်အသံ");
  tabOwn.type = "button";
  const tabPersona = make("button", "vs-seg-btn", "Persona");
  tabPersona.type = "button";
  seg.append(tabOwn, tabPersona);

  const tabBody = make("div", "vs-stack");
  voiceCard.append(vHead, seg, tabBody);

  // Primary CTA + Output area
  const ctaBtn = make("button", "vs-cta", "အသံ ထုတ်မည်");
  ctaBtn.type = "button";
  const etaNote = make("p", "vs-meta", "CAMB.AI /tts-stream · အောင်မြင်မှသာ မိနစ် နုတ်ပါမည်");
  etaNote.style.textAlign = "center";

  const outputCard = make("section", "vs-card");
  outputCard.hidden = true;

  const historyCard = make("section", "vs-card");
  historyCard.hidden = true;

  root.append(textCard, voiceCard, ctaBtn, etaNote, outputCard, historyCard);

  function renderOutput() {
    const job = state.lastJob;
    if (!job) {
      outputCard.hidden = true;
      return;
    }
    outputCard.hidden = false;
    outputCard.replaceChildren();
    outputCard.append(make("strong", "vx-my-tight", "ထုတ်လုပ်မှု ရလဒ်"));
    const chargeLabel = job.unlimitedMinutes ? "Unlimited" : `${job.chargedMinutes || 0} မိနစ်`;
    const statusLine = make("p", "vs-meta", `Status: ${job.status} · Charged: ${chargeLabel}`);
    outputCard.append(statusLine);

    if (job.status === "failed" && job.error) {
      const errEl = make("p", "vs-alert vs-tglass-red", job.error);
      outputCard.append(errEl);
      return;
    }
    if (job.status === "done" && job.audioUrl) {
      const audio = document.createElement("audio");
      audio.className = "vs-audio";
      audio.controls = true;
      audio.src = job.audioUrl;
      const dlRow = make("div", "vs-row");
      const dl = make("a", "vs-pill vs-tglass-green", "MP3 ဒေါင်းလုဒ်");
      dl.href = job.downloadUrl;
      dl.download = `voicex-tts-${job.id.slice(0, 8)}.mp3`;
      dlRow.append(dl);
      outputCard.append(audio, dlRow);
    }
  }

  function renderHistory() {
    if (!state.usageHistory.length) {
      historyCard.hidden = true;
      return;
    }
    historyCard.hidden = false;
    historyCard.replaceChildren(make("strong", "vx-my-tight", "အသုံးပြုမှု မှတ်တမ်း"));
    for (const h of state.usageHistory.slice(0, 5)) {
      const label = h.type === "grant"
        ? `+${h.minutes} မိနစ်`
        : h.status === "done"
          ? h.unlimitedMinutes ? "Unlimited" : `-${h.minutes} မိနစ်`
          : "0 မိနစ် (Failed)";
      const row = make("p", "vs-meta", `${h.voiceName || h.reason || "Voice Studio"} · ${label}`);
      historyCard.append(row);
    }
  }

  function renderTab() {
    tabOwn.className = `vs-seg-btn ${state.activeTab === "own" ? "vs-tglass-purple" : ""}`;
    tabPersona.className = `vs-seg-btn ${state.activeTab === "persona" ? "vs-tglass-purple" : ""}`;
    tabBody.replaceChildren();

    if (state.activeTab === "own") {
      // Speed control
      const speedLabel = make("div", "vs-head");
      const speedOut = make("span", "vs-meta", `${state.speed >= 0 ? "+" : ""}${state.speed}%`);
      speedLabel.append(make("span", "vx-my-tight", "အမြန်နှုန်း"), speedOut);
      const speedRow = make("div", "vs-slider-row");
      const sMinus = make("button", "vs-pill vs-tglass-red", "-");
      sMinus.type = "button";
      const sRange = document.createElement("input");
      sRange.type = "range";
      sRange.min = "-50";
      sRange.max = "50";
      sRange.value = String(state.speed);
      sRange.className = "vs-slider";
      const sPlus = make("button", "vs-pill vs-tglass-green", "+");
      sPlus.type = "button";
      const setSpeed = (v) => {
        state.speed = Math.max(-50, Math.min(50, v));
        sRange.value = String(state.speed);
        speedOut.textContent = `${state.speed >= 0 ? "+" : ""}${state.speed}%`;
        state.pendingIdemKey = null;
      };
      sMinus.onclick = () => setSpeed(state.speed - 5);
      sPlus.onclick = () => setSpeed(state.speed + 5);
      sRange.oninput = () => setSpeed(Number(sRange.value));
      speedRow.append(sMinus, sRange, sPlus);

      // Pitch control
      const pitchLabel = make("div", "vs-head");
      const pitchOut = make("span", "vs-meta", `${state.pitch >= 0 ? "+" : ""}${state.pitch} Hz`);
      pitchLabel.append(make("span", "vx-my-tight", "အသံနိမ့်မြင့်"), pitchOut);
      const pitchRow = make("div", "vs-slider-row");
      const pMinus = make("button", "vs-pill vs-tglass-red", "-");
      pMinus.type = "button";
      const pRange = document.createElement("input");
      pRange.type = "range";
      pRange.min = "-12";
      pRange.max = "12";
      pRange.value = String(state.pitch);
      pRange.className = "vs-slider";
      const pPlus = make("button", "vs-pill vs-tglass-green", "+");
      pPlus.type = "button";
      const setPitch = (v) => {
        state.pitch = Math.max(-12, Math.min(12, v));
        pRange.value = String(state.pitch);
        pitchOut.textContent = `${state.pitch >= 0 ? "+" : ""}${state.pitch} Hz`;
        state.pendingIdemKey = null;
      };
      pMinus.onclick = () => setPitch(state.pitch - 1);
      pPlus.onclick = () => setPitch(state.pitch + 1);
      pRange.oninput = () => setPitch(Number(pRange.value));
      pitchRow.append(pMinus, pRange, pPlus);

      const note = make("div", "vs-empty", "Phase 1 တွင် Persona tab မှ verified CAMB AI အသံကို ရွေးချယ်ပြီး TTS ထုတ်ယူနိုင်ပါသည်။");
      tabBody.append(speedLabel, speedRow, pitchLabel, pitchRow, note);
      return;
    }

    // Persona tab (empty state + server-verified Owner upload/management)
    if (state.isOwner) {
      const box = make("div", "vs-card");
      box.append(make("strong", "", "Owner Voice Upload"));
      const hint = make("p", "vs-meta", `MP3, WAV, M4A · ≤ ${state.maxSampleMb} MB (Server-verified Owner only)`);
      const nameInput = make("input", "vs-input");
      nameInput.placeholder = "Persona အသံနာမည်";
      const cambIdInput = make("input", "vs-input");
      cambIdInput.type = "number";
      cambIdInput.placeholder = "Verified CAMB voice_id (integer)";
      const langSelect = document.createElement("select");
      langSelect.className = "vs-input";
      langSelect.append(new Option("မြန်မာ (my-mm)", "my-mm"), new Option("English (en-us)", "en-us"));
      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = ".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4";
      const consentLabel = make("label", "vs-meta");
      const consentChk = document.createElement("input");
      consentChk.type = "checkbox";
      consentLabel.append(consentChk, document.createTextNode(" ကိုယ်ပိုင်အသံ သို့မဟုတ် ခွင့်ပြုချက်ရှိသော အသံဖြစ်ကြောင်း အတည်ပြုပါ။"));

      const saveBtn = make("button", "vs-pill vs-tglass-green", "Save to Persona");
      saveBtn.type = "button";
      saveBtn.onclick = async () => {
        try {
          setAlert("", "");
          const name = nameInput.value.trim();
          if (!name) return setAlert("error", "အသံနာမည် ထည့်ပါ။");
          const file = fileInput.files?.[0];
          const cambVoiceId = cambIdInput.value.trim() ? Number(cambIdInput.value.trim()) : null;
          if (file) {
            if (!consentChk.checked) return setAlert("error", "ခွင့်ပြုချက် အတည်ပြုချက်ကို အမှန်ခြစ်ပါ။");
            const qs = new URLSearchParams({
              name,
              filename: file.name,
              language: langSelect.value,
              consent: "1",
              ...(cambVoiceId ? { cambVoiceId: String(cambVoiceId), verified: "1" } : {}),
            });
            const res = await api(`voice-studio/voices?${qs.toString()}`, { method: "POST", body: file });
            state.voices.unshift(res.voice);
            state.selectedVoiceId = res.voice.id;
          } else {
            const res = await fetch("/api/voice-studio/voices", {
              method: "POST",
              headers: {
                Authorization: `tma ${tg.initData}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                name,
                language: langSelect.value,
                cambVoiceId,
                verified: Boolean(cambVoiceId),
              }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error || "Failed to save voice.");
            state.voices.unshift(body.voice);
            state.selectedVoiceId = body.voice.id;
          }
          setAlert("ok", "Persona အသံကို သိမ်းဆည်းပြီးပါပြီ။");
          renderTab();
        } catch (err) {
          setAlert("error", err.message);
        }
      };

      const fieldWrap = make("div", "vs-stack");
      fieldWrap.append(hint, nameInput, cambIdInput, langSelect, fileInput, consentLabel, saveBtn);
      box.append(fieldWrap);
      tabBody.append(box);
    }

    if (!state.voices.length) {
      tabBody.append(make("div", "vs-empty", "Persona အသံများ ထည့်သွင်းရန် အလွတ်ထားပါသည်။"));
      return;
    }

    for (const v of state.voices) {
      const selected = v.id === state.selectedVoiceId;
      const item = make("div", `vs-voice-item ${selected ? "is-selected" : ""}`);
      item.append(
        make("strong", "", v.name),
        make("span", "vs-meta", `${v.language} · ${v.format}${v.cambVoiceId ? ` · CAMB #${v.cambVoiceId}` : " · CAMB voice_id လိုအပ်"}`),
      );
      if (v.sampleUrl) {
        const audio = document.createElement("audio");
        audio.className = "vs-audio";
        audio.controls = true;
        audio.src = v.sampleUrl;
        item.append(audio);
      }
      const actions = make("div", "vs-row");
      const pick = make("button", `vs-pill ${selected ? "vs-tglass-green" : "vs-tglass-purple"}`, selected ? "TTS Selected" : "Use for TTS");
      pick.type = "button";
      pick.onclick = () => {
        state.selectedVoiceId = v.id;
        state.pendingIdemKey = null;
        renderTab();
      };
      actions.append(pick);

      if (state.isOwner) {
        const renameBtn = make("button", "vs-pill vs-tglass-purple", "Rename");
        renameBtn.type = "button";
        renameBtn.onclick = () => {
          const editRow = make("div", "vs-row");
          const input = make("input", "vs-input");
          input.value = v.name;
          input.maxLength = 60;
          const saveEdit = make("button", "vs-pill vs-tglass-green", "Save");
          saveEdit.type = "button";
          const cancelEdit = make("button", "vs-pill vs-tglass-red", "Cancel");
          cancelEdit.type = "button";
          saveEdit.onclick = async () => {
            const nextName = input.value.trim();
            if (!nextName) return setAlert("error", "အသံနာမည် ကွက်လပ် မထားရပါ။");
            try {
              const res = await fetch(`/api/voice-studio/voices/${v.id}`, {
                method: "PATCH",
                headers: {
                  Authorization: `tma ${tg.initData}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ name: nextName }),
              });
              const body = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(body.error || "Rename failed.");
              v.name = body.voice.name;
              renderTab();
            } catch (err) {
              setAlert("error", err.message);
            }
          };
          cancelEdit.onclick = () => renderTab();
          editRow.append(input, saveEdit, cancelEdit);
          item.append(editRow);
          renameBtn.disabled = true;
        };
        const delBtn = make("button", "vs-pill vs-tglass-red", "Delete");
        delBtn.type = "button";
        delBtn.onclick = async () => {
          try {
            await api(`voice-studio/voices/${v.id}`, { method: "DELETE" });
            state.voices = state.voices.filter((x) => x.id !== v.id);
            if (state.selectedVoiceId === v.id) state.selectedVoiceId = null;
            renderTab();
          } catch (err) {
            setAlert("error", err.message);
          }
        };
        actions.append(renameBtn, delBtn);
      }
      item.append(actions);
      tabBody.append(item);
    }
  }

  tabOwn.onclick = () => { state.activeTab = "own"; renderTab(); };
  tabPersona.onclick = () => { state.activeTab = "persona"; renderTab(); };

  async function refreshAccount() {
    const me = await api("voice-studio/me");
    state.isOwner = Boolean(me.isOwner);
    state.unlimitedMinutes = Boolean(me.unlimitedMinutes);
    state.minutesBalance = Number(me.minutesBalance || 0);
    state.maxChars = Number(me.maxChars || 500);
    state.cambReady = Boolean(me.cambReady);
    state.model = me.model || state.model;
    state.maxSampleMb = Number(me.maxSampleMb || 25);
    state.usageHistory = Array.isArray(me.usageHistory) ? me.usageHistory : [];
    textarea.maxLength = state.maxChars;
    setHeaderMinutes(state.minutesBalance, state.unlimitedMinutes);
    syncCounter();
    renderHistory();
  }

  async function pollJob(jobId) {
    try {
      const { job } = await api(`voice-studio/jobs/${jobId}`);
      state.lastJob = job;
      renderOutput();
      if (job.status === "queued" || job.status === "processing") {
        activePollTimer = setTimeout(() => pollJob(jobId), 1500);
      } else {
        state.busy = false;
        ctaBtn.disabled = false;
        ctaBtn.textContent = "အသံ ထုတ်မည်";
        state.pendingIdemKey = null;
        await refreshAccount();
      }
    } catch (err) {
      state.busy = false;
      ctaBtn.disabled = false;
      ctaBtn.textContent = "အသံ ထုတ်မည်";
      setAlert("error", err.message);
    }
  }

  ctaBtn.onclick = async () => {
    if (state.busy) return;
    setAlert("", "");
    const text = textarea.value.trim();
    if (!text) return setAlert("error", "အသံထွက်မည့် မြန်မာစာသားကို အရင် ရိုက်ထည့်ပါ။");
    if (!state.selectedVoiceId) {
      state.activeTab = "persona";
      renderTab();
      return setAlert("error", "Persona tab မှ verified CAMB AI အသံတစ်ခုကို အရင် ရွေးချယ်ပါ။");
    }

    if (!state.pendingIdemKey) state.pendingIdemKey = newIdempotencyKey();
    state.busy = true;
    ctaBtn.disabled = true;
    ctaBtn.textContent = "ထုတ်လုပ်နေသည်…";

    try {
      const res = await fetch("/api/voice-studio/generate", {
        method: "POST",
        headers: {
          Authorization: `tma ${tg.initData}`,
          "Content-Type": "application/json",
          "Idempotency-Key": state.pendingIdemKey,
        },
        body: JSON.stringify({
          text,
          voiceId: state.selectedVoiceId,
          speed: state.speed,
          pitch: state.pitch,
          idempotencyKey: state.pendingIdemKey,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Speech generation failed.");
      state.lastJob = body.job;
      renderOutput();
      pollJob(body.job.id);
    } catch (err) {
      state.busy = false;
      ctaBtn.disabled = false;
      ctaBtn.textContent = "အသံ ထုတ်မည်";
      setAlert("error", err.message);
    }
  };

  renderTab();
  try {
    await refreshAccount();
    const { voices } = await api("voice-studio/voices");
    state.voices = Array.isArray(voices) ? voices : [];
    renderTab();
    if (!state.cambReady) {
      setAlert("error", "CAMB AI server အပြင်အဆင် မထည့်ရသေးပါ (Owner မှ server setting ထည့်ရန် လိုအပ်ပါသည်)။");
    }
  } catch (err) {
    setAlert("error", err.message);
  }
}
