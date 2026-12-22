# A Really Smart Phone

Your own Android phone in the cloud, and an AI built on Meta's models that uses it for you. It sees the screen, taps and types like a person, hands control back when it needs you, and keeps working on a schedule.

[![Demo video: A Really Smart Phone (1:27)](docs/demo-poster.jpg)](docs/demo.mp4)

Demo video (1:27): [docs/demo.mp4](docs/demo.mp4). Every scene is a real run on the beta at mobile.ai-ing.org; narration is TTS and the music was synthesized for the video. It was recorded under the earlier name, Real Smart Phone; the server paths and service name still use it.
For reference: [demo script](docs/demo-script.md) · [hackathon submission draft](docs/submission-draft.md)

- **Closed beta.** An invite link opens your phone directly. Each invite names a separate Android 12 phone (redroid) with its own storage; apps and photos stay while it sleeps. Accounts come later.
- **Live control.** H.264 from the phone (scrcpy), JPEG frames to the browser with frame acknowledgements, touches streamed as they happen. Type on a computer keyboard straight into the phone (Korean included), or use the phone's own keyboard.
- **AI.** Muse Spark looks at the screen and taps, swipes, types (Korean included) and opens apps until the task is done. When an element has no accessibility label (web views, images, games), SAM 3.1 finds it from a short description and the box is shown before the tap. A blue frame shows while the AI is in control; stop it at any time.
- **Hand-over.** For sign-ins, codes, CAPTCHAs, or confirming a send, post or payment, the AI stops and asks you to take over, then continues when you tap Continue. Scheduled runs ask through a push notification.
- **Schedules from chat.** "Every morning at 9…" or "every 10 minutes…" in the AI chat becomes a schedule.
- **Notifications.** Turn on the bell in the AI sheet and the phone's Android notifications (KakaoTalk, WhatsApp, Instagram…) arrive as push notifications, also on iPhone when added to the home screen.
- **Schedules.** Run a saved request every weekday at 09:00, every 30 minutes, or any cron time. Runs on the server with the browser closed.

## Run

Requirements: Linux host with binder support, Docker, `adb`, `ffmpeg`, Node 18+, `/usr/share/scrcpy/scrcpy-server` (v1.25).

```sh
npm install
cp deploy/real-smart-phone.env.example /etc/real-smart-phone.env   # fill in the Meta Model API key
node server.js
```

Invite a tester to phone 3: `APP_DATA=/var/lib/real-smart-phone node invites.js 3 "Name"` prints the link.

Deployment files are in `deploy/` (systemd unit, nginx location, Android image, home screen layout).

## AI provider

Each phone's Model tab picks the provider, model and reasoning level. Meta's Muse Spark is included; testers can connect their own key for OpenAI, Anthropic, Google Gemini, OpenRouter, xAI, Fireworks, Together, Groq, Mistral, DeepInfra, Hugging Face, NVIDIA, Qwen or Kimi (checked by listing its models, stored on the server for that phone only). Provider logos: Lobe Icons (MIT), see public/icons/providers.

Server defaults:
Configuration only. `AI_PROVIDER=meta` (default) uses Muse Spark on the Meta Model API (`MODEL_API_KEY`, `AI_MODEL=muse-spark-1.3`). `AI_PROVIDER=gemini` with `GEMINI_API_KEY`, or `AI_PROVIDER=openai-compatible` with `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL`, also work.

## License

MIT, see [LICENSE](LICENSE).
