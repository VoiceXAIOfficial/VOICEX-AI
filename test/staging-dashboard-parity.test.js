import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
const appJs = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const serverJs = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");

test("staging/dashboard-ui matches approved AI Studio Preview SVGs, tokens, glass buttons, and Myanmar text", () => {
  assert.match(html, /viewBox="0 0 48 48"/);
  assert.match(html, /fill="#0b1530"/);
  assert.match(html, /stop-color="#34d399"/);
  assert.match(html, /viewBox="0 0 30 20"/);
  assert.match(html, /height:22px;background:#2563eb/);
  assert.match(html, /height:18px;background:#111827/);
  assert.match(html, /Noto\+Sans\+Myanmar/);
  assert.match(html, /Plus\+Jakarta\+Sans/);
  assert.match(html, /Owner/);
  assert.match(html, /စတင် ဖန်တီးရန်/);
  assert.match(html, /ကိရိယာ နှင့် မှတ်တမ်း/);
  assert.match(html, /@VoiceXAIAdmin/);
  assert.match(html, /data-vx-tab="home"[\s\S]*ပင်မ/);
  assert.match(html, /data-vx-tab="voice"[\s\S]*အသံတူ/);
  assert.match(html, /data-vx-tab="tts"[\s\S]*စာဖတ်/);
  assert.match(html, /data-vx-tab="recap"[\s\S]*ဗီဒီယို/);
  assert.match(html, /data-vx-tab="settings"[\s\S]*ဆက်တင်/);
  assert.doesNotMatch(html, /ASSEMBLYAI_API_KEY|GEMINI_API_KEY|CAMB_API_KEY|TELEGRAM_BOT_TOKEN/);
  assert.match(css, /--vx-bg:\s*#f6f7fa/);
  assert.match(css, /linear-gradient\(135deg, rgba\(255, 224, 220, 0\.88\)/);
  assert.match(css, /linear-gradient\(135deg, rgba\(226, 218, 255, 0\.9\)/);
  assert.match(css, /linear-gradient\(135deg, rgba\(206, 240, 255, 0\.9\)/);
  assert.match(css, /backdrop-filter:\s*blur\(18px\) saturate\(150%\)/);
  assert.match(css, /@media \(min-width: 640px\)/);
  assert.match(css, /@media \(min-width: 1024px\)/);
});

test("staging/dashboard-ui keeps Recap Maker dubbing flow, Back nav, and backend untouched", () => {
  assert.match(appJs, /function openRecap\(\)[\s\S]*?show\("form"\)/);
  assert.match(appJs, /function openPlaceholder\(/);
  assert.match(appJs, /tg\.BackButton\.onClick\(home\)/);
  assert.match(appJs, /show\("vxHome"\)/);
  assert.match(serverJs, /authenticate\(req\)/);
  assert.match(serverJs, /dub\.wav/);
  assert.doesNotMatch(serverJs, /OWNER_TELEGRAM_ID/);
});

test("TTS loads only on its route and cannot block dashboard startup", () => {
  const ttsJs = fs.readFileSync(new URL("../public/tts-studio.js", import.meta.url), "utf8");

  assert.doesNotMatch(appJs, /import\s*\{\s*mountTtsStudio\s*\}\s*from/);
  assert.match(appJs, /void import\("\.\/tts-studio\.js"\)[\s\S]*?\.catch\(\(error\) => \{[\s\S]*?TTS Studio initialization failed/);
  assert.match(serverJs, /"\/tts-studio\.js":\s*\["tts-studio\.js",\s*"text\/javascript; charset=utf-8"\]/);
  assert.match(ttsJs, /my-MM-ThihaNeural/);
  assert.match(ttsJs, /my-MM-NilarNeural/);
  assert.match(ttsJs, /maxlength="5000"/);
  assert.match(ttsJs, /fetch\("\/api\/tts\/generate"/);
  assert.match(ttsJs, /fetch\("\/api\/tts\/preview"/);
  assert.match(ttsJs, /\/api\/tts\/results\/\$\{resultId\}\/wav/);
  assert.match(ttsJs, /\/api\/tts\/results\/\$\{resultId\}\/send/);
  assert.match(ttsJs, /X-TTS-Result-Id/);
  assert.match(ttsJs, /Authorization:\s*`tma \$\{window\.Telegram\?\.WebApp\?\.initData/);
  assert.match(ttsJs, /startsWith\("audio\/mpeg"\)/);
  assert.match(ttsJs, /audio\.src = audioUrl/);
  assert.match(ttsJs, /audio\.load\(\);\s*result\.hidden = false/);
  assert.match(ttsJs, /generateButton\.disabled = value/);
  assert.match(ttsJs, /id="ttsVoicePreview"[\s\S]*?နမူနာ နားထောင်မည်/);
  assert.match(ttsJs, /id="ttsAdjustedPreview"[\s\S]*?ချိန်ညှိထားသော အသံနမူနာ နားထောင်မည်/);
  assert.match(ttsJs, /id="ttsGemini" aria-pressed="false"/);
  assert.match(ttsJs, /id="ttsEdge" class="tts-engine-active" aria-pressed="true"/);
  for (const voice of ["Charon", "Fenrir", "Algenib", "Zephyr", "Aoede", "Sulafat"]) {
    assert.match(ttsJs, new RegExp(`value="${voice}"`));
  }
  for (const unapproved of ["Kore", "Puck", "Achernar", "Algieba"]) {
    assert.doesNotMatch(ttsJs, new RegExp(`value="${unapproved}"`));
  }
  assert.match(ttsJs, /\$\("ttsWav"\)\.disabled = true/);
  assert.match(ttsJs, /\$\("ttsTelegram"\)\.disabled = true/);
  assert.match(serverJs, /edgeTts\.handleFileRoute/);
  assert.match(css, /body\.vx-tts\s*\{[\s\S]*?--vx-bg:\s*#0B1020;[\s\S]*?--vx-surface:\s*#151A2E;[\s\S]*?--vx-ink:\s*#F9FAFB/);
  assert.match(css, /body\.vx-tts \.vx-ph-card\s*\{[\s\S]*?background:\s*transparent/);
  assert.match(css, /body\.vx-tts #vxPlaceholder\s*\{[\s\S]*?padding-bottom:\s*12px;[\s\S]*?overflow-y:\s*auto/);
  assert.match(css, /height:\s*calc\(100% - 68px - max\(12px, env\(safe-area-inset-bottom\)\)\)/);
  assert.match(css, /@media \(max-width: 359px\)\s*\{[\s\S]*?body\.vx-tts \.vx-topbar-actions > button:first-child \{ display: none; \}/);
  assert.match(ttsJs, /width:\s*100%/);
  assert.match(ttsJs, /@media \(max-width: 359px\)/);
  assert.doesNotMatch(ttsJs, /ttsAudio[^;]*\.src\s*=/);
});
