# VoiceX AI

A Telegram Mini App: upload a video, get it back dubbed in Myanmar with Myanmar subtitles.

1. AssemblyAI transcribes the speech with word timings.
2. Gemini translates the lines to Burmese.
3. CAMB.AI speaks them in Burmese (`my-mm`, model `mars-8.1-pro`). Neighbouring lines share one request.
4. FFmpeg fits the voice to the video and writes an MP4 and SRT.

Users sign in with Telegram only: every API call carries Mini App `initData`, verified against the bot token. Each user sees only their own videos.

## API keys

| Key | Used for | Where to get it |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | sign-in and the bot | [@BotFather](https://t.me/BotFather) |
| `ASSEMBLYAI_API_KEY` | transcription | [assemblyai.com](https://www.assemblyai.com) |
| `GEMINI_API_KEY` | Burmese translation | [Google AI Studio](https://aistudio.google.com/apikey) |
| `CAMB_API_KEY` | Myanmar voice | [CAMB.AI Studio](https://studio.camb.ai), account settings |

### CAMB.AI setup

1. Sign in to CAMB.AI Studio and create an API key in your account settings.
2. Set it as `CAMB_API_KEY` in your host's environment variables (on Railway, the service's Variables tab). Never commit it.
3. Redeploy. Uploads are refused while the key is missing.

The default voices are public CAMB.AI voices; none is a native Burmese recording. To use others, take IDs from [`GET /list-voices`](https://docs.camb.ai/api-reference/endpoint/list-voices) and set `CAMB_VOICE_FEMALE_ID` or `CAMB_VOICE_MALE_ID`.

If a video fails at the voice step, the message says why:

| Message | Fix |
| --- | --- |
| rejected the server's API key | The key is wrong, revoked or expired: create a new one and update `CAMB_API_KEY`. |
| denied access | Check the key and what your plan allows. |
| no credits left | Add credits or upgrade the CAMB.AI plan. |
| usage limit is reached | Wait and try again. Short rate limits are retried automatically. |

## Deploy on Railway

1. Create a service from this repository (the Dockerfile is picked up automatically) and generate a public domain.
2. Set the variables below, with `APP_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}`. The app then sets the bot's menu button itself.
3. Open the bot in Telegram, press Start, then the menu button.

Files and history live on the container disk and are cleared on redeploy. To keep them for their full 24 hours, mount a volume at `/app/data`. Run one replica.

| Variable | Default |
| --- | --- |
| `TELEGRAM_BOT_TOKEN`, `ASSEMBLYAI_API_KEY`, `GEMINI_API_KEY`, `CAMB_API_KEY` | required |
| `APP_URL` | unset |
| `CAMB_VOICE_FEMALE_ID` | `147339` |
| `CAMB_VOICE_MALE_ID` | `170626` |
| `CAMB_SPEECH_MODEL` | `mars-8.1-pro` |
| `ALLOWED_TELEGRAM_IDS` | everyone (comma-separated user IDs to restrict) |
| `MAX_JOBS_PER_DAY` | 10 per user |
| `MAX_UPLOAD_MB` | 100 |
| `MAX_MINUTES` | 10 |

### Cost

Translation (`gemini-3.5-flash-lite`, then `gemini-3.1-flash-lite`) has a Gemini free tier. A key from a Google project with billing enabled is charged. Google may use free-tier content to improve its products.

CAMB.AI charges credits per character. Its [free plan](https://www.camb.ai/pricing) has 20,000 credits once, not monthly (roughly 100,000 characters of speech), and allows 500 characters per request, which the app stays within. After that you need a paid plan.

AssemblyAI is billed per hour of audio; new accounts start with free credit.

## Run locally

    npm start

Needs Node 22+, FFmpeg with libass and Noto Sans Myanmar.
