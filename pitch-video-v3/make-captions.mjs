import fs from "node:fs";
import path from "node:path";

const ROOT = "C:/Projects/cepheus/pitch-video-v3";
const VOICE = path.join(ROOT, "assets/voice");

function wavDuration(file) {
  const buf = fs.readFileSync(file);
  let off = 12, byteRate = 0, dataSize = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "fmt ") byteRate = buf.readUInt32LE(off + 16);
    if (id === "data") dataSize = size;
    off += 8 + size + (size % 2);
  }
  return dataSize / byteRate;
}

const SCENES = [
  { id: "s1", start: 0, end: 43, lead: 0.5 },
  { id: "s2", start: 43, end: 84, lead: 0.5 },
  { id: "s3", start: 84, end: 151, lead: 0.5 },
  { id: "s4", start: 151, end: 191, lead: 0.5 },
  { id: "s5", start: 191, end: 231, lead: 0.5 },
  { id: "s6", start: 231, end: 267, lead: 0.5 },
  { id: "s7", start: 267, end: 315, lead: 0.5 },
  { id: "s8", start: 315, end: 357, lead: 0.5 },
  { id: "s10", start: 357, end: 389, lead: 0.5 },
];
const MAX = 19;
const isWordChar = (ch) => /[A-Za-z0-9.\-+_]/.test(ch);

function splitText(text) {
  const clean = text.replace(/\s+/g, "");
  const sentences = clean.split(/(?<=[。！？；])/).filter(Boolean);
  const out = [];
  for (const s of sentences) {
    if (s.length <= MAX) { out.push(s); continue; }
    const parts = s.split(/(?<=[，、：])/).filter(Boolean);
    let cur = "";
    for (const p of parts) {
      if ((cur + p).length <= MAX) { cur += p; continue; }
      if (cur) out.push(cur);
      let rest = p;
      while (rest.length > MAX) {
        let cut = MAX;
        if (isWordChar(rest[cut - 1]) && isWordChar(rest[cut])) {
          let i = cut;
          while (i > 8 && isWordChar(rest[i - 1])) i--;
          cut = i;
        }
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      cur = rest;
    }
    if (cur) out.push(cur);
  }
  return out;
}

const groups = [];
for (const sc of SCENES) {
  const dur = wavDuration(path.join(VOICE, `${sc.id}.wav`));
  const text = fs.readFileSync(path.join(VOICE, `${sc.id}.txt`), "utf8").trim();
  const chunks = splitText(text);
  const totalChars = chunks.reduce((a, c) => a + c.length, 0);
  const speechStart = sc.start + sc.lead;
  const body = Math.max(dur - sc.lead - 0.35, 1);
  let acc = 0;
  const local = [];
  for (const c of chunks) {
    const t0 = speechStart + (acc / totalChars) * body;
    const t1 = speechStart + ((acc + c.length) / totalChars) * body;
    acc += c.length;
    local.push({ start: t0, end: Math.min(t1, sc.end - 0.05), text: c });
  }
  local.forEach((g, i) => {
    const start = +Math.max(g.start, sc.start + 0.05).toFixed(2);
    const end = i < local.length - 1 ? +local[i + 1].start.toFixed(2) : +Math.max(g.end + 0.25, start + 0.45).toFixed(2);
    groups.push({ gid: `${sc.id}-c${i}`, start, end: +Math.min(end, sc.end).toFixed(2), text: g.text });
  });
}

const groupHtml = groups.map((g) =>
  `    <div id="${g.gid}" class="clip cap" data-start="${g.start}" data-duration="${(g.end - g.start).toFixed(2)}" data-layout-allow-overlap data-layout-allow-occlusion data-layout-allow-caption-zone>\n` +
  `      <span class="capbox" id="${g.gid}-box">${g.text}</span>\n` +
  `    </div>`
).join("\n");
const scriptLines = groups.map((g) =>
  `    tl.fromTo("#${g.gid}-box",{opacity:0,y:8},{opacity:1,y:0,duration:.14,ease:'power2.out'},${g.start});\n` +
  `    tl.to("#${g.gid}-box",{opacity:0,duration:.12,ease:'power2.in'},${(g.end - .12).toFixed(2)});`
).join("\n");

const html = `<!doctype html>
<template>
  <style>
    #root{position:absolute;inset:0;pointer-events:none}.cap{position:absolute;left:0;width:1920px;bottom:54px;display:flex;justify-content:center;padding:0 80px}.capbox{display:block;max-width:1760px;padding:14px 26px 16px;border-radius:12px;background:rgba(17,20,24,.9);border-bottom:4px solid #FF5A36;font-family:Inter,Arial,sans-serif;font-size:36px;line-height:1.2;font-weight:700;color:#F7F8FA;letter-spacing:.005em;white-space:nowrap;text-align:center;box-shadow:0 12px 30px rgba(0,0,0,.18)}
  </style>
  <div id="root" data-composition-id="captions" data-width="1920" data-height="1080">
${groupHtml}
  </div>
  <script>
    const tl=gsap.timeline({paused:true});
${scriptLines}
    window.__timelines=window.__timelines||{};window.__timelines['captions']=tl;
  </script>
</template>
`;
fs.writeFileSync(path.join(ROOT, "compositions/captions.html"), html, "utf8");
console.log(`captions: ${groups.length} groups`);
for (const sc of SCENES) {
  const own = groups.filter((g) => g.gid.startsWith(`${sc.id}-`));
  console.log(`${sc.id}: ${own.length} groups, ${own[0].start} → ${own.at(-1).end}`);
}
