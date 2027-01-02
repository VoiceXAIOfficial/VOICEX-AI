# VoiceX AI

A Telegram Mini App: upload a video, get it back dubbed in Myanmar with Myanmar subtitles.

1. AssemblyAI transcribes the speech with word timings.
2. Gemini translates the lines to Burmese.
3. Gemini speaks them. Neighbouring lines share one request to save quota.
4. FFmpeg fits the voice to the video and writes an MP4 and SRT.

Before translating, choose **Edit Video** to move and resize the subtitle, set its width and alignment, or add multiple adjustable blur areas. Blur is limited to the selected rectangles; the rest of the original video is preserved. The exported MP4 uses the same blur regions and subtitle placement, size, width, and alignment as the editor preview. Existing subtitle timing is unchanged.

Run the automated checks with `node --test`.

Choose a Myanmar voice and the original video language before uploading. Language detection is selected by default; Chinese, Thai, English, Korean or Japanese can also be chosen for transcription.

Users sign in with Telegram only: every API call carries Mini App `initData`, verified against the bot token. Each user sees only their own videos.

## TTS Studio API

`POST /api/tts/generate` requires the same Telegram `Authorization: tma <initData>` header as the other APIs. Send JSON with `text` (1–5000 Unicode code points), `voice` (`my-MM-ThihaNeural` or `my-MM-NilarNeural`), `speed` (-50 to +50 in 5% increments), and `pitch` (-20 to +20 Hz). A successful request returns the generated MP3 bytes as `audio/mpeg`; errors return JSON. Audio is delivered only in the authenticated response and is not stored under a public URL.

Edge TTS generation runs the `edge-tts` executable installed by the Dockerfile, with FFmpeg decoding the result before it is returned. Each instance allows up to 10 generation requests per authenticated Telegram user per rolling 24 hours and at most 2 concurrent generations. These limits are in-memory and reset when an instance restarts; use the documented single Railway replica setting. The Phase 2 UI integrates generation only; voice previews, WAV conversion, and Telegram sending remain unavailable until their separate phases.

## Deploy on Railway

1. Create a service from this repository (the Dockerfile is picked up automatically) and generate a public domain.
2. Set the variables below, with `APP_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}`. The app then sets the bot's menu button itself.
3. Open the bot in Telegram, press Start, then the menu button.

Files and history live on the container disk and are cleared on redeploy. To keep them for their full 24 hours, mount a volume at `/app/data`. Run one replica.

| Variable | Default |
| --- | --- |
| `TELEGRAM_BOT_TOKEN`, `ASSEMBLYAI_API_KEY`, `GEMINI_API_KEY` | required |
| `APP_URL` | unset |
| `ALLOWED_TELEGRAM_IDS` | everyone (comma-separated user IDs to restrict) |
| `MAX_JOBS_PER_DAY` | 10 per user |
| `MAX_UPLOAD_MB` | 100 |
| `MAX_MINUTES` | 10 |

### Cost

Translation (`gemini-3.5-flash-lite`, then `gemini-3.1-flash-lite`) and speech (the four Gemini TTS models in `src/speak.js`) all have a Gemini free tier, so no billing is needed. Free limits are small: about 10 speech requests a day per TTS model, and each video uses at least one per 25 seconds of speech. Google may use free-tier content to improve its products. A key from a project with billing enabled is charged, so use one without it to stay free.

AssemblyAI is billed per hour of audio; new accounts start with free credit.

## Run locally

    npm start

Needs Node 22+, FFmpeg with libass and Noto Sans Myanmar.
