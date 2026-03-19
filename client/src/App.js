import React, { useState, useEffect, useRef } from "react";
import "./App.css";

function App() {
  const [url, setUrl] = useState("");
  const [videoInfo, setVideoInfo] = useState(null);
  const [selectedFormat, setSelectedFormat] = useState("");
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const [hasCookies, setHasCookies] = useState(false);
  const cookiesRef = useRef(null);

  useEffect(() => {
    fetch("/api/cookies/status")
      .then((r) => r.json())
      .then((d) => setHasCookies(d.hasCookies))
      .catch(() => {});
  }, []);

  const uploadCookies = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    await fetch("/api/cookies", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: text,
    });
    setHasCookies(true);
  };

  const removeCookies = async () => {
    await fetch("/api/cookies", { method: "DELETE" });
    setHasCookies(false);
  };

  const fetchFormats = async () => {
    if (!url.trim()) return;
    setLoading(true);
    setError("");
    setVideoInfo(null);

    try {
      const res = await fetch("/api/formats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        setVideoInfo(data);
        if (data.formats.length > 0) setSelectedFormat(data.formats[0].format_id);
      }
    } catch {
      setError("Не удалось подключиться к серверу");
    }
    setLoading(false);
  };

  const startDownload = () => {
    if (!selectedFormat || !url) return;
    setDownloading(true);
    setError("");

    const params = new URLSearchParams({
      url,
      format_id: selectedFormat,
      title: videoInfo?.title || "video",
    });

    // Create a hidden anchor and click it — browser handles the download natively
    const a = document.createElement("a");
    a.href = `/api/stream?${params.toString()}`;
    a.download = `${videoInfo?.title || "video"}.mp4`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    // Re-enable button after a short delay (browser starts download)
    setTimeout(() => setDownloading(false), 3000);
  };

  const formatSize = (bytes) => {
    if (!bytes) return "";
    const mb = bytes / 1024 / 1024;
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(0)} MB`;
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") fetchFormats();
  };

  return (
    <div className="app">
      <h1>YT Downloader</h1>

      <div className="cookies-bar">
        {hasCookies ? (
          <>
            <span className="cookies-ok">✓ Куки загружены</span>
            <button className="cookies-remove" onClick={removeCookies}>Удалить</button>
          </>
        ) : (
          <>
            <span className="cookies-hint">Для обхода блокировки YouTube загрузи куки</span>
            <button className="cookies-upload" onClick={() => cookiesRef.current.click()}>
              Загрузить cookies.txt
            </button>
            <input ref={cookiesRef} type="file" accept=".txt" style={{ display: "none" }} onChange={uploadCookies} />
          </>
        )}
      </div>

      <div className="input-row">
        <input
          type="text"
          placeholder="Вставь ссылку на видео..."
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={loading}
        />
        <button onClick={fetchFormats} disabled={loading || !url.trim()}>
          {loading ? "Загрузка..." : "Найти"}
        </button>
      </div>

      {error && <div className="error">{error}</div>}

      {videoInfo && (
        <div className="video-info">
          <div className="video-preview">
            <img src={videoInfo.thumbnail} alt="thumbnail" />
            <div className="video-meta">
              <h2>{videoInfo.title}</h2>
              <span className="duration">{videoInfo.duration}</span>
            </div>
          </div>

          <div className="format-select">
            <label>Разрешение:</label>
            <div className="format-options">
              {videoInfo.formats.map((f) => (
                <button
                  key={f.format_id}
                  className={`format-btn ${selectedFormat === f.format_id ? "active" : ""}`}
                  onClick={() => setSelectedFormat(f.format_id)}
                >
                  {f.height}p{f.fps > 30 ? ` ${f.fps}fps` : ""}
                  {f.filesize && <span className="size">{formatSize(f.filesize)}</span>}
                </button>
              ))}
            </div>
          </div>

          <button className="download-btn" onClick={startDownload} disabled={downloading}>
            {downloading ? "⏳ Начинаю скачивание..." : "⬇ Скачать MP4"}
          </button>

          <p className="download-hint">
            После нажатия браузер начнёт скачивать файл напрямую — прогресс виден внизу браузера
          </p>
        </div>
      )}
    </div>
  );
}

export default App;
