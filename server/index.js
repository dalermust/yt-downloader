const express = require("express");
const cors = require("cors");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
app.use(cors());
app.use(express.json());

const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
const FFMPEG_DIR = process.env.FFMPEG_DIR || "";
const COOKIES_FILE = path.join(__dirname, "cookies.txt");
const DOWNLOADS_DIR = path.join(__dirname, "downloads");

if (!fs.existsSync(DOWNLOADS_DIR)) fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

// Load cookies from environment variable on startup (persists across deploys)
if (process.env.YT_COOKIES && !fs.existsSync(COOKIES_FILE)) {
  try {
    fs.writeFileSync(COOKIES_FILE, Buffer.from(process.env.YT_COOKIES, "base64").toString("utf8"));
    console.log("Cookies loaded from YT_COOKIES env var");
  } catch (e) {
    console.error("Failed to load cookies from env:", e.message);
  }
}

// In-memory map: id -> { filePath, filename }
const fileMap = new Map();

function baseArgs() {
  return [
    ...(FFMPEG_DIR ? ["--ffmpeg-location", FFMPEG_DIR] : []),
    ...(fs.existsSync(COOKIES_FILE) ? ["--cookies", COOKIES_FILE] : []),
    "--extractor-args", "youtube:player_client=android_vr,tv_embedded,web",
    "--no-check-certificate",
  ];
}

// ── Cookies ──────────────────────────────────────────────────────────────────
app.post("/api/cookies", express.raw({ type: "text/plain", limit: "5mb" }), (req, res) => {
  fs.writeFileSync(COOKIES_FILE, req.body);
  res.json({ ok: true });
});
app.delete("/api/cookies", (req, res) => {
  if (fs.existsSync(COOKIES_FILE)) fs.unlinkSync(COOKIES_FILE);
  res.json({ ok: true });
});
app.get("/api/cookies/status", (req, res) => {
  res.json({ hasCookies: fs.existsSync(COOKIES_FILE) });
});

// Export cookies as base64 (for saving to env var)
app.get("/api/cookies/export", (req, res) => {
  if (!fs.existsSync(COOKIES_FILE)) return res.status(404).send("No cookies");
  const content = fs.readFileSync(COOKIES_FILE, "utf8");
  // Validate it's a real cookies file
  if (!content.includes("Netscape") && !content.includes(".youtube.com")) {
    return res.status(400).send("Invalid cookies file");
  }
  res.setHeader("Content-Type", "text/plain");
  res.send(Buffer.from(content).toString("base64"));
});

// ── Formats ──────────────────────────────────────────────────────────────────
app.post("/api/formats", (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: "URL is required" });

  const args = [...baseArgs(), "-j", url];
  const proc = spawn(YTDLP, args);
  let out = "", err = "";

  proc.stdout.on("data", (d) => (out += d));
  proc.stderr.on("data", (d) => (err += d));

  proc.on("close", (code) => {
    if (code !== 0) return res.status(500).json({ error: err || "Failed to fetch video info" });
    try {
      const info = JSON.parse(out);
      const formats = info.formats
        .filter((f) => f.vcodec !== "none" && f.ext === "mp4" && f.height)
        .map((f) => ({
          format_id: f.format_id,
          resolution: `${f.width}x${f.height}`,
          height: f.height,
          fps: f.fps,
          filesize: f.filesize || f.filesize_approx,
        }))
        .sort((a, b) => b.height - a.height);

      const seen = new Set();
      const unique = formats.filter((f) => {
        if (seen.has(f.height)) return false;
        seen.add(f.height);
        return true;
      });

      res.json({ title: info.title, thumbnail: info.thumbnail, duration: info.duration_string, formats: unique });
    } catch {
      res.status(500).json({ error: "Failed to parse video info" });
    }
  });
});

// ── Download with SSE progress ────────────────────────────────────────────────
app.post("/api/download", (req, res) => {
  const { url, format_id, title } = req.body;
  if (!url || !format_id) return res.status(400).json({ error: "Missing params" });

  // SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  const id = crypto.randomBytes(8).toString("hex");
  const safeName = (title || "video").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").trim().slice(0, 120) || "video";
  const tmpFile = path.join(DOWNLOADS_DIR, `${id}.mp4`);

  const args = [
    ...baseArgs(),
    "-f", `${format_id}+bestaudio[ext=m4a]/bestaudio`,
    "--merge-output-format", "mp4",
    "--newline",
    "-o", tmpFile,
    url,
  ];

  console.log(`[${id}] Downloading: ${url} format: ${format_id}`);
  const proc = spawn(YTDLP, args);
  let stderrBuf = "";

  proc.stdout.on("data", (d) => {
    const line = d.toString().trim();
    if (!line) return;
    const m = line.match(/(\d+\.?\d*)%/);
    if (m) send({ progress: parseFloat(m[1]), status: line });
    else send({ status: line });
  });

  proc.stderr.on("data", (d) => {
    const txt = d.toString().trim();
    stderrBuf += txt + "\n";
    console.error(`[${id}]`, txt);
  });

  proc.on("close", (code) => {
    if (code !== 0 || !fs.existsSync(tmpFile)) {
      // Extract the most relevant ERROR line from stderr
      const errLine = stderrBuf.split("\n").find(l => l.includes("ERROR")) || stderrBuf.slice(-200);
      send({ error: errLine || "Ошибка скачивания. Попробуйте другое разрешение." });
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
      return res.end();
    }
    // Register file for download
    fileMap.set(id, { filePath: tmpFile, filename: `${safeName}.mp4` });
    // Auto-cleanup after 15 min
    setTimeout(() => {
      fileMap.delete(id);
      try { fs.unlinkSync(tmpFile); } catch {}
    }, 15 * 60 * 1000);

    console.log(`[${id}] Done → ${tmpFile}`);
    send({ done: true, id, filename: `${safeName}.mp4` });
    res.end();
  });

  req.on("close", () => {
    proc.kill("SIGTERM");
    setTimeout(() => { try { fs.unlinkSync(tmpFile); } catch {} }, 1000);
  });
});

// ── Serve file by ID ──────────────────────────────────────────────────────────
app.get("/api/file/:id", (req, res) => {
  const entry = fileMap.get(req.params.id);
  if (!entry || !fs.existsSync(entry.filePath)) {
    return res.status(404).send("Файл не найден или истёк (15 минут)");
  }
  res.download(entry.filePath, entry.filename, (err) => {
    fileMap.delete(req.params.id);
    try { fs.unlinkSync(entry.filePath); } catch {}
    if (err) console.error("Send error:", err.message);
  });
});

// ── React static build ────────────────────────────────────────────────────────
const clientBuild = path.join(__dirname, "public");
if (fs.existsSync(clientBuild)) {
  app.use(express.static(clientBuild));
  app.get("*", (req, res) => res.sendFile(path.join(clientBuild, "index.html")));
}

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
