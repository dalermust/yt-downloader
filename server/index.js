const express = require("express");
const cors = require("cors");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const app = express();
app.use(cors());
app.use(express.json());

const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
const FFMPEG_DIR = process.env.FFMPEG_DIR || "";
const COOKIES_FILE = path.join(__dirname, "cookies.txt");

// Base yt-dlp args
function baseArgs() {
  return [
    ...(FFMPEG_DIR ? ["--ffmpeg-location", FFMPEG_DIR] : []),
    ...(fs.existsSync(COOKIES_FILE) ? ["--cookies", COOKIES_FILE] : []),
    "--js-runtimes", "node",
    "--extractor-args", "youtube:player_client=android_vr,tv_embedded,web",
    "--no-check-certificate",
  ];
}

// Cookies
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

// Get available formats
app.post("/api/formats", (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: "URL is required" });

  const args = [...baseArgs(), "-j", url];
  const proc = spawn(YTDLP, args);
  let output = "";
  let error = "";

  proc.stdout.on("data", (d) => (output += d));
  proc.stderr.on("data", (d) => (error += d));

  proc.on("close", (code) => {
    if (code !== 0) return res.status(500).json({ error: error || "Failed to fetch video info" });
    try {
      const info = JSON.parse(output);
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

      res.json({
        title: info.title,
        thumbnail: info.thumbnail,
        duration: info.duration_string,
        formats: unique,
      });
    } catch (e) {
      res.status(500).json({ error: "Failed to parse video info" });
    }
  });
});

// Direct stream — pipes yt-dlp output straight to the browser (no server storage)
app.get("/api/stream", (req, res) => {
  const { url, format_id, title } = req.query;
  if (!url || !format_id) return res.status(400).send("Missing params");

  const safeName = (title || "video")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
    .trim()
    .slice(0, 120) || "video";

  const encoded = encodeURIComponent(`${safeName}.mp4`);
  res.setHeader("Content-Type", "video/mp4");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encoded}`);
  res.setHeader("Transfer-Encoding", "chunked");

  const args = [
    ...baseArgs(),
    "-f", `${format_id}+bestaudio[ext=m4a]/bestaudio`,
    "--merge-output-format", "mp4",
    "-o", "-",   // pipe to stdout
    url,
  ];

  console.log("Streaming:", url, "format:", format_id);
  const proc = spawn(YTDLP, args);

  proc.stdout.pipe(res);

  proc.stderr.on("data", (d) => console.error("[yt-dlp]", d.toString().trim()));

  proc.on("error", (err) => {
    console.error("Process error:", err);
    if (!res.headersSent) res.status(500).send("Process error");
    else res.end();
  });

  proc.on("close", (code) => {
    console.log("yt-dlp exited with code", code);
    if (!res.writableEnded) res.end();
  });

  req.on("close", () => {
    console.log("Client disconnected, killing yt-dlp");
    proc.kill("SIGTERM");
  });
});

// Serve React build in production
const clientBuild = path.join(__dirname, "public");
if (fs.existsSync(clientBuild)) {
  app.use(express.static(clientBuild));
  app.get("*", (req, res) => res.sendFile(path.join(clientBuild, "index.html")));
}

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
