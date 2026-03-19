import React, { useState, useEffect, useRef } from "react";
import "./App.css";

function App() {
  const [url, setUrl] = useState("");
  const [videoInfo, setVideoInfo] = useState(null);
  const [selectedFormat, setSelectedFormat] = useState("");
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState("");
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
    await fetch("/api/cookies", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: await file.text(),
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
    setProgress(0);
    setStatusText("");

    try {
      const res = await fetch("/api/formats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (data.error) setError(data.error);
      else {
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
    setProgress(0);
    setStatusText("Начинаю...");
    setError("");

    fetch("/api/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, format_id: selectedFormat, title: videoInfo?.title }),
    }).then((res) => {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";

      const read = () => reader.read().then(({ done, value }) => {
        if (done) { setDownloading(false); return; }
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop();

        for (const part of parts) {
          if (!part.startsWith("data: ")) continue;
          try {
            const d = JSON.parse(part.slice(6));
            if (d.progress !== undefined) setProgress(d.progress);
            if (d.status) setStatusText(d.status.slice(0, 80));
            if (d.error) { setError(d.error); setDownloading(false); }
            if (d.done && d.id) {
              setProgress(100);
              setStatusText("Готово! Сохраняю файл...");
              // Trigger browser download automatically
              const a = document.createElement("a");
              a.href = `/api/file/${d.id}`;
              a.download = d.filename || "video.mp4";
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(() => {
                setDownloading(false);
                setStatusText("Файл сохранён ✓");
              }, 2000);
            }
          } catch {}
        }
        read();
      });
      read();
    }).catch(() => {
      setError("Ошибка соединения");
      setDownloading(false);
    });
  };

  const formatSize = (bytes) => {
    if (!bytes) return "";
    const mb = bytes / 1024 / 1024;
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(0)} MB`;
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
          onKeyDown={(e) => e.key === "Enter" && fetchFormats()}
          disabled={loading || downloading}
        />
        <button onClick={fetchFormats} disabled={loading || downloading || !url.trim()}>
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
                  disabled={downloading}
                >
                  {f.height}p{f.fps > 30 ? ` ${f.fps}fps` : ""}
                  {f.filesize && <span className="size">{formatSize(f.filesize)}</span>}
                </button>
              ))}
            </div>
          </div>

          <button className="download-btn" onClick={startDownload} disabled={downloading}>
            {downloading ? "Скачивается..." : "⬇ Скачать MP4"}
          </button>

          {(downloading || statusText) && (
            <div className="progress-area">
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${progress}%` }} />
              </div>
              <div className="progress-text">
                {progress > 0 && `${progress.toFixed(1)}% — `}{statusText}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default App;
