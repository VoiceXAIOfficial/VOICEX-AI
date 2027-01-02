// VoiceX AI - TTS Studio UI

export function mountTtsStudio({ container }) {
  container.innerHTML = `
    <div class="tts-studio">
      <style>
        .tts-studio {
          display: grid;
          gap: 12px;
          width: 100%;
          min-width: 0;
          color: #F9FAFB;
          font-family: "Noto Sans Myanmar", sans-serif;
        }
        .tts-card {
          min-width: 0;
          background: #151A2E;
          border: 1px solid #353052;
          border-radius: 20px;
          padding: 14px;
          margin: 0;
          box-shadow: 0 12px 28px rgb(0 0 0 / 18%);
        }
        .tts-studio h3 {
          margin: 0 0 16px;
          font-size: 17px;
          line-height: 1.55;
        }
        .tts-studio textarea,
        .tts-studio select {
          display: block;
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
          background: #0B1020;
          color: #F9FAFB;
          border: 1px solid #51476C;
          border-radius: 14px;
          padding: 13px;
          font: inherit;
        }
        .tts-studio textarea {
          min-height: 150px;
          resize: vertical;
          line-height: 1.75;
        }
        .tts-studio button {
          background: #29243F;
          color: #F9FAFB;
          border: 1px solid #51476C;
          border-radius: 13px;
          min-height: 46px;
          padding: 10px 12px;
          font: inherit;
          cursor: pointer;
          overflow-wrap: anywhere;
        }
        .tts-studio button:disabled {
          opacity: .48;
          cursor: not-allowed;
        }
        .tts-studio button[aria-busy="true"] {
          cursor: progress;
        }
        .tts-studio button:focus-visible,
        .tts-studio select:focus-visible,
        .tts-studio textarea:focus-visible {
          outline: 3px solid #A78BFA;
          outline-offset: 2px;
        }
        .tts-row {
          display: flex;
          gap: 8px;
          align-items: center;
          min-width: 0;
          margin-top: 12px;
        }
        .tts-row button {
          flex: 1;
          min-width: 0;
        }
        .tts-field {
          margin-top: 18px;
        }
        .tts-field label {
          display: block;
          margin-bottom: 8px;
          color: #E5E7EB;
          font-weight: 600;
        }
        .tts-select-wrap {
          position: relative;
        }
        .tts-studio select {
          appearance: auto;
          min-height: 48px;
          padding-right: 36px;
          accent-color: #8B5CF6;
        }
        .tts-engine-active {
          background: #8B5CF6 !important;
          border-color: #A78BFA !important;
          color: #fff !important;
          box-shadow: 0 0 0 2px rgb(139 92 246 / 22%);
        }
        .tts-preview {
          width: 100%;
          background: #201A35 !important;
          border-color: #7556BB !important;
          color: #E9DDFF !important;
          text-align: center;
        }
        .tts-muted {
          margin: 0;
          color: #B8B5CA;
          font-size: 13px;
          line-height: 1.6;
          overflow-wrap: anywhere;
        }
        .tts-counter {
          text-align: right;
          margin: -4px 0 8px;
          font-variant-numeric: tabular-nums;
        }
        .tts-slider {
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;
        }
        .tts-slider input {
          flex: 1;
          min-width: 0;
          width: 0;
          accent-color: #8B5CF6;
        }
        .tts-slider button {
          flex: none;
          width: 42px;
          padding: 8px;
          font-size: 20px;
        }
        .tts-primary {
          width: 100%;
          background: #8B5CF6 !important;
          border-color: #A78BFA !important;
          font-weight: bold !important;
          min-height: 56px !important;
          padding: 14px !important;
          font-size: 17px !important;
          box-shadow: 0 8px 22px rgb(139 92 246 / 24%);
        }
        .tts-result {
          border-color: #8B5CF6;
        }
        .tts-result audio {
          width: 100%;
          margin: 12px 0;
        }
        .tts-actions {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 8px;
          margin-top: 12px;
        }
        .tts-actions button { min-width: 0; }
        .tts-studio [hidden] {
          display: none !important;
        }
        @media (max-width: 359px) {
          .tts-card { padding: 12px; border-radius: 17px; }
          .tts-studio h3 { font-size: 16px; }
          .tts-actions { grid-template-columns: 1fr; }
          .tts-slider { gap: 6px; }
          .tts-slider button { width: 38px; }
        }
      </style>

      <section class="tts-card">
        <h3>① အသံထုတ်မည့် စာသား</h3>

        <p id="ttsCount" class="tts-muted tts-counter" aria-live="polite">
          0 / 5000
        </p>

        <textarea
          id="ttsText"
          maxlength="5000"
          placeholder="အသံပြောင်းမည့် စာသား ရိုက်ထည့်ပါ..."
        ></textarea>

        <div class="tts-row">
          <button type="button" id="ttsSample">
            💡 နမူနာစာ
          </button>

          <button type="button" id="ttsClear">
            🗑 ရှင်းမည်
          </button>
        </div>
      </section>

      <section class="tts-card">
        <h3>② အသံ Engine</h3>

        <div class="tts-row">
          <button type="button" id="ttsGemini" aria-pressed="false">
            Gemini
          </button>

          <button type="button" id="ttsEdge" class="tts-engine-active" aria-pressed="true">
            Edge
          </button>
        </div>
        <p class="tts-muted" id="ttsEngineStatus" role="status" aria-live="polite">Edge ကို ရွေးထားပါတယ်။ Gemini 3.8 Flash TTS ကိုလည်း ရွေးချယ်နိုင်ပါပြီ။</p>

        <div class="tts-field">
          <label for="ttsVoice">
            မြန်မာအသံ ရွေးချယ်ရန်
          </label>

          <div class="tts-select-wrap">
            <select id="ttsVoice">
              <optgroup label="Male Voices">
                <option value="my-MM-ThihaNeural">ကိုသီဟ (Edge)</option>
                <option value="Charon">Charon (Gemini)</option>
                <option value="Fenrir">Fenrir (Gemini)</option>
                <option value="Algenib">Algenib (Gemini)</option>
              </optgroup>
              <optgroup label="Female Voices">
                <option value="my-MM-NilarNeural">မနီလာ (Edge)</option>
                <option value="Zephyr">Zephyr (Gemini)</option>
                <option value="Aoede">Aoede (Gemini)</option>
                <option value="Sulafat">Sulafat (Gemini)</option>
              </optgroup>
            </select>
          </div>
          <button type="button" id="ttsVoicePreview" class="tts-preview">
            🔊 နမူနာ နားထောင်မည်
          </button>
          <p id="ttsVoicePreviewStatus" class="tts-muted" role="status" aria-live="polite" hidden></p>
        </div>

        <div class="tts-field">
          <label for="ttsSpeed">အမြန်နှုန်း <output id="ttsSpeedValue">+10%</output>
          </label>

          <div class="tts-slider">
            <button type="button" id="ttsSpeedMinus">−</button>
            <input id="ttsSpeed"
              type="range"
              min="-50"
              max="50"
              step="5"
              value="10">
            <button type="button" id="ttsSpeedPlus">+</button>
          </div>
        </div>

        <div class="tts-field">
          <label for="ttsPitch">အသံမြင့်နှုန်း <output id="ttsPitchValue">+3 Hz</output>
          </label>

          <div class="tts-slider">
            <button type="button" id="ttsPitchMinus">−</button>
            <input id="ttsPitch"
              type="range"
              min="-20"
              max="20"
              value="3">
            <button type="button" id="ttsPitchPlus">+</button>
          </div>
        </div>
        <button type="button" id="ttsAdjustedPreview" class="tts-preview">
          🔊 ချိန်ညှိထားသော အသံနမူနာ နားထောင်မည်
        </button>
        <p id="ttsAdjustedPreviewStatus" class="tts-muted" role="status" aria-live="polite" hidden></p>
      </section>

      <button type="button"
        class="tts-primary"
        id="ttsGenerate">
        🎙️ အသံ ထုတ်မည်
      </button>

      <p id="ttsStatus"
        class="tts-muted"
        role="status"
        aria-live="polite"></p>

      <section id="ttsResult"
        class="tts-card tts-result"
        hidden>

        <h3>🎉 အသံ အောင်မြင်ပြီးပါပြီ</h3>

        <audio id="ttsAudio" controls></audio>

        <div class="tts-actions">
          <button type="button" id="ttsWav">
            📥 WAV ဒေါင်းလုဒ်
          </button>

          <button type="button" id="ttsTelegram">
            📱 Telegram သို့ ပို့မည်
          </button>
        </div>
        <p id="ttsActionStatus" class="tts-muted" role="status" aria-live="polite" hidden></p>
      </section>
    </div>
  `;

  const $ = id => container.querySelector("#" + id);

  const text = $("ttsText");
  const result = $("ttsResult");
  const status = $("ttsStatus");
  const generateButton = $("ttsGenerate");
  const audio = $("ttsAudio");
  const defaultPreviewButton = $("ttsVoicePreview");
  const adjustedPreviewButton = $("ttsAdjustedPreview");
  const wavButton = $("ttsWav");
  const telegramButton = $("ttsTelegram");
  const actionStatus = $("ttsActionStatus");
  const previewAudio = document.createElement("audio");
  previewAudio.preload = "none";
  let audioUrl = null;
  let previewAudioUrl = null;
  let currentResultId = null;
  let generating = false;
  let wavDownloading = false;
  let telegramSending = false;
  let telegramSent = false;
  let disposed = false;
  let generationController = null;
  let previewController = null;
  let previewLoadingMode = null;
  let previewLoadedMode = null;
  let previewLoadedKey = null;
  let previewSeq = 0;

  const PREVIEW_META = {
    default: {
      button: defaultPreviewButton,
      statusId: "ttsVoicePreviewStatus",
      idleLabel: "🔊 နမူနာ နားထောင်မည်",
      loadingLabel: "⏳ နမူနာ ဖန်တီးနေသည်...",
      pauseLabel: "⏸ နမူနာ ရပ်မည်",
    },
    adjusted: {
      button: adjustedPreviewButton,
      statusId: "ttsAdjustedPreviewStatus",
      idleLabel: "🔊 ချိန်ညှိထားသော အသံနမူနာ နားထောင်မည်",
      loadingLabel: "⏳ နမူနာ ဖန်တီးနေသည်...",
      pauseLabel: "⏸ ချိန်ညှိထားသော အသံနမူနာ ရပ်မည်",
    },
  };

  function authHeaders(extra = {}) {
    return {
      Authorization: `tma ${window.Telegram?.WebApp?.initData || ""}`,
      ...extra,
    };
  }

  function setActionStatus(message) {
    actionStatus.textContent = message;
    actionStatus.hidden = !message;
    if (message) actionStatus.scrollIntoView({ block: "nearest" });
  }

  async function isValidMp3Blob(blob) {
    if (!blob || !blob.size) return false;
    const prefix = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
    return prefix.length >= 3 && (
      String.fromCharCode(...prefix.subarray(0, 3)) === "ID3" ||
      prefix.some((byte, index) => byte === 0xff && (prefix[index + 1] & 0xe0) === 0xe0)
    );
  }

  async function isValidWavBlob(blob) {
    if (!blob || blob.size < 44) return false;
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    return (
      String.fromCharCode(...header.subarray(0, 4)) === "RIFF" &&
      String.fromCharCode(...header.subarray(8, 12)) === "WAVE"
    );
  }

  function updateWavButton() {
    wavButton.disabled = generating || wavDownloading || !currentResultId;
    wavButton.setAttribute("aria-busy", String(wavDownloading));
    wavButton.textContent = wavDownloading ? "⏳ WAV ပြောင်းနေသည်..." : "📥 WAV ဒေါင်းလုဒ်";
  }

  function updateTelegramButton() {
    telegramButton.disabled = generating || telegramSending || telegramSent || !currentResultId;
    telegramButton.setAttribute("aria-busy", String(telegramSending));
    telegramButton.textContent = telegramSending
      ? "⏳ Telegram သို့ ပို့နေသည်..."
      : telegramSent
        ? "✅ Telegram သို့ ပို့ပြီးပါပြီ"
        : "📱 Telegram သို့ ပို့မည်";
  }

  function clearAudio() {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = null;
    currentResultId = null;
    wavDownloading = false;
    telegramSending = false;
    telegramSent = false;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    result.hidden = true;
    updateWavButton();
    updateTelegramButton();
    setActionStatus("");
  }

  function setPreviewStatus(mode, message) {
    const el = $(PREVIEW_META[mode].statusId);
    el.textContent = message;
    el.hidden = !message;
    if (message) el.scrollIntoView({ block: "nearest" });
  }

  function clearPreviewStatuses() {
    setPreviewStatus("default", "");
    setPreviewStatus("adjusted", "");
  }

  function updatePreviewButtons() {
    const isPlaying = Boolean(previewAudioUrl) && !previewAudio.paused && !previewAudio.ended;
    for (const mode of ["default", "adjusted"]) {
      const meta = PREVIEW_META[mode];
      const loading = previewLoadingMode === mode;
      const playingThis = isPlaying && previewLoadedMode === mode;
      meta.button.disabled = generating || loading;
      meta.button.setAttribute("aria-busy", String(loading));
      meta.button.setAttribute("aria-pressed", String(playingThis));
      meta.button.textContent = loading
        ? meta.loadingLabel
        : playingThis
          ? meta.pauseLabel
          : meta.idleLabel;
    }
  }

  function clearPreviewAudio() {
    if (previewAudioUrl) URL.revokeObjectURL(previewAudioUrl);
    previewAudioUrl = null;
    previewLoadedMode = null;
    previewLoadedKey = null;
    previewAudio.pause();
    previewAudio.removeAttribute("src");
    previewAudio.load();
    updatePreviewButtons();
  }

  function cancelAndClearPreview({ clearStatus = false } = {}) {
    previewSeq++;
    previewController?.abort();
    previewController = null;
    previewLoadingMode = null;
    clearPreviewAudio();
    if (clearStatus) clearPreviewStatuses();
  }

  previewAudio.addEventListener("play", () => {
    audio.pause();
    updatePreviewButtons();
  });
  previewAudio.addEventListener("pause", updatePreviewButtons);
  previewAudio.addEventListener("ended", () => {
    updatePreviewButtons();
    if (previewLoadedMode) setPreviewStatus(previewLoadedMode, "");
  });
  previewAudio.addEventListener("error", () => {
    if (!previewAudioUrl || disposed) return;
    const mode = previewLoadedMode || "default";
    clearPreviewAudio();
    setPreviewStatus(mode, "အသံနမူနာကို ဖွင့်၍မရပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
  });
  audio.addEventListener("play", () => {
    if (!previewAudio.paused) previewAudio.pause();
  });

  $("ttsWav").disabled = true;
  $("ttsTelegram").disabled = true;

  function setStatus(message) {
    status.textContent = message;
    if (message) status.scrollIntoView({ block: "nearest" });
  }

  function updateCount() {
    $("ttsCount").textContent =
      Array.from(text.value).length + " / 5000";
  }

  const generationControls = [
    text, $("ttsSample"), $("ttsClear"), $("ttsGemini"), $("ttsEdge"), $("ttsVoice"),
    $("ttsSpeedMinus"), $("ttsSpeed"), $("ttsSpeedPlus"),
    $("ttsPitchMinus"), $("ttsPitch"), $("ttsPitchPlus"),
    defaultPreviewButton, adjustedPreviewButton,
  ];

  function setGenerating(value) {
    generating = value;
    generateButton.disabled = value;
    generateButton.setAttribute("aria-busy", String(value));
    generateButton.textContent = value ? "⏳ အသံဖန်တီးနေသည်..." : "🎙️ အသံ ထုတ်မည်";
    generationControls.forEach((control) => { control.disabled = value; });
    updatePreviewButtons();
    updateWavButton();
    updateTelegramButton();
  }

  function clearPreviousGeneration() {
    if (!generating) {
      clearAudio();
      setStatus("");
    }
  }

  function previewKey(mode) {
    const voice = $("ttsVoice").value;
    if (mode === "default") return `default:${voice}`;
    return `adjusted:${voice}:${Number($("ttsSpeed").value)}:${Number($("ttsPitch").value)}`;
  }

  function handlePreviewSettingsChange(affectedMode) {
    if (previewLoadingMode === affectedMode || affectedMode === "all") {
      cancelAndClearPreview({ clearStatus: true });
      return;
    }
    if (previewLoadedMode === affectedMode) {
      clearPreviewAudio();
      setPreviewStatus(affectedMode, "");
    }
  }

  async function playPreview(mode) {
    if (generating || previewLoadingMode === mode) return;
    const key = previewKey(mode);
    const voice = $("ttsVoice").value;
    const speed = mode === "default" ? 0 : Number($("ttsSpeed").value);
    const pitch = mode === "default" ? 0 : Number($("ttsPitch").value);

    if (previewLoadedMode === mode && previewLoadedKey === key && previewAudioUrl) {
      if (!previewAudio.paused && !previewAudio.ended) {
        previewAudio.pause();
        setPreviewStatus(mode, "");
      } else {
        audio.pause();
        try {
          await previewAudio.play();
          setPreviewStatus(mode, "အသံနမူနာ ဖွင့်နေပါတယ်။");
        } catch {
          setPreviewStatus(mode, "အသံဖွင့်ရန် ခလုတ်ကို ထပ်နှိပ်ပါ။");
        }
      }
      updatePreviewButtons();
      return;
    }

    cancelAndClearPreview({ clearStatus: true });
    audio.pause();

    const seq = ++previewSeq;
    const controller = new AbortController();
    previewController = controller;
    previewLoadingMode = mode;
    updatePreviewButtons();
    setPreviewStatus(mode, "အသံနမူနာ ဖန်တီးနေပါတယ်။ ခဏစောင့်ပေးပါ။");

    try {
      const response = await fetch("/api/tts/preview", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        signal: controller.signal,
        body: JSON.stringify({ mode, voice, speed, pitch }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "အသံနမူနာ ဖန်တီး၍မရပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
      }
      if (!response.headers.get("content-type")?.toLowerCase().startsWith("audio/mpeg")) {
        throw new Error("Server မှ MP3 အသံနမူနာ မရရှိပါ။");
      }
      const blob = await response.blob();
      if (!(await isValidMp3Blob(blob))) {
        throw new Error("ရရှိလာသော အသံနမူနာ MP3 ဖိုင်သည် ဖွင့်၍မရပါ။");
      }
      if (disposed || seq !== previewSeq) return;

      previewAudioUrl = URL.createObjectURL(blob);
      previewLoadedMode = mode;
      previewLoadedKey = key;
      previewAudio.src = previewAudioUrl;
      previewAudio.load();
      previewLoadingMode = null;
      previewController = null;
      updatePreviewButtons();

      try {
        await previewAudio.play();
        if (!disposed && seq === previewSeq) setPreviewStatus(mode, "အသံနမူနာ ဖွင့်နေပါတယ်။");
      } catch {
        if (!disposed && seq === previewSeq) setPreviewStatus(mode, "အသံနမူနာ အဆင်သင့်ဖြစ်ပါပြီ။ နားထောင်ရန် ထပ်နှိပ်ပါ။");
      }
    } catch (error) {
      if (disposed || seq !== previewSeq) return;
      if (error?.name === "AbortError") return;
      clearPreviewAudio();
      setPreviewStatus(mode, error instanceof TypeError
        ? "ဆာဗာနှင့် ချိတ်ဆက်၍မရပါ။ အင်တာနက်ကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။"
        : error.message || "အသံနမူနာ ဖန်တီး၍မရပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
    } finally {
      if (seq === previewSeq) {
        previewLoadingMode = null;
        previewController = null;
        if (!disposed) updatePreviewButtons();
      }
    }
  }

  text.addEventListener("input", () => {
    updateCount();
    clearPreviousGeneration();
  });

  $("ttsSample").onclick = () => {
    text.value =
      "မင်္ဂလာပါ။ VoiceX AI မှ ကြိုဆိုပါတယ်။\n" +
      "မြန်မာဘာသာဖြင့် အသံထုတ်လုပ်မှုကို\n" +
      "စမ်းသပ်နေပါတယ်။";
    updateCount();
    clearPreviousGeneration();
  };

  $("ttsClear").onclick = () => {
    text.value = "";
    updateCount();
    clearPreviousGeneration();
  };

  const GEMINI_VOICES = new Set(["Charon", "Fenrir", "Algenib", "Zephyr", "Aoede", "Sulafat"]);

  function syncEngineUi(voice) {
    const isGemini = GEMINI_VOICES.has(voice);
    $("ttsGemini").classList.toggle("tts-engine-active", isGemini);
    $("ttsGemini").setAttribute("aria-pressed", String(isGemini));
    $("ttsEdge").classList.toggle("tts-engine-active", !isGemini);
    $("ttsEdge").setAttribute("aria-pressed", String(!isGemini));
    $("ttsEngineStatus").textContent = isGemini
      ? "Gemini 3.8 Flash TTS ကို ရွေးထားပါတယ်။ (အမြန်နှုန်း/အသံမြင့်နှုန်းကို FFmpeg ဖြင့် ချိန်ညှိပေးပါမည်)"
      : "Edge ကို ရွေးထားပါတယ်။";
  }

  $("ttsEdge").onclick = () => {
    if (GEMINI_VOICES.has($("ttsVoice").value)) {
      $("ttsVoice").value = "my-MM-ThihaNeural";
      clearPreviousGeneration();
      handlePreviewSettingsChange("all");
    }
    syncEngineUi($("ttsVoice").value);
    status.textContent = "";
  };

  $("ttsGemini").onclick = () => {
    if (!GEMINI_VOICES.has($("ttsVoice").value)) {
      $("ttsVoice").value = "Charon";
      clearPreviousGeneration();
      handlePreviewSettingsChange("all");
    }
    syncEngineUi($("ttsVoice").value);
    status.textContent = "";
  };

  defaultPreviewButton.onclick = () => { void playPreview("default"); };
  adjustedPreviewButton.onclick = () => { void playPreview("adjusted"); };
  $("ttsVoice").addEventListener("change", () => {
    syncEngineUi($("ttsVoice").value);
    clearPreviousGeneration();
    handlePreviewSettingsChange("all");
  });
  syncEngineUi($("ttsVoice").value);

  function setupSlider(name, unit) {
    const input = $("tts" + name);
    const output = $("tts" + name + "Value");

    function update() {
      const value = Number(input.value);
      output.textContent =
        (value >= 0 ? "+" : "") + value + unit;
    }

    $("tts" + name + "Minus").onclick = () => {
      input.stepDown();
      update();
      clearPreviousGeneration();
      handlePreviewSettingsChange("adjusted");
    };

    $("tts" + name + "Plus").onclick = () => {
      input.stepUp();
      update();
      clearPreviousGeneration();
      handlePreviewSettingsChange("adjusted");
    };

    input.addEventListener("input", update);
    input.addEventListener("input", clearPreviousGeneration);
    input.addEventListener("input", () => handlePreviewSettingsChange("adjusted"));
    update();
  }

  setupSlider("Speed", "%");
  setupSlider("Pitch", " Hz");

  generateButton.onclick = async () => {
    if (generating) return;
    cancelAndClearPreview({ clearStatus: true });
    clearAudio();
    if (!text.value.trim()) {
      setStatus("အရင်ဆုံး စာသားထည့်ပါ။");
      return;
    }

    setGenerating(true);
    generationController = new AbortController();
    setStatus("အသံဖိုင် ဖန်တီးနေပါတယ်။ ခဏစောင့်ပေးပါ။");
    try {
      const response = await fetch("/api/tts/generate", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        signal: generationController.signal,
        body: JSON.stringify({
          text: text.value,
          voice: $("ttsVoice").value,
          speed: Number($("ttsSpeed").value),
          pitch: Number($("ttsPitch").value),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "အသံဖိုင် ဖန်တီး၍မရပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
      }
      if (!response.headers.get("content-type")?.toLowerCase().startsWith("audio/mpeg")) {
        throw new Error("Server မှ MP3 အသံဖိုင် မရရှိပါ။");
      }
      const blob = await response.blob();
      if (!(await isValidMp3Blob(blob))) throw new Error("ရရှိလာသော MP3 ဖိုင်သည် ဖွင့်၍မရပါ။");
      if (disposed) return;

      const resultId = response.headers.get("X-TTS-Result-Id") || "";
      currentResultId = /^[0-9a-f-]{36}$/i.test(resultId) ? resultId : null;
      audioUrl = URL.createObjectURL(blob);
      audio.src = audioUrl;
      audio.load();
      result.hidden = false;
      updateWavButton();
      updateTelegramButton();
      setStatus("အသံဖိုင် အောင်မြင်စွာ ဖန်တီးပြီးပါပြီ။");
    } catch (error) {
      if (disposed) return;
      console.error("TTS generation failed.", error?.name || "Error");
      clearAudio();
      setStatus(error instanceof TypeError
        ? "ဆာဗာနှင့် ချိတ်ဆက်၍မရပါ။ အင်တာနက်ကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။"
        : error.message || "အသံဖိုင် ဖန်တီး၍မရပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
    } finally {
      generationController = null;
      if (!disposed) setGenerating(false);
    }
  };

  wavButton.onclick = async () => {
    if (generating || wavDownloading || !currentResultId) return;
    const resultId = currentResultId;
    wavDownloading = true;
    updateWavButton();
    setActionStatus("WAV ဖိုင် ပြင်ဆင်နေပါတယ်။ ခဏစောင့်ပေးပါ။");

    try {
      const tg = window.Telegram?.WebApp;
      const canDownloadFile = tg?.isVersionAtLeast?.("8.0") && typeof tg.downloadFile === "function";
      const canOpenLink = typeof tg?.openLink === "function";

      if (canDownloadFile || canOpenLink) {
        const linkRes = await fetch(`/api/tts/results/${resultId}/wav-link`, {
          method: "POST",
          headers: authHeaders(),
        });
        if (!linkRes.ok) {
          const body = await linkRes.json().catch(() => ({}));
          throw new Error(body.error || "WAV ဒေါင်းလုဒ်လင့်ခ် ဖန်တီး၍မရပါ။");
        }
        const data = await linkRes.json();
        const downloadUrl = new URL(data.url, location.href).href;
        const filename = typeof data.filename === "string" && data.filename.endsWith(".wav")
          ? data.filename
          : `voicex-tts-${resultId.slice(0, 8)}.wav`;

        if (canDownloadFile) {
          tg.downloadFile({ url: downloadUrl, file_name: filename }, (accepted) => {
            if (disposed || currentResultId !== resultId) return;
            setActionStatus(accepted === false
              ? "WAV ဒေါင်းလုဒ်ကို ပယ်ဖျက်လိုက်ပါတယ်။"
              : "WAV ဖိုင် ဒေါင်းလုဒ် စတင်ပြီးပါပြီ။");
          });
        } else {
          tg.openLink(downloadUrl);
          if (!disposed && currentResultId === resultId) {
            setActionStatus("WAV ဖိုင်ကို Browser တွင် ဖွင့်ပြီး ဒေါင်းလုဒ်လုပ်နေပါတယ်။");
          }
        }
        return;
      }

      const wavRes = await fetch(`/api/tts/results/${resultId}/wav`, {
        method: "GET",
        headers: authHeaders(),
      });
      if (!wavRes.ok) {
        const body = await wavRes.json().catch(() => ({}));
        throw new Error(body.error || "WAV ဖိုင် ဒေါင်းလုဒ်လုပ်၍မရပါ။");
      }
      if (!wavRes.headers.get("content-type")?.toLowerCase().startsWith("audio/wav")) {
        throw new Error("Server မှ WAV အသံဖိုင် မရရှိပါ။");
      }
      const wavBlob = await wavRes.blob();
      if (!(await isValidWavBlob(wavBlob))) {
        throw new Error("ရရှိလာသော WAV ဖိုင်သည် မမှန်ပါ။");
      }
      if (disposed || currentResultId !== resultId) return;

      const disposition = wavRes.headers.get("content-disposition") || "";
      const nameMatch = disposition.match(/filename="([^"]+\.wav)"/i);
      const filename = nameMatch ? nameMatch[1] : `voicex-tts-${resultId.slice(0, 8)}.wav`;
      const wavUrl = URL.createObjectURL(wavBlob);
      const link = document.createElement("a");
      link.href = wavUrl;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(wavUrl), 10_000);
      setActionStatus("WAV ဖိုင် ဒေါင်းလုဒ် စတင်ပြီးပါပြီ။");
    } catch (error) {
      if (disposed || currentResultId !== resultId) return;
      setActionStatus(error instanceof TypeError
        ? "ဆာဗာနှင့် ချိတ်ဆက်၍မရပါ။ အင်တာနက်ကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။"
        : error.message || "WAV ဖိုင် ဒေါင်းလုဒ်လုပ်၍မရပါ။");
    } finally {
      wavDownloading = false;
      if (!disposed) updateWavButton();
    }
  };

  telegramButton.onclick = () => {
    if (generating || telegramSending || telegramSent || !currentResultId) return;
    const resultId = currentResultId;
    telegramSending = true;
    updateTelegramButton();
    setActionStatus("Telegram chat သို့ ပို့နေပါတယ်။ ခဏစောင့်ပေးပါ။");

    const doSend = async () => {
      try {
        if (disposed || currentResultId !== resultId) return;
        const response = await fetch(`/api/tts/results/${resultId}/send`, {
          method: "POST",
          headers: authHeaders(),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (response.status === 409 && /already been sent/i.test(body.error || "")) {
            telegramSent = true;
            setActionStatus("ဒီအသံဖိုင်ကို Telegram သို့ ပို့ပြီးသားဖြစ်ပါတယ်။");
            return;
          }
          throw new Error(body.error || "Telegram သို့ ပို့၍မရပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
        }
        if (!body.ok) {
          throw new Error("Telegram မှ အတည်ပြုချက် မရရှိပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
        }
        if (disposed || currentResultId !== resultId) return;
        telegramSent = true;
        setActionStatus("Telegram သို့ ပို့ပြီးပါပြီ။ Bot chat တွင် စစ်ဆေးပါ။");
      } catch (error) {
        if (disposed || currentResultId !== resultId) return;
        setActionStatus(error instanceof TypeError
          ? "ဆာဗာနှင့် ချိတ်ဆက်၍မရပါ။ အင်တာနက်ကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။"
          : error.message || "Telegram သို့ ပို့၍မရပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
      } finally {
        telegramSending = false;
        if (!disposed) updateTelegramButton();
      }
    };

    const tg = window.Telegram?.WebApp;
    if (tg?.isVersionAtLeast?.("6.9") && typeof tg.requestWriteAccess === "function") {
      tg.requestWriteAccess((allowed) => {
        if (disposed || currentResultId !== resultId) return;
        if (allowed === false) {
          telegramSending = false;
          updateTelegramButton();
          setActionStatus("Telegram chat သို့ ပို့ခွင့်ပြုရန် Bot chat တွင် Start နှိပ်ပြီး ထပ်ကြိုးစားပါ။");
          return;
        }
        void doSend();
      });
    } else {
      void doSend();
    }
  };

  return () => {
    disposed = true;
    generationController?.abort();
    cancelAndClearPreview();
    clearAudio();
  };
}
