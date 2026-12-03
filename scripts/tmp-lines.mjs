import { readFileSync } from "node:fs";
const lines = readFileSync("src/components/NykstBoard.tsx", "utf8").split("\n");
lines.slice(294, 310).forEach((line, i) => console.log(String(295 + i).padStart(4), line));