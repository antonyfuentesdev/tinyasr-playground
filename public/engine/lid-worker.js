importScripts("/engine/threads.js");

let ex;
let handle;
let vadReady = false;

onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      ex = await instantiate(m, "tinyasr");
      const model = new Uint8Array(m.model);
      const p = ex.tinylid_alloc(model.length);
      mem().set(model, p);
      handle = ex.tinylid_load(p, model.length);
      ex.tinylid_dealloc(p, model.length);
      if (!handle) throw new Error("tinylid_load failed");
      if (m.vad) {
        const vad = new Uint8Array(m.vad);
        const vp = ex.tinylid_alloc(vad.length);
        mem().set(vad, vp);
        vadReady = ex.tinylid_set_vad(handle, vp, vad.length) === 0;
        ex.tinylid_dealloc(vp, vad.length);
      }
      if (H) ex.tinylid_set_parallel_for(handle, ex.tinyasr_web_parallel_for(), 0, H + 1);
      const langs = [];
      const n = ex.tinylid_num_languages(handle);
      for (let i = 0; i < n; i++) langs.push(str(ex.tinylid_language(handle, i)));
      postMessage({ type: "ready", langs, threads: H + 1, vad: vadReady });
    } else if (m.type === "detect") {
      const audio = m.x;
      const candidates = m.candidates || "";
      const ap = ex.tinylid_alloc(audio.length * 4);
      new Float32Array(MEM.buffer, ap, audio.length).set(audio);
      const langBuf = ex.tinylid_alloc(32);
      const pBuf = ex.tinylid_alloc(4);
      const cand = new TextEncoder().encode(candidates + "\0");
      const cp = ex.tinylid_alloc(cand.length);
      mem().set(cand, cp);
      const rc = ex.tinylid_detect(handle, ap, audio.length, cp, langBuf, 32, pBuf);
      const lang = rc === 1 ? str(langBuf) : "";
      const p = rc === 1 ? new Float32Array(MEM.buffer, pBuf, 1)[0] : 0;
      ex.tinylid_dealloc(ap, audio.length * 4);
      ex.tinylid_dealloc(langBuf, 32);
      ex.tinylid_dealloc(pBuf, 4);
      ex.tinylid_dealloc(cp, cand.length);
      postMessage({ type: "detected", id: m.id, rc, lang, p });
    }
  } catch (err) {
    postMessage({ type: "error", text: String((err && err.stack) || err) });
  }
};
