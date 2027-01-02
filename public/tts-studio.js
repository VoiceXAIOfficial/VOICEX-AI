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
          <button type="button" id="ttsGemini" disabled aria-disabled="true" title="Backend integration is not available yet">
            Gemini · မရနိုင်သေး
          </button>

          <button type="button" id="ttsEdge" class="tts-engine-active" aria-pressed="true">
            Edge
          </button>
        </div>
        <p class="tts-muted" id="ttsEngineStatus" role="status" aria-live="polite">Edge ကို ရွေးထားပါတယ်။ Gemini မချိတ်ဆက်ရသေးပါ။</p>

        <div class="tts-field">
          <label for="ttsVoice">
            မြန်မာအသံ ရွေးချယ်ရန်
          </label>

          <div class="tts-select-wrap">
            <select id="ttsVoice">
            <option value="my-MM-ThihaNeural">
              ကိုသီဟ (ကျား)
            </option>

            <option value="my-MM-NilarNeural">
              မနီလာ (မ)
            </option>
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
        <p class="tts-muted">WAV download နှင့် Telegram ပို့ခြင်းကို backend မချိတ်ဆက်ရသေးပါ။</p>
      </section>
    </div>
  `;

  const $ = id => container.querySelector("#" + id);

  const text = $("ttsText");
  const result = $("ttsResult");
  const status = $("ttsStatus");
  const generateButton = $("ttsGenerate");
  const audio = $("ttsAudio");
  let audioUrl = null;
  let generating = false;
  let disposed = false;
  let generationController = null;

  function clearAudio() {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    result.hidden = true;
  }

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
    text, $("ttsSample"), $("ttsClear"), $("ttsVoice"),
    $("ttsSpeedMinus"), $("ttsSpeed"), $("ttsSpeedPlus"),
    $("ttsPitchMinus"), $("ttsPitch"), $("ttsPitchPlus"),
    $("ttsVoicePreview"), $("ttsAdjustedPreview"),
  ];

  function setGenerating(value) {
    generating = value;
    generateButton.disabled = value;
    generateButton.setAttribute("aria-busy", String(value));
    generateButton.textContent = value ? "⏳ အသံဖန်တီးနေသည်..." : "🎙️ အသံ ထုတ်မည်";
    generationControls.forEach((control) => { control.disabled = value; });
  }

  function clearPreviousGeneration() {
    if (!generating) {
      clearAudio();
      setStatus("");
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

  $("ttsEdge").onclick = () => {
    $("ttsEdge").classList.add("tts-engine-active");
    $("ttsEdge").setAttribute("aria-pressed", "true");
    $("ttsGemini").setAttribute("aria-pressed", "false");
    $("ttsEngineStatus").textContent = "Edge ကို ရွေးထားပါတယ်။ Gemini မချိတ်ဆက်ရသေးပါ။";
    status.textContent = "";
  };

  function unavailablePreview(id) {
    const message = "အသံနမူနာ backend မချိတ်ဆက်ရသေးသောကြောင့် ဖွင့်၍မရနိုင်သေးပါ။";
    const previewStatus = $(id);
    previewStatus.textContent = message;
    previewStatus.hidden = false;
    previewStatus.scrollIntoView({ block: "nearest" });
  }

  $("ttsVoicePreview").onclick = () => unavailablePreview("ttsVoicePreviewStatus");
  $("ttsAdjustedPreview").onclick = () => unavailablePreview("ttsAdjustedPreviewStatus");
  $("ttsVoice").addEventListener("change", clearPreviousGeneration);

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
    };

    $("tts" + name + "Plus").onclick = () => {
      input.stepUp();
      update();
    };

    input.addEventListener("input", update);
    input.addEventListener("input", clearPreviousGeneration);
    update();
  }

  setupSlider("Speed", "%");
  setupSlider("Pitch", " Hz");

  generateButton.onclick = async () => {
    if (generating) return;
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
        headers: {
          Authorization: `tma ${window.Telegram?.WebApp?.initData || ""}`,
          "Content-Type": "application/json",
        },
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
      const prefix = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
      const validHeader = prefix.length >= 3 && (
        String.fromCharCode(...prefix.subarray(0, 3)) === "ID3" ||
        prefix.some((byte, index) => byte === 0xff && (prefix[index + 1] & 0xe0) === 0xe0)
      );
      if (!blob.size || !validHeader) throw new Error("ရရှိလာသော MP3 ဖိုင်သည် ဖွင့်၍မရပါ။");

      audioUrl = URL.createObjectURL(blob);
      audio.src = audioUrl;
      audio.load();
      result.hidden = false;
      setStatus("အသံဖိုင် အောင်မြင်စွာ ဖန်တီးပြီးပါပြီ။");
    } catch (error) {
      if (disposed) return;
      console.error("TTS generation failed.", error);
      clearAudio();
      setStatus(error instanceof TypeError
        ? "ဆာဗာနှင့် ချိတ်ဆက်၍မရပါ။ အင်တာနက်ကို စစ်ဆေးပြီး ထပ်ကြိုးစားပါ။"
        : error.message || "အသံဖိုင် ဖန်တီး၍မရပါ။ နောက်တစ်ကြိမ် ကြိုးစားပါ။");
    } finally {
      generationController = null;
      if (!disposed) setGenerating(false);
    }
  };

  return () => {
    disposed = true;
    generationController?.abort();
    clearAudio();
  };
}
