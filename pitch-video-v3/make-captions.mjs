import fs from "node:fs";
import path from "node:path";

const root = import.meta.dirname;
const voiceRoot = path.join(root, "assets", "voice");
const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
const timing = JSON.parse(fs.readFileSync(path.join(voiceRoot, "cues.json"), "utf8"));
const clean = text => text.replace(/\s/g, "");
const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const time = seconds => String(Number(seconds.toFixed(3)));

function wavDuration(file) {
  const data = fs.readFileSync(file);
  let rate = 0;
  for (let offset = 12; offset + 8 <= data.length;) {
    const id = data.toString("ascii", offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    if (id === "fmt ") rate = data.readUInt32LE(offset + 16);
    if (id === "data" && rate) return size / rate;
    offset += 8 + size + (size % 2);
  }
  throw Error(`Unreadable WAV file ${file}`);
}

const captions = [];
for (const tag of index.match(/<audio\b[^>]*>/g) ?? []) {
  const attr = name => tag.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1];
  const scene = attr("id")?.match(/^voice-(s\d+[a-z]?)$/)?.[1];
  if (!scene) continue;
  const at = Number(attr("data-start"));
  const duration = wavDuration(path.join(voiceRoot, scene + ".wav"));
  const script = fs.readFileSync(path.join(voiceRoot, scene + ".txt"), "utf8");
  const { cues, duration: alignedDuration } = timing[scene];
  if (Math.abs(duration - alignedDuration) > .01 || Math.abs(duration - Number(attr("data-duration"))) > .01 ||
      clean(script) !== clean(cues.map(c => c.text).join(""))) {
    throw Error(`Update the speech alignment or master timing for ${scene}.`);
  }
  cues.forEach((cue, i) => {
    const next = cues[i + 1]?.at ?? duration;
    if (cue.at < 0 || next <= cue.at || next > duration) throw Error(`Invalid caption time in ${scene}`);
    captions.push({ id: `${scene}-c${i + 1}`, start: at + cue.at, end: at + next, text: cue.text });
  });
}
if (captions.length === 0) throw Error("No voice clips found in the master timeline.");
const markup = captions.map(c =>
  `    <div class="clip cap" id="${c.id}" data-start="${time(c.start)}" data-duration="${time(c.end - c.start)}" data-layout-allow-caption-zone>\n      <span class="capbox">${escape(c.text)}</span>\n    </div>`
).join("\n");
const duration = index.match(/data-composition-id="main"[^>]+data-duration="([^"]+)"/)[1];
fs.writeFileSync(path.join(root, "compositions", "captions.html"), `<template>
  <style>
      @font-face { font-family: "Pitch Han"; src: url("assets/film/fonts/han-medium.woff2") format("woff2"); font-weight: 100 699; }
    #root { position: absolute; inset: 0; pointer-events: none; }
    .cap { position: absolute; inset: auto 0 53px; display: flex; justify-content: center; }
    .capbox { padding: 11px 27px 13px; border-radius: 10px; background: rgba(16,24,38,.94);
      color: #fffdf6; font: 650 43px/1.25 Inter, Arial, "Pitch Han", sans-serif;
      letter-spacing: .01em; text-align: center; white-space: nowrap; }
  </style>
  <div id="root" data-composition-id="captions" data-width="1920" data-height="1080" data-duration="${duration}">
${markup}
  </div>
  <script>
    window.__timelines = window.__timelines || {};
    window.__timelines.captions = gsap.timeline({paused: true});
  </script>
</template>
`);
console.log(`Aligned ${captions.length} captions to the master voice clips.`);
