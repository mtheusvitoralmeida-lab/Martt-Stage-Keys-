/**
 * Gera o bundle do motor/UI do MARTT KEYS:
 *   engine/src/*  ->  assets/engine/martt-stage.html (arquivo único)
 *                 ->  lib/engine/engine-html.ts (string para o WebView/iframe)
 *
 * O HTML é auto-contido (CSS + JS inline), o que garante o mesmo
 * comportamento no WebView nativo e no iframe do navegador.
 */

import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const engineDir = resolve(root, "engine", "src");

const cssPath = resolve(engineDir, "styles.css");
const entry = resolve(engineDir, "main.ts");
const demoPath = resolve(root, "engine", "assets", "demo-sf2.b64.txt");
const stationLogoPath = resolve(root, "engine", "assets", "branding", "station-pads-logo.png");

const result = await build({
  entryPoints: [entry],
  bundle: true,
  format: "iife",
  target: ["es2020"],
  platform: "browser",
  minify: true,
  legalComments: "none",
  write: false,
  logLevel: "warning",
});

const workerResult = await build({
  entryPoints: [resolve(engineDir, "sf2", "worker.ts")],
  bundle: true,
  format: "iife",
  target: ["es2020"],
  platform: "browser",
  minify: true,
  legalComments: "none",
  write: false,
  logLevel: "warning",
});

const js = result.outputFiles[0].text;
const workerJs = workerResult.outputFiles[0].text;
const css = readFileSync(cssPath, "utf8");

let demoScript = "";
if (existsSync(demoPath)) {
  const b64 = readFileSync(demoPath, "utf8").replace(/\s+/g, "");
  demoScript = `
<script>
/* SoundFont de demonstração gerado pelo próprio projeto (material original) */
window.MARTT_DEMO_SF2 = ${JSON.stringify(b64)};
</script>`;
}

let stationLogoScript = "";
if (existsSync(stationLogoPath)) {
  const logoB64 = readFileSync(stationLogoPath).toString("base64");
  stationLogoScript = `
<script>
/* Logo oficial fornecida pelo usuário para o ambiente Station Pads. */
window.MARTT_STATION_LOGO_DATA = "data:image/png;base64,${logoB64}";
</script>`;
}

const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<meta name="color-scheme" content="dark" />
<meta name="theme-color" content="#07090a" />
<link rel="manifest" href="/manifest.webmanifest" />
<meta name="application-name" content="Martt Stage Keys" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-title" content="Martt Stage Keys" />
<title>MARTT STAGE KEYS</title>
<style>
${css}
</style>
</head>
<body>
<div id="martt-root"></div>
<script>window.MARTT_SF2_WORKER_SOURCE = ${JSON.stringify(workerJs)};</script>
${stationLogoScript}
${demoScript}
<script>
${js}
</script>
</body>
</html>
`;

const outHtml = resolve(root, "assets", "engine", "martt-stage.html");
mkdirSync(dirname(outHtml), { recursive: true });
writeFileSync(outHtml, html, "utf8");

const outTs = resolve(root, "lib", "engine", "engine-html.ts");
mkdirSync(dirname(outTs), { recursive: true });
const header = `/**
 * GERADO AUTOMATICAMENTE por engine/tools/build.mjs — não editar à mão.
 * Fonte: engine/src/** (HTML único com CSS e JS inline).
 */
/* eslint-disable */
export const ENGINE_HTML = ${JSON.stringify(html)};
export const ENGINE_HTML_BYTES = ${Buffer.byteLength(html, "utf8")};
`;
writeFileSync(outTs, header, "utf8");

const size = statSync(outHtml).size;
console.log(`martt-stage.html: ${(size / 1024).toFixed(1)} KB`);
console.log(`engine-html.ts: ${(Buffer.byteLength(header, "utf8") / 1024).toFixed(1)} KB`);
