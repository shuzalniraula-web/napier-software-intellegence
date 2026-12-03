import ffmpeg from "ffmpeg-static";
import { spawnSync } from "node:child_process";
const video = "C:/Users/shuza/Downloads/Mobile Devices/From Klickpin.com- From beginner to obsessed Build these budget-friendly kids craft ideas that make everything look instantly polished that balanc.mp4";
const out = "C:/Users/shuza/AppData/Local/Temp/opencode/sheet.jpg";
const r = spawnSync(
  ffmpeg,
  ["-i", video, "-vf", "fps=1/8,scale=360:-1,tile=4x4", "-frames:v", "1", "-q:v", "4", "-y", out],
  { encoding: "utf8" },
);
console.log("status:", r.status, r.stderr?.slice(-160) || "ok", out);