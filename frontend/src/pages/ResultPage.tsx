import { useState, useEffect, useRef, useCallback } from "react";
import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { usePhotobooth } from "../store/photoboothStore";
import {
  Download, Printer, RefreshCw, Edit3, Image, Video,
  Film, QrCode, Smartphone, CheckCircle2, AlertCircle, Copy, Check, Images
} from "lucide-react";
import QRCode from "qrcode";
import gifshot from "gifshot";
import { uploadForQrDownload, uploadPhotosBatchForQrDownload } from "../services/api";

type ResultTab = "photostrip" | "gif" | "video" | "qr";
type QrMode = "strip" | "all";

export default function ResultPage() {
  const { state, dispatch } = usePhotobooth();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<ResultTab>("photostrip");
  const [gifUrl, setGifUrl] = useState<string | null>(state.sessionGifResult);
  const [gifGenerating, setGifGenerating] = useState(false);

  const result = state.photostripResult;
  const photos = state.filteredPhotos.length > 0 ? state.filteredPhotos : state.capturedPhotos;
  const sessionVideo = state.sessionVideoUrl;
  const [qrMode, setQrMode] = useState<QrMode>(() => (result ? "strip" : "all"));
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>("");
  const [uploadStatus, setUploadStatus] = useState<"idle" | "uploading" | "ready" | "error">("idle");
  const [downloadPageUrl, setDownloadPageUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const qrCacheRef = useRef<Record<string, { qr: string; url: string }>>({});
  const isDualStripLayout =
    state.photostripLayout === "strip3" || state.photostripLayout === "strip4";

  const lastGenPhotosRef = useRef<string>("");
  const lastSavedStripRef = useRef<string>("");

  // 0. Auto-save Photostrip to Gallery
  useEffect(() => {
    if (result && lastSavedStripRef.current !== result) {
      lastSavedStripRef.current = result;
      dispatch({
        type: "ADD_GALLERY_ITEM",
        payload: {
          id: `strip-${Date.now()}`,
          thumbnail: result,
          fullImage: result,
          createdAt: new Date().toISOString(),
          filters: state.activeFilters,
          itemType: "strip",
        },
      });
    }
  }, [result, dispatch, state.activeFilters]);

  // 1. Generate GIF Boomerang Animation (Bagian 14.1 PDF) - Always fresh per session
  const sessionKey = photos.map((p, i) => `${i}:${p.slice(0, 36)}`).join("|");
  useEffect(() => {
    if (photos.length > 0 && lastGenPhotosRef.current !== sessionKey) {
      lastGenPhotosRef.current = sessionKey;
      setGifGenerating(true);
      setGifUrl(null);

      // Normalize all photos to same size (480×360) before making GIF
      // This prevents gifshot from failing when photos have different aspect ratios
      const GIF_W = 480, GIF_H = 360;
      const normalizeImage = (b64: string): Promise<string> =>
        new Promise((resolve) => {
          const img = new window.Image();
          const src = b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`;
          img.onload = () => {
            const c = document.createElement("canvas");
            c.width = GIF_W;
            c.height = GIF_H;
            const ctx = c.getContext("2d")!;
            const scale = Math.max(GIF_W / img.width, GIF_H / img.height);
            const sw = GIF_W / scale, sh = GIF_H / scale;
            const sx = (img.width - sw) / 2, sy = (img.height - sh) / 2;
            ctx.drawImage(img, sx, sy, sw, sh, 0, 0, GIF_W, GIF_H);
            resolve(c.toDataURL("image/png"));
          };
          img.onerror = () => resolve(src);
          img.src = src;
        });

      Promise.all(photos.map(normalizeImage))
        .then((normalized) => {
          const seq =
            normalized.length === 1
              ? [normalized[0], normalized[0]]
              : [...normalized, ...[...normalized].reverse().slice(1, -1)];

          gifshot.createGIF(
            {
              images: seq,
              interval: 0.25,
              gifWidth: GIF_W,
              gifHeight: GIF_H,
              numWorkers: 2,
              sampleInterval: 10,
            } as any,
            (obj: { error: boolean; image: string; errorMsg?: string }) => {
              setGifGenerating(false);
              if (!obj.error && obj.image) {
                setGifUrl(obj.image);
                dispatch({ type: "SET_SESSION_GIF", payload: obj.image });
              } else {
                console.warn("GIF generation failed:", obj.errorMsg);
              }
            }
          );
        })
        .catch((e) => {
          console.warn("GIF normalization failed:", e);
          setGifGenerating(false);
        });
    }
  }, [photos, sessionKey, dispatch]);

  // 2. Upload selected media ("strip" = Photostrip + GIF, or "all" = All session photos) → generate 1 QR Code
  const uploadToCloud = useCallback(async (force = false) => {
    const activeMode: QrMode = qrMode === "strip" && result ? "strip" : "all";
    if (activeMode === "strip" && !result) return;
    if (activeMode === "all" && photos.length === 0) return;

    const cacheKey =
      activeMode === "strip"
        ? `strip:${result!.slice(0, 48)}:${gifUrl ? "gif" : "nogif"}`
        : `all:${photos.length}:${photos.map((p) => p.slice(0, 20)).join("|")}`;

    if (!force && qrCacheRef.current[cacheKey]) {
      setDownloadPageUrl(qrCacheRef.current[cacheKey].url);
      setQrCodeDataUrl(qrCacheRef.current[cacheKey].qr);
      setUploadStatus("ready");
      return;
    }

    setUploadStatus("uploading");
    setQrCodeDataUrl("");

    try {
      const targetUrl =
        activeMode === "strip"
          ? (await uploadForQrDownload(result!, "strip", gifUrl)).downloadUrl
          : (await uploadPhotosBatchForQrDownload(photos)).downloadUrl;

      setDownloadPageUrl(targetUrl);

      const qr = await QRCode.toDataURL(targetUrl, {
        margin: 1,
        width: 256,
        color: { dark: "#18181B", light: "#ffffff" },
      });
      qrCacheRef.current[cacheKey] = { qr, url: targetUrl };
      setQrCodeDataUrl(qr);
      setUploadStatus("ready");
    } catch (err) {
      console.error("Upload to backend failed:", err);
      setUploadStatus("error");
    }
  }, [result, gifUrl, photos, qrMode]);

  useEffect(() => {
    uploadToCloud();
  }, [uploadToCloud]);

  const handleDownloadPNG = () => {
    if (!result) return;
    const link = document.createElement("a");
    link.href = `data:image/png;base64,${result}`;
    link.download = `instantphoto-strip-${Date.now()}.png`;
    link.click();
  };

  const handleDownloadGIF = () => {
    if (!gifUrl) return;
    const link = document.createElement("a");
    link.href = gifUrl;
    link.download = `instantphoto-boomerang-${Date.now()}.gif`;
    link.click();
  };

  const handleDownloadVideo = () => {
    if (!sessionVideo) return;
    const link = document.createElement("a");
    link.href = sessionVideo;
    link.download = `instantphoto-video-${Date.now()}.webm`;
    link.click();
  };

  const handlePrint = () => window.print();

  /**
   * Cetak 4R (4×6 inch / 1200×1800 px @ 300 DPI):
   * - Untuk layout strip tipis (`strip3` / `strip4` berasio ~1:3): dicetak 2 strip berdampingan dalam 1 lembar 4R.
   * - Untuk frame grid besar (`singleCard` 1 foto, `grid2x2`, `grid2x2portrait`): dicetak 1 kali mengisi penuh kertas 4R.
   */
  const handlePrint4R = () => {
    if (!result) return;
    const stripDataUrl = `data:image/png;base64,${result}`;
    const img = new window.Image();
    img.onload = () => {
      const SW = img.naturalWidth;
      const SH = img.naturalHeight;
      const shouldDoubleStrip = isDualStripLayout || SW / SH < 0.45;
      const isLandscapeSheet = !shouldDoubleStrip && SW > SH;

      const CW = isLandscapeSheet ? 1800 : 1200;
      const CH = isLandscapeSheet ? 1200 : 1800;

      const canvas = document.createElement("canvas");
      canvas.width = CW;
      canvas.height = CH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, CW, CH);

      if (shouldDoubleStrip) {
        // Strip 3 atau 4 foto: 2 strip berdampingan mengisi penuh kertas 4R (masing-masing 600×1800)
        const colW = Math.floor(CW / 2);
        const scale = Math.min(colW / SW, CH / SH);
        const scaledW = Math.round(SW * scale);
        const scaledH = Math.round(SH * scale);
        const xPad = Math.round((colW - scaledW) / 2);
        const yPad = Math.round((CH - scaledH) / 2);
        ctx.drawImage(img, xPad, yPad, scaledW, scaledH);
        ctx.drawImage(img, colW + xPad, yPad, scaledW, scaledH);
      } else {
        // Kartu 1 Foto / Grid 2x2 / Grid 2x2 Potret: 1 kali mengisi penuh 1 lembar 4R
        const scale = Math.min(CW / SW, CH / SH);
        const scaledW = Math.round(SW * scale);
        const scaledH = Math.round(SH * scale);
        const xPad = Math.round((CW - scaledW) / 2);
        const yPad = Math.round((CH - scaledH) / 2);
        ctx.drawImage(img, xPad, yPad, scaledW, scaledH);
      }

      // CSS Paged Media spec forbids mixing explicit <length> <length> with 'portrait'/'landscape' keywords!
      const pageSizeCss = isLandscapeSheet ? "6in 4in" : "4in 6in";

      const dataUrl = canvas.toDataURL("image/png");
      const win = window.open("", "_blank");
      if (!win) return;
      win.document.write(`<!DOCTYPE html><html><head>
        <title>Cetak 4R – Instant Photo</title>
        <style>
          @page { size: ${pageSizeCss}; margin: 0; }
          * { margin: 0; padding: 0; box-sizing: border-box; }
          html, body {
            background: white;
            width: 100%;
            height: 100%;
            overflow: hidden;
            display: flex;
            align-items: center;
            justify-content: center;
          }
          img {
            width: 100%;
            height: 100%;
            object-fit: contain;
            display: block;
          }
        </style>
      </head><body>
        <img src="${dataUrl}" />
        <script>window.onload = function(){ window.print(); window.onafterprint = function(){ window.close(); }; }<\/script>
      </body></html>`);
      win.document.close();
    };
    img.src = stripDataUrl;
  };

  const handleNewSession = () => {
    dispatch({ type: "RESET" });
    navigate("/");
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="min-h-[calc(100dvh-56px)] paper-grid text-[#18181B] flex flex-col items-center justify-start p-4 sm:p-6 gap-4 sm:gap-5"
    >
      <div className="text-center">
        <h1 className="text-2xl sm:text-3xl font-black text-[#18181B] mb-1">
          Photostrip Siap!
        </h1>
        <p className="text-[#52525B] text-xs sm:text-sm font-medium">Hasil sesi foto Anda siap diunduh, dicetak, atau disimpan ke smartphone</p>
      </div>

      {/* Tabs Output Media (Foto, GIF, Video, QR Code) */}
      <div className="flex flex-wrap gap-1.5 sm:gap-2 justify-center bg-[#FFFDF7] p-1.5 rounded-full border-2 border-[#18181B] shadow-[3px_3px_0_#18181B] w-full max-w-xl">
        <button
          onClick={() => setActiveTab("photostrip")}
          className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-full text-[11px] sm:text-xs font-extrabold transition-all border-2 ${
            activeTab === "photostrip"
              ? "bg-[#F59E0B] text-[#18181B] border-[#18181B] shadow-[2px_2px_0_#18181B]"
              : "border-transparent text-[#52525B] hover:text-[#18181B]"
          }`}
        >
          <Image size={14} /> Photostrip
        </button>

        <button
          onClick={() => setActiveTab("gif")}
          className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-full text-[11px] sm:text-xs font-extrabold transition-all border-2 ${
            activeTab === "gif"
              ? "bg-[#F59E0B] text-[#18181B] border-[#18181B] shadow-[2px_2px_0_#18181B]"
              : "border-transparent text-[#52525B] hover:text-[#18181B]"
          }`}
        >
          <Film size={14} /> GIF
        </button>

        {sessionVideo && (
          <button
            onClick={() => setActiveTab("video")}
            className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-full text-[11px] sm:text-xs font-extrabold transition-all border-2 ${
              activeTab === "video"
                ? "bg-[#F59E0B] text-[#18181B] border-[#18181B] shadow-[2px_2px_0_#18181B]"
                : "border-transparent text-[#52525B] hover:text-[#18181B]"
            }`}
          >
            <Video size={14} /> Video
          </button>
        )}

        <button
          onClick={() => setActiveTab("qr")}
          className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-full text-[11px] sm:text-xs font-extrabold transition-all border-2 ${
            activeTab === "qr"
              ? "bg-[#1A75D2] text-white border-[#18181B] shadow-[2px_2px_0_#18181B]"
              : "border-transparent text-[#52525B] hover:text-[#18181B]"
          }`}
        >
          <QrCode size={14} /> Scan QR (HP)
        </button>
      </div>

      {/* Main Preview Display Card */}
      <div className="studio-card rounded-2xl p-4 sm:p-6 max-w-2xl w-full flex flex-col items-center">
        {activeTab === "photostrip" && (
          <>
            {result ? (
              <img
                src={`data:image/png;base64,${result}`}
                alt="Photostrip Final"
                className="w-full max-h-[70vh] object-contain rounded-xl"
                style={{ imageRendering: "auto" }}
              />
            ) : (
              <p className="text-[#52525B] py-12 text-center text-sm font-medium">Photostrip belum dibuat.</p>
            )}
            <div className="mt-5 w-full flex flex-col sm:flex-row gap-2.5">
              <button
                onClick={handleDownloadPNG}
                className="btn-tactile flex-1 flex items-center justify-center gap-2 py-3 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full font-extrabold text-sm"
              >
                <Download size={18} /> Unduh PNG (300 DPI)
              </button>
              {typeof navigator !== "undefined" && "share" in navigator && result && (
                <button
                  onClick={async () => {
                    try {
                      const blob = await (await fetch(`data:image/png;base64,${result}`)).blob();
                      const file = new File([blob], `instantphoto-strip-${Date.now()}.png`, { type: "image/png" });
                      if (navigator.canShare?.({ files: [file] })) {
                        await navigator.share({ files: [file], title: "Instant Photo Strip" });
                      } else {
                        handleDownloadPNG();
                      }
                    } catch { handleDownloadPNG(); }
                  }}
                  className="btn-tactile flex items-center justify-center gap-2 py-3 px-5 bg-[#1A75D2] hover:bg-[#155EB0] text-white rounded-full font-bold text-sm"
                >
                  <Smartphone size={16} /> Bagikan ke HP
                </button>
              )}
            </div>
          </>
        )}

        {activeTab === "gif" && (
          <>
            {gifGenerating ? (
              <div className="py-20 flex flex-col items-center gap-3 text-[#52525B]">
                <div className="w-8 h-8 border-4 border-[#1A75D2] border-t-transparent rounded-full animate-spin" />
                <p className="text-xs font-bold">Merangkai GIF Boomerang dari kumpulan pose...</p>
              </div>
            ) : gifUrl ? (
              <img src={gifUrl} alt="GIF Boomerang" className="w-full rounded-xl border-2 border-[#18181B]" />
            ) : (
              <p className="text-[#52525B] py-12 text-center text-sm font-medium">Tidak dapat membuat GIF.</p>
            )}
            <button
              onClick={handleDownloadGIF}
              disabled={!gifUrl}
              className="btn-tactile mt-5 w-full flex items-center justify-center gap-2 py-3 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full font-extrabold text-sm disabled:opacity-40"
            >
              <Download size={18} /> Unduh Animasi GIF
            </button>
          </>
        )}

        {activeTab === "video" && sessionVideo && (
          <>
            <video
              src={sessionVideo}
              controls
              autoPlay
              loop
              className="w-full rounded-xl bg-black border-2 border-[#18181B] max-h-[50vh]"
            />
            <button
              onClick={handleDownloadVideo}
              className="btn-tactile mt-5 w-full flex items-center justify-center gap-2 py-3 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full font-extrabold text-sm"
            >
              <Download size={18} /> Unduh Video Sesi (WebM)
            </button>
          </>
        )}

        {activeTab === "qr" && (
          <div className="flex flex-col items-center text-center py-2 max-w-sm w-full mx-auto">
            {/* Target selector: Photostrip vs All Session Photos */}
            {photos.length > 0 && result && (
              <div className="flex flex-wrap justify-center gap-2 mb-4 w-full">
                <button
                  onClick={() => setQrMode("strip")}
                  className={`btn-tactile-sm px-4 py-2 rounded-full text-xs font-extrabold ${
                    qrMode === "strip"
                      ? "bg-[#F59E0B] text-[#18181B]"
                      : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                  }`}
                >
                  Photostrip
                </button>
                <button
                  onClick={() => setQrMode("all")}
                  className={`btn-tactile-sm flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-extrabold ${
                    qrMode === "all"
                      ? "bg-[#F59E0B] text-[#18181B]"
                      : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                  }`}
                >
                  <Images size={13} /> Semua Foto ({photos.length})
                </button>
              </div>
            )}

            {uploadStatus === "uploading" && (
              <div className="py-12 flex flex-col items-center gap-3">
                <div className="w-10 h-10 border-4 border-[#1A75D2] border-t-transparent rounded-full animate-spin" />
                <p className="text-sm font-extrabold text-[#18181B]">Menghubungkan ke Server Cloud...</p>
                <p className="text-xs text-[#52525B]">
                  {qrMode === "all" && photos.length > 1
                    ? `Mengunggah semua ${photos.length} foto untuk smartphone Anda`
                    : "Mempersiapkan link unduh foto untuk smartphone Anda"}
                </p>
              </div>
            )}

            {uploadStatus === "error" && (
              <div className="py-8 flex flex-col items-center gap-3 w-full">
                <div className="w-12 h-12 bg-[#DF2B23]/15 border-2 border-[#18181B] text-[#DF2B23] rounded-2xl flex items-center justify-center">
                  <AlertCircle size={28} />
                </div>
                <p className="text-sm font-extrabold text-[#18181B]">Gagal Mengunggah ke Server Transfer</p>
                <p className="text-xs text-[#52525B] leading-relaxed max-w-xs">
                  Server cloud sedang bersiap atau koneksi terputus. Silakan klik tombol di bawah untuk mencoba kembali.
                </p>
                <button
                  onClick={() => uploadToCloud(true)}
                  className="btn-tactile-sm mt-2 px-5 py-2.5 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-xs font-extrabold flex items-center gap-2"
                >
                  <RefreshCw size={14} /> Coba Unggah Lagi
                </button>
              </div>
            )}

            {uploadStatus === "ready" && (
              <>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#169C5B] border-2 border-[#18181B] text-white rounded-full text-xs font-bold mb-3 shadow-[2px_2px_0_#18181B]">
                  <CheckCircle2 size={14} /> Siap Discan (
                  {qrMode === "strip" && result ? "Photostrip" : `Semua Foto • ${photos.length} Foto`})
                </div>

                {qrMode === "all" && photos.length > 0 && (
                  <div className="grid grid-cols-4 gap-1.5 w-full max-w-[240px] mb-3">
                    {photos.slice(0, 4).map((p, idx) => (
                      <img
                        key={idx}
                        src={p.startsWith("data:") ? p : `data:image/png;base64,${p}`}
                        alt={`Foto ${idx + 1}`}
                        className="w-full aspect-[4/3] object-cover rounded-lg border-2 border-[#18181B]"
                      />
                    ))}
                  </div>
                )}

                <div className="p-3 bg-white rounded-2xl border-2 border-[#18181B] shadow-[4px_4px_0_#18181B] mb-3">
                  {qrCodeDataUrl ? (
                    <img src={qrCodeDataUrl} alt="QR Code" className="w-52 h-52 rounded-lg" />
                  ) : (
                    <p className="text-xs text-[#52525B]">Membuat QR...</p>
                  )}
                </div>

                <p className="text-xs font-extrabold text-[#18181B] flex items-center gap-1.5 mb-1">
                  <Smartphone size={16} className="text-[#1A75D2]" /> Buka Kamera HP Anda
                </p>
                <p className="text-[11px] text-[#52525B] font-medium max-w-xs mb-3">
                  Arahkan kamera HP ke QR Code di atas. Ketuk link yang muncul untuk membuka dan menyimpan foto ke galeri smartphone.
                </p>

                {downloadPageUrl && (
                  <div className="flex items-center gap-2 bg-[#FBF5E6] border-2 border-[#18181B] rounded-xl px-3 py-1.5 max-w-xs w-full text-left">
                    <span className="text-[10px] text-[#52525B] font-mono-tech truncate flex-1">{downloadPageUrl}</span>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(downloadPageUrl);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                      className="text-[10px] text-[#1A75D2] font-extrabold hover:underline flex items-center gap-1 flex-shrink-0"
                    >
                      {copied ? (
                        <>
                          <Check size={11} className="text-[#169C5B]" /> Tersalin!
                        </>
                      ) : (
                        <>
                          <Copy size={11} /> Salin Link
                        </>
                      )}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Action Footer Buttons (Cetak, Edit Ulang, Sesi Baru) */}
      <div className="flex flex-wrap gap-2.5 justify-center">
        <button
          onClick={handlePrint}
          className="btn-tactile-sm flex items-center gap-2 px-5 py-2.5 bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] rounded-full text-xs font-bold"
        >
          <Printer size={16} /> Cetak Langsung (Print)
        </button>

        {result && (
          <button
            onClick={handlePrint4R}
            className="btn-tactile-sm flex items-center gap-2 px-5 py-2.5 bg-[#169C5B] hover:bg-[#117A47] text-white rounded-full text-xs font-bold"
          >
            <Printer size={16} /> {isDualStripLayout ? "Cetak 4R (2 Strip)" : "Cetak 4R (1 Lembar)"}
          </button>
        )}

        <button
          onClick={() => navigate("/photostrip")}
          className="btn-tactile-sm flex items-center gap-2 px-5 py-2.5 bg-[#1A75D2] hover:bg-[#155EB0] text-white rounded-full text-xs font-bold"
        >
          <Edit3 size={16} /> Edit Posisi &amp; Frame
        </button>

        <button
          onClick={() => navigate("/gallery")}
          className="btn-tactile-sm flex items-center gap-2 px-5 py-2.5 bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] rounded-full text-xs font-bold"
        >
          <Image size={16} className="text-[#169C5B]" /> Buka Galeri Sesi
        </button>

        <button
          onClick={handleNewSession}
          className="btn-tactile-sm flex items-center gap-2 px-5 py-2.5 bg-[#F7E9C6] hover:bg-[#F59E0B] text-[#18181B] rounded-full text-xs font-bold"
        >
          <RefreshCw size={16} /> Sesi Baru
        </button>
      </div>

      {/* Print Styles for 2x6 and 4x6 Photo Paper */}
      <style>{`
        @media print {
          @page {
            size: auto;
            margin: 0mm;
          }
          nav, button, .no-print {
            display: none !important;
          }
          body {
            background: white !important;
          }
        }
      `}</style>
    </motion.div>
  );
}
