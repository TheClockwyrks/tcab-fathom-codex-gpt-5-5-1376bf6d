import { chromium } from "playwright";
import { mkdir, copyFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = process.cwd();
const dist = join(root, "dist");
const proof = join(root, "proof");
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webm": "video/webm",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    let rel = url.pathname.replace(/^\/sub\/path\/?/, "");
    if (!rel || rel.endsWith("/")) rel += "index.html";
    const file = normalize(join(dist, rel));
    if (!file.startsWith(dist)) throw new Error("bad path");
    const data = await readFile(file);
    res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
});

await mkdir(proof, { recursive: true });
await new Promise((resolve) => server.listen(8080, resolve));

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});
page.on("pageerror", (err) => errors.push(err.message));
page.on("requestfailed", (req) => errors.push(`request failed ${req.url()}`));
page.on("response", (res) => {
  if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`);
});

await page.goto("http://localhost:8080/sub/path/", { waitUntil: "networkidle" });
await page.screenshot({ path: join(proof, "title.png") });

await page.evaluate(() => window.__fathomDebug.sonarScene());
await page.waitForTimeout(850);
await page.screenshot({ path: join(proof, "gameplay.png") });

await page.evaluate(() => window.__fathomDebug.gameOver());
await page.waitForTimeout(300);
await page.screenshot({ path: join(proof, "game-over.png") });

async function recordClip(name, setup, drive) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: proof, size: { width: 1280, height: 720 } },
  });
  const p = await context.newPage();
  await p.goto("http://localhost:8080/sub/path/", { waitUntil: "networkidle" });
  await p.evaluate(setup);
  await drive(p);
  const video = p.video();
  await context.close();
  const source = await video.path();
  await copyFile(source, join(proof, name));
  await rm(source, { force: true });
}

await recordClip("sonar.webm", () => window.__fathomDebug.sonarScene(), async (p) => {
  await p.waitForTimeout(4200);
});

await recordClip("hunt.webm", () => window.__fathomDebug.huntScene(), async (p) => {
  await p.keyboard.down("ArrowRight");
  await p.waitForTimeout(900);
  await p.keyboard.up("ArrowRight");
  await p.keyboard.press("Shift");
  await p.keyboard.down("ArrowUp");
  await p.waitForTimeout(1800);
  await p.keyboard.up("ArrowUp");
});

await browser.close();
server.close();

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
