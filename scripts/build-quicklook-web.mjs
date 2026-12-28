import { build } from "esbuild"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, "..")
const srcDir = path.join(rootDir, "quicklook-web")
const outDir = path.join(rootDir, "macos", "quicklook-preview", "dist", "web")

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

await build({
  entryPoints: [path.join(srcDir, "src", "main.ts")],
  outfile: path.join(outDir, "quicklook.js"),
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["safari15"],
  sourcemap: false,
  logLevel: "info",
})

fs.copyFileSync(path.join(srcDir, "index.html"), path.join(outDir, "index.html"))
fs.cpSync(path.join(rootDir, "public", "draco"), path.join(outDir, "draco"), { recursive: true })

const hdriDestDir = path.join(outDir, "hdri")
fs.mkdirSync(hdriDestDir, { recursive: true })
fs.copyFileSync(
  path.join(rootDir, "public", "hdri", "potsdamer_platz_1k.hdr"),
  path.join(hdriDestDir, "potsdamer_platz_1k.hdr")
)

console.log(`Built Quick Look web assets at ${path.relative(rootDir, outDir)}`)
