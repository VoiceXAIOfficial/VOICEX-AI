// VoiceX AI - TTS Studio UI
// Phase 1: UI only. Backend integration pending.

export function mountTtsStudio({ container }) {
  container.innerHTML = `
    <div class="tts-studio">
      <style>
        .tts-studio {
          color: #F9FAFB;
          font-family: "Noto Sans Myanmar", sans-serif;
        }
        .tts-card {
          background: #151A2E;
          border: 1px solid #353052;
          border-radius: 22px;
          padding: 18px;
          margin: 16px 0;
        }
        .tts-studio h3 {
          margin: 0 0 16px;
          font-size: 18px;
        }
        .tts-studio textarea,
        .tts-studio select {
          width: 100%;
          box-sizing: border-box;
          background: #0B1020;
          color: #F9FAFB;
          border: 1px solid #575071;
          border-radius: 15px;
          padding: 14px;
          font: inherit;
        }
        .tts-studio textarea {
          min-height: 180px;
          resize: vertical;
        }
        .tts-studio button {
          background: #29243F;
          color: #F9FAFB;
          border: 1px solid #51476C;
          border-radius: 14px;
          padding: 12px;
          font: inherit;
          cursor: pointer;
        }
        .tts-studio button:focus-visible,
        .tts-studio select:focus-visible,
        .tts-studio textarea:focus-visible {
          outline: 3px solid #C4B5FD;
        }
        .tts-row {
          display: flex;
          gap: 10px;
          align-items: center;
        }
        .tts-row button {
          flex: 1;
        }
        .tts-field {
          margin-top: 22px;
        }
        .tts-field label {
          display: block;
          margin-bottom: 10px;
        }
        .tts-slider {
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .tts-slider input {
          flex: 1;
          min-width: 0;
          accent-color: #8B5CF6;
        }
        .tts-slider button {
          flex: none;
          width: 44px;
        }
        .tts-primary {
          width: 100%;
          background: #8B5CF6 !important;
          font-weight: bold !important;
          padding: 17px !important;
        }
        .tts-result {
          border-color: #8B5CF6;
        }
        .tts-result audio {
          width: 100%;
          margin: 12px 0;
        }
        .tts-muted {
          color: #B8B5CA;
          font-size: 13px;
        }
        .tts-studio [hidden] {
          display: none !important;
        }
      </style>

      <section class="tts-card">
        <h3>① အသံထုတ်မည့် စာသား</h3>

        <p id="ttsCount" class="tts-muted">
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
          <button type="button" id="ttsGemini">
            Gemini
          </button>

          <button type="button" id="ttsEdge"
            style="background:#8B5CF6">
            Edge
          </button>
        </div>

        <div class="tts-field">
          <label for="ttsVoice">
            မြန်မာအသံ ရွေးချယ်ရန်
          </label>

          <select id="ttsVoice">
            <option value="my-MM-ThihaNeural">
              ကိုသီဟ (ကျား)
            </option>

            <option value="my-MM-NilarNeural">
              မနီလာ (မ)
            </option>
          </select>
        </div>

        <div class="tts-field">
          <label for="ttsSpeed">
            အမြန်နှုန်း:
            <output id="ttsSpeedValue">+10%</output>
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
          <label for="ttsPitch">
            အသံမြင့်နှုန်း:
            <output id="ttsPitchValue">+3 Hz</output>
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

        <div class="tts-row">
          <button type="button" id="ttsWav">
            📥 WAV ဒေါင်းလုဒ်
          </button>

          <button type="button" id="ttsTelegram">
            📱 Telegram သို့ ပို့မည်
          </button>
        </div>
      </section>
    </div>
  `;

  const $ = id => container.querySelector("#" + id);

  const text = $("ttsText");
  const result = $("ttsResult");
  const status = $("ttsStatus");

  function updateCount() {
    $("ttsCount").textContent =
      Array.from(text.value).length + " / 5000";
  }

  text.addEventListener("input", () => {
    updateCount();
    result.hidden = true;
  });

  $("ttsSample").onclick = () => {
    text.value =
      "မင်္ဂလာပါ။ VoiceX AI မှ ကြိုဆိုပါတယ်။ " +
      "မြန်မာဘာသာဖြင့် အသံထုတ်လုပ်မှုကို စမ်းသပ်နေပါတယ်။";
    updateCount();
    result.hidden = true;
  };

  $("ttsClear").onclick = () => {
    text.value = "";
    updateCount();
    result.hidden = true;
    status.textContent = "";
  };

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
    update();
  }

  setupSlider("Speed", "%");
  setupSlider("Pitch", " Hz");

  $("ttsGemini").onclick = () => {
    status.textContent =
      "Gemini Engine ကို မချိတ်ဆက်ရသေးပါ။";
  };

  $("ttsEdge").onclick = () => {
    status.textContent =
      "Edge TTS ကို ရွေးထားပါတယ်။";
  };

  $("ttsGenerate").onclick = () => {
    result.hidden = true;

    if (!text.value.trim()) {
      status.textContent =
        "အရင်ဆုံး စာသားထည့်ပါ။";
      return;
    }

    status.textContent =
      "UI ပြင်ဆင်ပြီးပါပြီ။ " +
      "Backend API ချိတ်ဆက်ပြီးမှ အသံထုတ်နိုင်ပါမယ်။";
  };

  $("ttsWav").onclick = () => {
    status.textContent =
      "WAV Download ကို မချိတ်ဆက်ရသေးပါ။";
  };

  $("ttsTelegram").onclick = () => {
    status.textContent =
      "Telegram ပို့ခြင်းကို မချိတ်ဆက်ရသေးပါ။";
  };
}
