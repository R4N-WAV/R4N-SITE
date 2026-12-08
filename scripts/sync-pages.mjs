#!/usr/bin/env node
// The tunnel (tunnel/index.html) and the booking page (booking/index.html) are the same page: the
// site switches to the booking page by itself when opened at /booking/. Both sit one folder down,
// with <base href="../"> so every path still points at the site's root.
// tunnel/index.html is the one to edit; run this afterwards:  node scripts/sync-pages.mjs
// (The desk, at /, is its own page: index.html.)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "tunnel", "index.html"), "utf8");
if (!src.includes('<base href="../" />')) throw new Error("tunnel/index.html: needs <base href=\"../\" />");
const out = src
  .replace(/<!-- The tunnel:[\s\S]*?-->/, "<!-- generated from tunnel/index.html by scripts/sync-pages.mjs: edit that file, not this -->")
  .replace("<title>R4N — Tunnel</title>", "<title>Booking — R4N</title>");
fs.mkdirSync(path.join(ROOT, "booking"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "booking", "index.html"), out);
console.log("booking/index.html written");
