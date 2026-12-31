# TinyASR Playground

A small web app for trying [TinyASR](https://github.com/dkaraush/tinyasr), Telegram's open-source on-device speech-to-text model, in the browser.

Live demo: https://tinyasr-playground.apps.grok.bot

## Build your own with Grok Bot

If you'd rather build it from scratch, send this repo (or the X post) to your Grok Bot and ask it to build and publish a TinyASR playground for you.

## What TinyASR is

TinyASR is Telegram's open-source speech-to-text model. It is released under the Apache-2.0 license. Each language pack is about 30–38 MB, and the model covers 75 languages. This app runs the official WebAssembly build in the browser, so recognition happens on the device.

## What this app does

- Live microphone dictation, with partial text as you speak and a more accurate pass when you stop.
- Upload of WAV, MP3, M4A, and OGG files. The browser decodes the file locally.
- A language picker that downloads a pack the first time you use it and caches it in the browser. English and Spanish are included in the local setup. Auto-detect uses TinyASR's language identifier when that model is available.
- Stats for download size, load time, real-time factor, and delay to the first text.
- Word timestamps, with the current word highlighted during playback.
- Word error rate against a reference transcript you paste, with a word-by-word diff.
- A short history of recent transcripts, stored in the browser's local storage.

Audio never leaves the device. The microphone and uploaded files are decoded and recognized in the browser. The app does not send audio to a speech API.

## Run it locally

You need Node.js 20 or newer.

```bash
git clone https://github.com/antonyfuentesdev/tinyasr-playground.git
cd tinyasr-playground
npm install
npm run dev
```

`npm run dev` downloads the English and Spanish packs, plus the voice-activity and language-id models, into `public/models/`. Then open http://127.0.0.1:4173.

To download the models without starting the server:

```bash
npm run fetch-models
```

Other commands:

```bash
npm test
npm run build
npm run preview
```

The threaded WebAssembly build needs a secure context and cross-origin isolation (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`). The Vite dev server and preview server send those headers. If the page is not isolated, the app falls back to the single-thread build.

On iPhone, allow the microphone when Safari asks. The first model download is about 33 MB and is cached after that.

## Credits and licenses

This app's own code is licensed under Apache-2.0. See [LICENSE](LICENSE).

- [TinyASR](https://github.com/dkaraush/tinyasr) library, WebAssembly build, and model weights: Apache-2.0. Weights: [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR). The vendored license text is in [third_party/tinyasr/LICENSE](third_party/tinyasr/LICENSE).
- [Silero VAD](https://github.com/snakers4/silero-vad): MIT. TinyASR uses it for voice activity detection.
- English sample: synthesized with the Flite `cmu_us_slt` voice from the test sentence in the TinyASR repository.
- Spanish sample: [Lingua Libre recording](https://commons.wikimedia.org/wiki/File:LL-Q1321_(spa)-Rodrigo5260-a_buen_entendedor,_pocas_palabras_bastan.wav) by Rodrigo5260, CC BY-SA 4.0.

TinyASR's training data includes YODAS v3 (CC BY 3.0). That attribution belongs to the model weights, which this repository does not redistribute.
