importScripts("/engine/threads.js");

let x = null;
const models = {};
const BEAM = 1;
let S = 0;
let M = 0;
let vad = null;
let para = null;

function put(b) {
  const p = x.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}

function cstr(s) {
  return put(new TextEncoder().encode(s + "\0"));
}

function free(pair) {
  x.tinyasr_dealloc(pair[0], pair[1]);
}

function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try {
    return f(p);
  } finally {
    x.tinyasr_dealloc(p, a.length * 4);
  }
}

function load(file, buf) {
  if (models[file]) return models[file].langs;
  const a = put(new Uint8Array(buf));
  const v = put(vad);
  const err = x.tinyasr_alloc(256);
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a);
  free(v);
  const e = str(err);
  x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || "could not load " + file);
  if (para) {
    const pb = put(para);
    const pe = x.tinyasr_alloc(256);
    x.tinyasr_set_para(m, pb[0], pb[1], pe, 256);
    free(pb);
    x.tinyasr_dealloc(pe, 256);
  }
  if (H) x.tinyasr_set_parallel_for(m, x.tinyasr_web_parallel_for(), 0, H + 1);
  const langs = [];
  const n = x.tinyasr_lang_count(m);
  for (let i = 0; i < n; i++) langs.push(str(x.tinyasr_lang(m, i)));
  models[file] = { ptr: m, langs };
  return langs;
}

function create(make, lang) {
  const l = cstr(lang || "");
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = make(l[0], err, 512);
  const e = str(err);
  free(l);
  x.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || "could not start recognition");
  return p;
}

function modelPtr(file) {
  const entry = models[file];
  if (!entry) throw new Error("model not loaded: " + file);
  return entry.ptr;
}

const newSession = (lang) =>
  create((l, err, n) => x.tinyasr_session_new(M, l, x.tinyasr_clock(), BEAM, 0, err, n), lang);

function stop() {
  if (!S) return;
  postMessage({ type: "events", ev: JSON.parse(str(x.tinyasr_session_finish(S))) });
  x.tinyasr_session_free(S);
  S = 0;
}

onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      vad = new Uint8Array(m.vad);
      para = m.para ? new Uint8Array(m.para) : null;
      x = await instantiate(m, "tinyasr");
      postMessage({ type: "ready", threads: H + 1, version: x.tinyasr_version() });
    } else if (m.type === "model") {
      const t = performance.now();
      const langs = load(m.file, m.buf);
      postMessage({ type: "loaded", file: m.file, ms: performance.now() - t, langs });
    } else if (m.type === "start") {
      stop();
      M = modelPtr(m.file);
      S = newSession(m.lang);
      postMessage({ type: "started" });
    } else if (m.type === "replay") {
      if (S) {
        x.tinyasr_session_free(S);
        S = 0;
      }
      M = modelPtr(m.file);
      S = newSession(m.lang);
      const events = [];
      for (const c of m.chunks) {
        events.push(...JSON.parse(str(withPcm(c, (p) => x.tinyasr_session_push(S, p, c.length)))));
      }
      postMessage({ type: "events", reset: true, ev: events });
      if (m.finish) stop();
    } else if (m.type === "audio") {
      if (S) {
        postMessage({
          type: "events",
          ev: JSON.parse(str(withPcm(m.x, (p) => x.tinyasr_session_push(S, p, m.x.length)))),
        });
      }
    } else if (m.type === "stop") {
      stop();
      postMessage({ type: "stopped" });
    } else if (m.type === "file") {
      stop();
      const t = performance.now();
      const totalSec = m.x.length / 16000;
      let firstMs = null;
      const f = create((l, err, n) => x.tinyasr_file_new(modelPtr(m.file), l, BEAM, err, n), m.lang);
      const drain = () => {
        for (let r; (r = x.tinyasr_file_next(f)); ) {
          const words = JSON.parse(str(r));
          if (firstMs === null && words.length) firstMs = performance.now() - t;
          postMessage({ type: "events", ev: [{ type: "commit", words }] });
          postMessage({
            type: "progress",
            done: totalSec > 0 ? Math.min(1, x.tinyasr_file_position(f) / totalSec) : 1,
          });
        }
      };
      for (let off = 0; off < m.x.length; off += 80000) {
        const ch = m.x.subarray(off, Math.min(off + 80000, m.x.length));
        withPcm(ch, (p) => x.tinyasr_file_push(f, p, ch.length));
        drain();
      }
      x.tinyasr_file_finish(f);
      drain();
      const lang = str(x.tinyasr_file_lang(f));
      x.tinyasr_file_free(f);
      const elapsed = (performance.now() - t) / 1000;
      postMessage({
        type: "filedone",
        rtf: totalSec > 0 ? elapsed / totalSec : 0,
        elapsed,
        firstMs,
        lang,
        audioSec: totalSec,
      });
    }
  } catch (err) {
    postMessage({ type: "error", text: String((err && err.stack) || err) });
  }
};
