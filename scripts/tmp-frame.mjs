import ffmpeg from "ffmpeg-static";
import { spawnSync } from "node:child_process";
const video =
  "C:/Users/shuza/Downloads/Mobile Devices/From Klickpin.com- From beginner to obsessed Build these budget-friendly kids craft ideas that make everything look instantly polished that balanc.mp4";
const out = "C:/Users/shuza/AppData/Local/Temp/opencode/frame.jpg";
const probe = spawnSync(ffmpeg, ["-i", video], { encoding: "utf8" });
const meta = (probe.stderr || "").split("\n").filter((l) => /Duration:|Stream #/.test(l)).slice(0, 4);
console.log("binary:", ffmpeg);
console.log("meta:", meta.join(" | ").slice(0, 400));
const shot = spawnSync(
  ffmpeg,
  ["-ss", "3", "-i", video, "-frames:v", "1", "-q:v", "3", "-y", out],
  { encoding: "utf8" },
);
console.log("extract:", shot.status, shot.stderr?.slice(-200) || "ok");
console.log("path:", out);