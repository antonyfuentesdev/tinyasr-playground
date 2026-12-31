# TinyASR Playground

A private browser playground for [TinyASR](https://github.com/dkaraush/tinyasr). Speech recognition runs on the device with the official WebAssembly build. No audio is sent to a speech API.

## What it does

- Live microphone dictation with streaming partial results
- File upload for wav, mp3, m4a, and ogg, decoded in the browser
- Language picker, including English, Spanish, and tinylid auto-detect
- Model download size, load time, real-time factor, and delay to first text
- Word timestamps, with highlighting during playback
- Word error rate against a pasted reference, with a word-by-word diff
- Run history in `localStorage`

## Run locally

```bash
npm install
npm run dev
```

The dev server listens on `http://127.0.0.1:4173` and sends the cross-origin isolation headers that threaded WebAssembly needs. `npm run dev` downloads the Silero VAD, tinylid, and English/Spanish packs into `public/models/` if they are missing. Those files are gitignored. If a pack is not on this server, the page downloads it from Hugging Face and caches it in IndexedDB.

```bash
npm test
npm run build
npm run preview
```

## License

The playground code in this repository is for Antony’s own use. TinyASR, including the WASM binaries in `public/wasm/` and the model weights, is Apache-2.0 as of 29 December 2026. Earlier copies were GPL-3.0. Silero VAD is MIT. See `third_party/tinyasr/LICENSE`.

## Limits

- iPhone Safari can run the single-thread WASM build. Threaded WASM needs cross-origin isolation and `SharedArrayBuffer`, which this app requests with headers and a service-worker fallback.
- The microphone path opens the device at its native sample rate and resamples to 16 kHz. iOS requires a tap before audio starts, and the user must allow the microphone.
- The English sample is generated with Flite. The Spanish sample is a short Lingua Libre recording (“A buen entendedor, pocas palabras bastan”, CC BY-SA). Synthetic Spanish voices are a poor match for tinylid.
- Auto-detect uses tinylid. It switches only when it is at least 45% sure and a downloaded pack can recognize that language.
