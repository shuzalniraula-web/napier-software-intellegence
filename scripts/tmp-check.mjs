import { readFileSync } from "node:fs";
const t = readFileSync("src/components/NykstBoard.tsx", "utf8");
console.log("lines:", t.split("\n").length, "| variant:", t.includes("variant"), "| evidence:", t.includes("Evidence"));