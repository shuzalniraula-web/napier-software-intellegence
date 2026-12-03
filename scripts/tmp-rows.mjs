import { readFileSync } from "node:fs";
const lines = readFileSync("src/components/NykstBoard.tsx", "utf8").split("\n");
lines.slice(195, 235).forEach((line, i) => console.log(String(196 + i).padStart(4), line));