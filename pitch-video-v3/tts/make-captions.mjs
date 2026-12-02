import fs from "node:fs";
import path from "node:path";

const ROOT = "C:/Projects/cepheus/pitch-video-v2";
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
  { id: "s1", start: 0, end: 28, lead: 0.5 },
  { id: "s2", start: 28, end: 54, lead: 0.4 },
  { id: "s3", start: 54, end: 79, lead: 0.4 },
  { id: "s4", start: 79, end: 104, lead: 0.4 },
  { id: "s5", start: 104, end: 132, lead: 0.4 },
  { id: "s6", start: 132, end: 168, lead: 0.4 },
  { id: "s7", start: 168, end: 198, lead: 0.4 },
  { id: "s8", start: 198, end: 232, lead: 0.4 },
  { id: "s9", start: 232, end: 262, lead: 0.4 },
  { id: "s10", start: 262, end: 300, lead: 0.5 },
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
  `    tl.fromTo("#${g.gid}-box",{opacity:0},{opacity:1,duration:.14,ease:'power2.out'},${g.start});\n` +
  `    tl.to("#${g.gid}-box",{opacity:0,duration:.12,ease:'power2.in'},${(g.end - .12).toFixed(2)});`
).join("\n");

const html = `<!doctype html>
<template>
  <style>
    #root{position:absolute;inset:0;pointer-events:none}.cap{position:absolute;left:0;width:1920px;bottom:0;padding:16px 60px 20px;background:#111418;border-top:3px solid #FF5A36;text-align:center}.capbox{display:block;max-width:1800px;margin:0 auto;font-family:Inter,Arial,sans-serif;font-size:31px;line-height:1.25;font-weight:650;color:#F7F8FA;letter-spacing:.005em;white-space:nowrap}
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
fs.mkdirSync(path.join(ROOT, "compositions"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "compositions/captions.html"), html, "utf8");
console.log(`captions: ${groups.length} groups`);
for (const sc of SCENES) {
  const own = groups.filter((g) => g.gid.startsWith(`${sc.id}-`));
  console.log(`${sc.id}: ${own.length} groups, ${own[0].start} → ${own.at(-1).end}`);
}
