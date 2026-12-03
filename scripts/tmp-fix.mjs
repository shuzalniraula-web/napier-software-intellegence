import { readFileSync, writeFileSync } from "node:fs";
const path = "src/components/NykstBoard.tsx";
let text = readFileSync(path, "utf8");
const from = ') : tab === "team" ? (';
const to = ') : section === "team" ? (';
if (!text.includes(from)) {
  console.log("branch not found");
  process.exit(1);
}
text = text.replace(from, to);
writeFileSync(path, text);
console.log("branch fixed");