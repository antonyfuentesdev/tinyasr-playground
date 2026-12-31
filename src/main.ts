import "./style.css";
import {
  DETECT_LANGS,
  HF_MODELS,
  PACKS,
  codeForPack,
  labelFor,
  packForLang,
  type ModelPack,
} from "./languages";
import { scoreTranscript, type WerResult } from "./wer";

interface Word {
  text: string;
  start: number;
  end: number;
  join?: boolean;
}

interface RunStats {
  downloadBytes: number;
  downloadMs: number;
  loadMs: number;
  cached: boolean;
  firstTextMs: number | null;
  rtf: number | null;
  audioSec: number;
  threads: number;
  source: string;
}

interface HistoryRun {
  id: string;
  at: string;
  mode: "mic" | "file" | "sample";
  lang: string;
  pack: string;
  transcript: string;
  reference: string;
  wer: number | null;
  stats: RunStats;
}

interface PlaygroundState {
  ready: boolean;
  busy: boolean;
  status: string;
  transcript: string;
  words: Word[];
  lang: string;
  stats: RunStats | null;
  wer: WerResult | null;
  error: string | null;
}

const HISTORY_KEY = "tinyasr-playground.history.v1";
const DB_NAME = "tinyasr-playground";
const STORE = "models";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("missing #app");

app.innerHTML = `
  <main class="shell">
    <header class="top">
      <div>
        <h1>TinyASR Playground</h1>
        <p class="lede">Try Telegram’s TinyASR in this browser. Audio stays on your device.</p>
      </div>
      <div class="pill" id="engine-pill">Starting…</div>
    </header>

    <section class="card">
      <div class="row">
        <label class="field grow">Language
          <select id="lang"></select>
        </label>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn primary" id="mic" disabled>Record</button>
        <label class="btn" id="file-label">Upload audio
          <input id="file" type="file" accept="audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/*,.wav,.mp3,.m4a,.ogg" hidden />
        </label>
        <button class="btn" id="sample-en" disabled>English sample</button>
        <button class="btn" id="sample-es" disabled>Spanish sample</button>
      </div>
      <div class="status" id="status">Loading the speech engine…</div>
      <div class="meter" id="meter" hidden><span id="meter-bar"></span></div>
      <p class="note" id="lid" hidden></p>
    </section>

    <section class="card">
      <div class="row" style="justify-content:space-between">
        <strong>Transcript</strong>
        <button class="btn ghost" id="clear">Clear</button>
      </div>
      <div class="transcript" id="transcript"><span class="empty">Record, upload a file, or play a sample.</span></div>
      <audio id="player" controls playsinline hidden></audio>
    </section>

    <section class="card">
      <strong>Speed and size</strong>
      <div class="stats" id="stats" style="margin-top:10px"></div>
    </section>

    <section class="card">
      <strong>Accuracy check</strong>
      <p class="note">Paste the words that were spoken. The score ignores case and punctuation.</p>
      <textarea id="reference" placeholder="Reference transcript"></textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn" id="score">Score this run</button>
        <span id="wer-label" class="note"></span>
      </div>
      <div class="diff" id="diff"></div>
    </section>

    <section class="card">
      <div class="row" style="justify-content:space-between">
        <strong>History</strong>
        <button class="btn ghost" id="clear-history">Clear history</button>
      </div>
      <p class="note">Saved in this browser only, so you can compare runs.</p>
      <div class="history" id="history"></div>
    </section>

    <p class="note">TinyASR library and weights are Apache-2.0. Silero VAD is MIT. Training audio is mostly YODAS v3 (CC BY 3.0). The Spanish sample is a Lingua Libre recording (CC BY-SA). <a href="https://github.com/dkaraush/tinyasr">tinyasr</a> · <a href="https://huggingface.co/TelegramMessenger/TinyASR">weights</a> · <a href="https://github.com/antonyfuentesdev/tinyasr-playground">GitHub</a></p>
  </main>
`;

const $ = <T extends HTMLElement>(id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error("missing #" + id);
  return el as T;
};

const langSelect = $("lang") as HTMLSelectElement;
const micBtn = $("mic") as HTMLButtonElement;
const fileInput = $("file") as HTMLInputElement;
const statusEl = $("status");
const transcriptEl = $("transcript");
const player = $("player") as HTMLAudioElement;
const statsEl = $("stats");
const referenceEl = $("reference") as HTMLTextAreaElement;
const historyEl = $("history");
const meter = $("meter");
const meterBar = $("meter-bar");
const lidEl = $("lid");

langSelect.innerHTML =
  `<option value="auto">Auto-detect</option>` +
  PACKS.flatMap((pack) =>
    pack.langs.map((lang) => `<option value="${lang}">${labelFor(lang)}</option>`),
  ).join("");
langSelect.value = "en";

let worker: Worker | null = null;
let lidWorker: Worker | null = null;
let helperSource = "";
let ready = false;
let busy = false;
let threads = 1;
let committed: Word[] = [];
let openWords: Word[] = [];
let tailWords: Word[] = [];
let currentLang = "en";
let currentPack = PACKS[0].file;
let mode: HistoryRun["mode"] = "file";
let audioUrl: string | null = null;
let pcmChunks: Float32Array[] = [];
let liveStarted = 0;
let firstTextMs: number | null = null;
let lastStats: RunStats | null = null;
let lastWer: WerResult | null = null;
let recording: { stream: MediaStream; ctx: AudioContext } | null = null;
let downloadBytes = 0;
let downloadMs = 0;
let loadMs = 0;
let cachedLoad = false;
let sourceLabel = "";
const loaded = new Set<string>();
const packLangs = new Map<string, string[]>();
const waiters = new Map<string, { resolve: () => void; reject: (err: Error) => void }>();
let lidReady = false;
let lidSeq = 0;
const lidWait = new Map<number, (value: { lang: string; p: number } | null) => void>();
let fileWait: ((stats: { rtf: number; firstMs: number | null; audioSec: number; lang: string }) => void) | null = null;
let stopWait: (() => void) | null = null;

function setStatus(text: string) {
  statusEl.textContent = text;
}

function setBusy(next: boolean) {
  busy = next;
  micBtn.disabled = !ready || (next && !recording);
  ($("sample-en") as HTMLButtonElement).disabled = !ready || next;
  ($("sample-es") as HTMLButtonElement).disabled = !ready || next;
  langSelect.disabled = next;
  fileInput.disabled = !ready || next;
}

function wordsText(words: Word[]): string {
  return words
    .map((word, i) => (word.text === "\n" || word.text === "\n\n" ? word.text : (i && !word.join ? " " : "") + word.text))
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function renderTranscript() {
  const words = [...committed, ...openWords, ...tailWords];
  if (!words.length) {
    transcriptEl.innerHTML = `<span class="empty">Record, upload a file, or play a sample.</span>`;
    return;
  }
  transcriptEl.innerHTML = words
    .map((word, i) => {
      if (word.text === "\n" || word.text === "\n\n") return word.text;
      const partial = i >= committed.length ? " partial" : "";
      const space = i && !word.join ? " " : "";
      return `${space}<span class="word click${partial}" data-t="${word.start.toFixed(2)}">${escapeHtml(word.text)}</span>`;
    })
    .join("");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}

function renderStats(stats: RunStats | null) {
  if (!stats) {
    statsEl.innerHTML = `<div class="stat"><b>—</b><span>No run yet</span></div>`;
    return;
  }
  const mb = (stats.downloadBytes / 1e6).toFixed(1);
  const rtf = stats.rtf == null ? "—" : stats.rtf.toFixed(2);
  const speed = stats.rtf && stats.rtf > 0 ? (1 / stats.rtf).toFixed(1) + "×" : "—";
  const first = stats.firstTextMs == null ? "—" : Math.round(stats.firstTextMs) + " ms";
  statsEl.innerHTML = `
    <div class="stat"><b>${mb} MB</b><span>${stats.cached ? "Cached model" : "Model download"} · ${Math.round(stats.downloadMs)} ms</span></div>
    <div class="stat"><b>${Math.round(stats.loadMs)} ms</b><span>Model load · ${stats.threads} thread${stats.threads === 1 ? "" : "s"}</span></div>
    <div class="stat"><b>${rtf}</b><span>Real-time factor · ${speed} realtime</span></div>
    <div class="stat"><b>${first}</b><span>Delay to first text · ${stats.audioSec.toFixed(1)} s audio</span></div>
  `;
}

function renderWer(result: WerResult | null) {
  const label = $("wer-label");
  const diff = $("diff");
  if (!result) {
    label.textContent = "";
    diff.innerHTML = "";
    return;
  }
  label.textContent = `WER ${(result.wer * 100).toFixed(1)}% · ${result.substitutions} sub · ${result.deletions} del · ${result.insertions} ins`;
  diff.innerHTML = result.diff
    .map((item) => {
      if (item.op === "equal") return `<span class="equal">${escapeHtml(item.hyp ?? "")}</span>`;
      if (item.op === "sub") return `<span class="sub">${escapeHtml(item.ref ?? "")} → ${escapeHtml(item.hyp ?? "")}</span>`;
      if (item.op === "del") return `<span class="del">${escapeHtml(item.ref ?? "")}</span>`;
      return `<span class="ins">+${escapeHtml(item.hyp ?? "")}</span>`;
    })
    .join("");
}

function readHistory(): HistoryRun[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryRun[]) : [];
  } catch {
    return [];
  }
}

function writeHistory(runs: HistoryRun[]) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(runs.slice(0, 30)));
}

function renderHistory() {
  const runs = readHistory();
  if (!runs.length) {
    historyEl.innerHTML = `<p class="note">No runs yet.</p>`;
    return;
  }
  historyEl.innerHTML = runs
    .map((run) => {
      const wer = run.wer == null ? "no score" : `WER ${(run.wer * 100).toFixed(1)}%`;
      const rtf = run.stats.rtf == null ? "—" : run.stats.rtf.toFixed(2);
      return `<button class="hist" data-id="${run.id}"><strong>${escapeHtml(labelFor(run.lang))}</strong> · ${wer} · RTF ${rtf}<small>${escapeHtml(run.transcript.slice(0, 140) || "(empty)")}</small><small>${new Date(run.at).toLocaleString()} · ${run.mode}</small></button>`;
    })
    .join("");
}

function saveRun() {
  const transcript = wordsText(committed);
  if (!transcript && !lastStats) return;
  const reference = referenceEl.value.trim();
  const wer = reference ? scoreTranscript(reference, transcript) : null;
  lastWer = wer;
  renderWer(wer);
  const run: HistoryRun = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    mode,
    lang: currentLang,
    pack: currentPack,
    transcript,
    reference,
    wer: wer ? wer.wer : null,
    stats: lastStats ?? emptyStats(),
  };
  writeHistory([run, ...readHistory()]);
  renderHistory();
}

function emptyStats(): RunStats {
  return {
    downloadBytes,
    downloadMs,
    loadMs,
    cached: cachedLoad,
    firstTextMs,
    rtf: null,
    audioSec: 0,
    threads,
    source: sourceLabel,
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key: string): Promise<ArrayBuffer | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as ArrayBuffer | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: ArrayBuffer): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(buf);
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

async function fetchWithProgress(
  url: string,
  onProgress: (got: number, total: number) => void,
): Promise<{ buf: ArrayBuffer; bytes: number }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const declared = Number(res.headers.get("content-length") || res.headers.get("x-linked-size") || 0);
  if (!res.body) {
    const buf = await res.arrayBuffer();
    return { buf, bytes: declared || buf.byteLength };
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(got, declared || got);
  }
  const out = new Uint8Array(got);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return { buf: out.buffer, bytes: declared || got };
}

async function loadModelBytes(
  name: string,
): Promise<{ gz: ArrayBuffer; cached: boolean; source: string; ms: number; bytes: number }> {
  const cached = await idbGet(name);
  if (cached) {
    const sizeBuf = await idbGet(name + ".bytes");
    const bytes = sizeBuf ? new DataView(sizeBuf).getUint32(0, true) : cached.byteLength;
    return { gz: cached, cached: true, source: "browser cache", ms: 0, bytes };
  }
  const started = performance.now();
  const local = `/models/${name}.gz`;
  meter.hidden = false;
  try {
    const fetched = await fetchWithProgress(local, (got, total) => {
      meterBar.style.width = `${Math.min(100, (got / total) * 100)}%`;
      setStatus(`Downloading ${name}… ${(got / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`);
    });
    await idbSet(name, fetched.buf);
    const size = new ArrayBuffer(4);
    new DataView(size).setUint32(0, fetched.bytes, true);
    await idbSet(name + ".bytes", size);
    return { gz: fetched.buf, cached: false, source: "this server", ms: performance.now() - started, bytes: fetched.bytes };
  } catch {
    const fetched = await fetchWithProgress(`${HF_MODELS}/${name}.gz`, (got, total) => {
      meterBar.style.width = `${Math.min(100, (got / Math.max(total, 1)) * 100)}%`;
      setStatus(`Downloading ${name} from the model host… ${(got / 1e6).toFixed(1)} MB`);
    });
    await idbSet(name, fetched.buf);
    const size = new ArrayBuffer(4);
    new DataView(size).setUint32(0, fetched.bytes, true);
    await idbSet(name + ".bytes", size);
    return {
      gz: fetched.buf,
      cached: false,
      source: "Hugging Face weights",
      ms: performance.now() - started,
      bytes: fetched.bytes,
    };
  } finally {
    meter.hidden = true;
    meterBar.style.width = "0";
  }
}

async function pickWasm(prefix: string): Promise<ArrayBuffer> {
  const relaxed = await fetch(`/wasm/${prefix}-relaxed.wasm`);
  if (relaxed.ok) {
    const buf = await relaxed.arrayBuffer();
    if (WebAssembly.validate(buf)) return buf;
  }
  const plain = await fetch(`/wasm/${prefix}.wasm`);
  if (!plain.ok) throw new Error("missing " + prefix);
  return plain.arrayBuffer();
}

function wantThreads(): number {
  if (!self.crossOriginIsolated || typeof SharedArrayBuffer !== "function") return 1;
  return Math.min(4, navigator.hardwareConcurrency || 1);
}

async function ensurePack(pack: ModelPack): Promise<void> {
  if (loaded.has(pack.file)) return;
  const pending = waiters.get(pack.file);
  if (pending) {
    await new Promise<void>((resolve, reject) => {
      const prev = waiters.get(pack.file);
      waiters.set(pack.file, {
        resolve: () => {
          prev?.resolve();
          resolve();
        },
        reject: (err) => {
          prev?.reject(err);
          reject(err);
        },
      });
    });
    return;
  }
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  waiters.set(pack.file, { resolve, reject });
  try {
    const fetched = await loadModelBytes(pack.file);
    downloadBytes = fetched.bytes;
    downloadMs = fetched.ms;
    cachedLoad = fetched.cached;
    sourceLabel = fetched.source;
    setStatus(`Loading ${pack.name}…`);
    const buf = await gunzip(fetched.gz);
    worker?.postMessage({ type: "model", file: pack.file, buf }, [buf]);
    await promise;
  } catch (err) {
    waiters.delete(pack.file);
    throw err;
  }
}

async function decodeTo16k(data: ArrayBuffer): Promise<Float32Array> {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(data.slice(0));
    const frames = Math.max(1, Math.ceil(decoded.duration * 16000));
    const offline = new OfflineAudioContext(1, frames, 16000);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0).slice();
  } finally {
    await ctx.close();
  }
}

function concatPcm(chunks: Float32Array[]): Float32Array {
  const n = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Float32Array(n);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function wavBlob(chunks: Float32Array[]): Blob {
  const pcm = concatPcm(chunks);
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  write(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  let offset = 44;
  for (const sample of pcm) {
    const clipped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clipped * 32767, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function showAudio(blob: Blob) {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(blob);
  player.src = audioUrl;
  player.hidden = false;
}

async function detectLanguage(pcm: Float32Array): Promise<{ lang: string; p: number } | null> {
  if (!lidWorker || !lidReady) return null;
  const id = ++lidSeq;
  const copy = pcm.slice();
  const result = await new Promise<{ lang: string; p: number } | null>((resolve) => {
    lidWait.set(id, resolve);
    lidWorker?.postMessage({ type: "detect", id, x: copy, candidates: DETECT_LANGS.join(",") }, [copy.buffer]);
  });
  if (result) {
    lidEl.hidden = false;
    lidEl.textContent = `Detected ${labelFor(result.lang)} (${Math.round(result.p * 100)}%).`;
  }
  return result;
}

async function resolveChoice(pcm?: Float32Array): Promise<{ lang: string; pack: ModelPack }> {
  const choice = langSelect.value;
  if (choice !== "auto") {
    const pack = packForLang(choice);
    if (!pack) throw new Error("No model for " + choice);
    return { lang: choice, pack };
  }
  if (pcm && pcm.length > 8000) {
    setStatus("Detecting the spoken language…");
    const detected = await detectLanguage(pcm);
    if (detected) {
      const pack = packForLang(detected.lang);
      if (pack && detected.p >= 0.45) return { lang: codeForPack(pack, detected.lang), pack };
      setStatus(
        `Language was not clear (${labelFor(detected.lang)} ${Math.round(detected.p * 100)}%). Using English.`,
      );
    }
  }
  return { lang: "en", pack: PACKS[0] };
}

function applyEvents(events: Array<{ type: string; words?: Word[]; open?: Word[]; tail?: Word[] }>, reset = false) {
  if (reset) {
    committed = [];
    openWords = [];
    tailWords = [];
  }
  for (const event of events) {
    if (event.type === "commit" && event.words) {
      committed.push(...event.words.filter((word) => word.text !== "\n" && word.text !== "\n\n"));
      openWords = [];
      tailWords = [];
    } else if (event.type === "replace" && event.words) {
      committed = event.words.filter((word) => word.text !== "\n" && word.text !== "\n\n");
      openWords = [];
      tailWords = [];
    } else if (event.type === "partial") {
      openWords = event.open ?? [];
      tailWords = event.tail ?? [];
    }
  }
  if (firstTextMs == null && (committed.length || openWords.length || tailWords.length) && liveStarted) {
    firstTextMs = performance.now() - liveStarted;
  }
  renderTranscript();
}

function onWorker(event: MessageEvent) {
  const msg = event.data;
  if (msg.type === "ready") {
    threads = msg.threads || 1;
    $("engine-pill").textContent = `${threads} thread${threads === 1 ? "" : "s"} · WASM`;
  } else if (msg.type === "loaded") {
    loaded.add(msg.file);
    packLangs.set(msg.file, msg.langs || []);
    loadMs = msg.ms;
    waiters.get(msg.file)?.resolve();
    waiters.delete(msg.file);
  } else if (msg.type === "events") {
    applyEvents(msg.ev || [], Boolean(msg.reset));
  } else if (msg.type === "progress") {
    meter.hidden = false;
    meterBar.style.width = `${Math.round(msg.done * 100)}%`;
    setStatus(`Transcribing… ${Math.round(msg.done * 100)}%`);
  } else if (msg.type === "filedone") {
    meter.hidden = true;
    fileWait?.(msg);
    fileWait = null;
  } else if (msg.type === "stopped") {
    stopWait?.();
    stopWait = null;
  } else if (msg.type === "error") {
    setStatus("Error: " + msg.text);
    waiters.forEach((waiter) => waiter.reject(new Error(msg.text)));
    waiters.clear();
    fileWait = null;
    setBusy(false);
  }
}

async function transcribePcm(pcm: Float32Array, lang: string, pack: ModelPack, blob: Blob) {
  await ensurePack(pack);
  currentLang = lang;
  currentPack = pack.file;
  committed = [];
  openWords = [];
  tailWords = [];
  firstTextMs = null;
  liveStarted = performance.now();
  renderTranscript();
  showAudio(blob);
  const copy = pcm.slice();
  const done = new Promise<{ rtf: number; firstMs: number | null; audioSec: number; lang: string }>((resolve) => {
    fileWait = resolve;
  });
  worker?.postMessage({ type: "file", file: pack.file, lang: codeForPack(pack, lang), x: copy }, [copy.buffer]);
  const result = await done;
  firstTextMs = result.firstMs;
  lastStats = {
    downloadBytes,
    downloadMs,
    loadMs,
    cached: cachedLoad,
    firstTextMs,
    rtf: result.rtf,
    audioSec: result.audioSec,
    threads,
    source: sourceLabel,
  };
  renderStats(lastStats);
  setStatus(`Done in ${labelFor(result.lang || lang)}.`);
  saveRun();
}

async function transcribeFile(file: Blob, nextMode: HistoryRun["mode"], presetLang?: string) {
  if (!ready || busy) return;
  if (recording) await stopMic();
  if (langSelect.value !== "auto") lidEl.hidden = true;
  setBusy(true);
  mode = nextMode;
  try {
    setStatus("Decoding audio in the browser…");
    const pcm = await decodeTo16k(await file.arrayBuffer());
    if (presetLang) langSelect.value = presetLang;
    const choice = await resolveChoice(pcm);
    await transcribePcm(pcm, choice.lang, choice.pack, file);
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err));
  } finally {
    setBusy(false);
  }
}

async function openMic(): Promise<{ stream: MediaStream; ctx: AudioContext }> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser cannot open the microphone. On iPhone, use Safari and allow microphone access.");
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : "";
    if (name === "NotAllowedError") {
      throw new Error("Microphone permission was denied. Allow the microphone for this site, then try again.");
    }
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  }
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule("/mic-processor.js");
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "mic-processor");
  node.port.onmessage = (event: MessageEvent<Float32Array>) => {
    const chunk = event.data;
    pcmChunks.push(chunk.slice());
    worker?.postMessage({ type: "audio", x: chunk }, [chunk.buffer]);
  };
  source.connect(node);
  if (ctx.state === "suspended") await ctx.resume();
  return { stream, ctx };
}

async function startMic() {
  if (!ready || busy) return;
  setBusy(true);
  mode = "mic";
  pcmChunks = [];
  committed = [];
  openWords = [];
  tailWords = [];
  firstTextMs = null;
  renderTranscript();
  try {
    const choice = await resolveChoice();
    await ensurePack(choice.pack);
    currentLang = choice.lang;
    currentPack = choice.pack.file;
    recording = await openMic();
    liveStarted = performance.now();
    worker?.postMessage({ type: "start", file: choice.pack.file, lang: codeForPack(choice.pack, choice.lang) });
    micBtn.textContent = "Stop";
    micBtn.classList.add("live");
    micBtn.disabled = false;
    setStatus(langSelect.value === "auto" ? "Listening… language will be checked after a short phrase." : "Listening…");
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err));
    setBusy(false);
  }
}

async function stopMic() {
  const active = recording;
  recording = null;
  micBtn.textContent = "Record";
  micBtn.classList.remove("live");
  if (active) {
    active.stream.getTracks().forEach((track) => track.stop());
    await active.ctx.close();
  }
  const stopped = new Promise<void>((resolve) => {
    stopWait = resolve;
  });
  worker?.postMessage({ type: "stop" });
  await stopped;
  const liveDelay = firstTextMs;
  const pcm = concatPcm(pcmChunks);
  if (pcm.length < 1600) {
    setStatus("The recording was too short.");
    setBusy(false);
    return;
  }
  let lang = currentLang;
  let pack = PACKS.find((item) => item.file === currentPack) ?? PACKS[0];
  if (langSelect.value === "auto") {
    const detected = await detectLanguage(pcm);
    if (detected && detected.p >= 0.35) {
      const next = packForLang(detected.lang);
      if (next) {
        lang = codeForPack(next, detected.lang);
        pack = next;
      }
    }
  }
  showAudio(wavBlob(pcmChunks));
  await ensurePack(pack);
  committed = [];
  openWords = [];
  tailWords = [];
  firstTextMs = liveDelay;
  liveStarted = 0;
  const copy = pcm.slice();
  const done = new Promise<{ rtf: number; firstMs: number | null; audioSec: number; lang: string }>((resolve) => {
    fileWait = resolve;
  });
  setStatus("Running the more accurate second pass…");
  worker?.postMessage({ type: "file", file: pack.file, lang: codeForPack(pack, lang), x: copy }, [copy.buffer]);
  const result = await done;
  currentLang = lang;
  currentPack = pack.file;
  lastStats = {
    downloadBytes,
    downloadMs,
    loadMs,
    cached: cachedLoad,
    firstTextMs: liveDelay,
    rtf: result.rtf,
    audioSec: result.audioSec,
    threads,
    source: sourceLabel,
  };
  renderStats(lastStats);
  setStatus("Done. Live text was replaced by the second pass.");
  saveRun();
  setBusy(false);
}

async function boot() {
  renderStats(null);
  renderHistory();
  if (!self.crossOriginIsolated && window.isSecureContext && "serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      if (sessionStorage.getItem("tinyasr.coi") !== "1") {
        sessionStorage.setItem("tinyasr.coi", "1");
        location.reload();
        return;
      }
    } catch (err) {
      console.warn("cross-origin isolation fallback failed", err);
    }
  }

  const threadCount = wantThreads();
  helperSource = await (await fetch("/engine/helper.js")).text();
  const [wasm, mt, vadGz, paraGz, lidGz] = await Promise.all([
    pickWasm("tinyasr"),
    threadCount > 1 ? pickWasm("tinyasr-mt").catch(() => null) : Promise.resolve(null),
    loadModelBytes("silero_vad.onnx"),
    loadModelBytes("tinypar.tpar").catch(() => null),
    loadModelBytes("tinylid.bin"),
  ]);
  const vad = await gunzip(vadGz.gz);
  const vadForLid = vad.slice(0);
  const para = paraGz ? await gunzip(paraGz.gz) : null;
  const lidModel = await gunzip(lidGz.gz);

  worker = new Worker("/engine/asr-worker.js");
  worker.onmessage = onWorker;
  const asr = worker;
  const readyWait = new Promise<void>((resolve) => {
    asr.onmessage = (event) => {
      onWorker(event);
      if (event.data?.type === "ready") resolve();
    };
  });
  worker.postMessage(
    { type: "init", wasm, vad, para, mt, threads: threadCount, helper: helperSource },
    [wasm, vad, ...(para ? [para] : []), ...(mt ? [mt] : [])],
  );
  await readyWait;

  lidWorker = new Worker("/engine/lid-worker.js");
  lidWorker.onmessage = (event) => {
    const msg = event.data;
    if (msg.type === "ready") lidReady = true;
    if (msg.type === "detected") {
      lidWait.get(msg.id)?.(msg.rc === 1 ? { lang: msg.lang, p: msg.p } : null);
      lidWait.delete(msg.id);
    }
  };
  const lidWasm = await pickWasm("tinyasr");
  const lidMt = threadCount > 1 ? await pickWasm("tinyasr-mt").catch(() => null) : null;
  lidWorker.postMessage(
    { type: "init", wasm: lidWasm, model: lidModel, vad: vadForLid, mt: lidMt, threads: threadCount, helper: helperSource },
    [lidWasm, lidModel, vadForLid, ...(lidMt ? [lidMt] : [])],
  );

  ready = true;
  setBusy(false);
  setStatus("Ready. English and Spanish packs download on first use and stay cached.");
  $("engine-pill").textContent = `${threads} thread${threads === 1 ? "" : "s"} · on device`;
}

micBtn.addEventListener("click", () => {
  if (recording) void stopMic();
  else void startMic();
});
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) {
    referenceEl.value = "";
    void transcribeFile(file, "file");
  }
  fileInput.value = "";
});
$("sample-en").addEventListener("click", () => {
  void fetch("/samples/english.wav")
    .then((res) => res.blob())
    .then((blob) => {
      referenceEl.value = "The quick brown fox jumps over the lazy dog. Please call me tomorrow morning.";
      return transcribeFile(blob, "sample", "en");
    });
});
$("sample-es").addEventListener("click", () => {
  void fetch("/samples/spanish.wav")
    .then((res) => res.blob())
    .then((blob) => {
      referenceEl.value = "A buen entendedor, pocas palabras bastan.";
      return transcribeFile(blob, "sample", "es");
    });
});
$("score").addEventListener("click", () => {
  const result = scoreTranscript(referenceEl.value, wordsText(committed));
  lastWer = result;
  renderWer(result);
});
$("clear").addEventListener("click", () => {
  committed = [];
  openWords = [];
  tailWords = [];
  renderTranscript();
  renderWer(null);
});
$("clear-history").addEventListener("click", () => {
  writeHistory([]);
  renderHistory();
});
historyEl.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest("button");
  if (!button) return;
  const run = readHistory().find((item) => item.id === button.dataset.id);
  if (!run) return;
  committed = run.transcript.split(/\s+/).filter(Boolean).map((text) => ({ text, start: 0, end: 0 }));
  openWords = [];
  tailWords = [];
  referenceEl.value = run.reference;
  lastStats = run.stats;
  renderTranscript();
  renderStats(run.stats);
  if (run.reference) renderWer(scoreTranscript(run.reference, run.transcript));
  setStatus(`Restored a saved ${labelFor(run.lang)} run.`);
});
transcriptEl.addEventListener("click", (event) => {
  const word = (event.target as HTMLElement).closest<HTMLElement>(".word");
  if (!word || player.hidden) return;
  player.currentTime = Number(word.dataset.t || 0);
  void player.play();
});
player.addEventListener("timeupdate", () => {
  const t = player.currentTime;
  const words = [...transcriptEl.querySelectorAll<HTMLElement>(".word")];
  let current: HTMLElement | undefined;
  for (const word of words) {
    word.classList.remove("now");
    if (Number(word.dataset.t || 0) <= t) current = word;
  }
  current?.classList.add("now");
});

declare global {
  interface Window {
    __tinyasr?: {
      state: () => PlaygroundState;
      transcribeSample: (lang: "en" | "es") => Promise<PlaygroundState>;
    };
  }
}

window.__tinyasr = {
  state: () => ({
    ready,
    busy,
    status: statusEl.textContent || "",
    transcript: wordsText(committed),
    words: committed,
    lang: currentLang,
    stats: lastStats,
    wer: lastWer,
    error: null,
  }),
  transcribeSample: async (lang) => {
    const file = lang === "en" ? "/samples/english.wav" : "/samples/spanish.wav";
    referenceEl.value =
      lang === "en"
        ? "The quick brown fox jumps over the lazy dog. Please call me tomorrow morning."
        : "A buen entendedor, pocas palabras bastan.";
    const blob = await (await fetch(file)).blob();
    await transcribeFile(blob, "sample", lang);
    return window.__tinyasr!.state();
  },
};

void boot().catch((err) => {
  setStatus("Failed to start: " + (err instanceof Error ? err.message : String(err)));
});
