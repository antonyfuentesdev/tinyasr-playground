import { createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const destDir = join(root, "public", "models");
const base = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models";

const files = [
  "silero_vad.onnx.gz",
  "tinylid.bin.gz",
  "tinypar.tpar.gz",
  "en-ru-uk.tzf.gz",
  "en-es-it-pt.tzf.gz",
];

await mkdir(destDir, { recursive: true });

for (const name of files) {
  const dest = join(destDir, name);
  try {
    const info = await stat(dest);
    if (info.size > 1000) {
      console.log(`have ${name} (${info.size} bytes)`);
      continue;
    }
  } catch {
    // download
  }
  const url = `${base}/${name}`;
  console.log(`download ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${name}: ${res.status} ${res.statusText}`);
  await pipeline(res.body, createWriteStream(dest));
  const info = await stat(dest);
  console.log(`saved ${name} (${info.size} bytes)`);
}
