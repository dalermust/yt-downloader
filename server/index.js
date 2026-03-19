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
const DOWNLOADS_DIR = path.join(__dirname, "downloads");
const COOKIES_FILE = path.join(__dirname, "cookies.txt");

if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

// Base yt-dlp args used for every call
function baseArgs() {
  return [
    ...(FFMPEG_DIR ? ["--ffmpeg-location", FFMPEG_DIR] : []),
    ...(fs.existsSync(COOKIES_FILE) ? ["--cookies", COOKIES_FILE] : []),
    "--js-runtimes", "nodejs",
  ];
}

// Upload cookies.txt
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

  proc.stdout.on("data", (data) => (output += data));
  proc.stderr.on("data", (data) => (error += data));

  proc.on("close", (code) => {
    if (code !== 0) {
      return res.status(500).json({ error: error || "Failed to fetch video info" });
    }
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

// Download video
app.post("/api/download", (req, res) => {
  const { url, format_id } = req.body;
  if (!url) return res.status(400).json({ error: "URL is required" });

  const formatArg = format_id
    ? `${format_id}+bestaudio[ext=m4a]/best`
    : "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best";

  const outputTemplate = path.join(DOWNLOADS_DIR, "%(title)s.%(ext)s");
  const args = [
    ...baseArgs(),
    "-f", formatArg,
    "--merge-output-format", "mp4",
    "-o", outputTemplate,
    "--newline",
    url,
  ];

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const proc = spawn(YTDLP, args);
  let filename = "";

  proc.stdout.on("data", (data) => {
    const lines = data.toString().split("\n");
    for (const line of lines) {
      if (!line.trim()) continue;
      const destMatch = line.match(/Destination: (.+)/);
      const mergeMatch = line.match(/Merging formats into "(.+)"/);
      if (destMatch) filename = destMatch[1];
      if (mergeMatch) filename = mergeMatch[1];

      const progressMatch = line.match(/(\d+\.?\d*)%/);
      if (progressMatch) {
        res.write(`data: ${JSON.stringify({ progress: parseFloat(progressMatch[1]), line: line.trim() })}\n\n`);
      } else {
        res.write(`data: ${JSON.stringify({ status: line.trim() })}\n\n`);
      }
    }
  });

  proc.stderr.on("data", (data) => {
    res.write(`data: ${JSON.stringify({ status: data.toString().trim() })}\n\n`);
  });

  proc.on("close", (code) => {
    if (code === 0) {
      const finalFile = filename.replace(/\.f\d+\.mp4$/, ".mp4");
      const basename = path.basename(finalFile);
      res.write(`data: ${JSON.stringify({ done: true, filename: basename })}\n\n`);
    } else {
      res.write(`data: ${JSON.stringify({ error: "Download failed" })}\n\n`);
    }
    res.end();
  });
});

// Serve downloaded file
app.get("/api/file/:filename", (req, res) => {
  const filePath = path.join(DOWNLOADS_DIR, req.params.filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: "File not found" });
  }
  res.download(filePath);
});

// Serve React build in production
const clientBuild = path.join(__dirname, "public");
if (fs.existsSync(clientBuild)) {
  app.use(express.static(clientBuild));
  app.get("*", (req, res) => {
    res.sendFile(path.join(clientBuild, "index.html"));
  });
}

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
