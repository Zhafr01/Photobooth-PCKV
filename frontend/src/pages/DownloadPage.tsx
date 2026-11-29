/**
 * DownloadPage — halaman yang dibuka HP saat scan QR Code
 * Menampilkan preview foto & tombol unduh langsung ke galeri HP
 */
import { useEffect, useState, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, CheckCircle, AlertCircle, Loader, Share2 } from "lucide-react";
import { getApiUrl } from "../services/api";

const API_URL = getApiUrl();

export default function DownloadPage() {
  const [params] = useSearchParams();
  const key = params.get("key");
  const itemType = params.get("type") === "photo" ? "photo" : "strip";
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadingMessage, setLoadingMessage] = useState("Menghubungi server Instant Photo...");
  const [hasGif, setHasGif] = useState(false);
  const retryCountRef = useRef(0);

  useEffect(() => {
    if (!key) {
      setStatus("error");
      return;
    }

    let isMounted = true;

    const checkStatus = () => {
      fetch(`${API_URL}/api/download/${key}/info`)
        .then((r) => {
          if (!r.ok) throw new Error(`Status ${r.status}`);
          return r.json() as Promise<{ has_png: boolean; has_gif: boolean }>;
        })
        .then((info) => {
          if (!isMounted) return;
          setHasGif(info.has_gif);
          setStatus("ready");
        })
        .catch(() => {
          if (!isMounted) return;
          if (retryCountRef.current < 6) {
            retryCountRef.current += 1;
            setLoadingMessage(
              `Server sedang bersiap (membangunkan server... ${retryCountRef.current}/6)`
            );
            setTimeout(checkStatus, 3000);
          } else {
            setStatus("error");
          }
        });
    };

    checkStatus();

    return () => {
      isMounted = false;
    };
  }, [key]);

  const [downloading, setDownloading] = useState(false);

  const downloadFile = async (fmt: "png" | "gif") => {
    const url = `${API_URL}/api/download/${key}?fmt=${fmt}`;
    setDownloading(true);

    if (typeof navigator !== "undefined" && navigator.share && navigator.canShare) {
      try {
        const response = await fetch(url);
        if (response.ok) {
          const blob = await response.blob();
          const ext = fmt === "gif" ? "gif" : "png";
          const mime = fmt === "gif" ? "image/gif" : "image/png";
          const prefix = itemType === "photo" ? "instantphoto-photo" : "instantphoto-strip";
          const file = new File([blob], `${prefix}-${Date.now()}.${ext}`, { type: mime });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: "Instant Photo",
            });
            setDownloading(false);
            return;
          }
        }
      } catch (e: any) {
        if (e.name !== "AbortError") {
          console.log("Web Share dismissed, falling back to download link:", e);
        }
      }
    }

    const link = document.createElement("a");
    link.href = url;
    link.download = `instantphoto-${itemType}-${Date.now()}.${fmt}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setDownloading(false);
  };

  return (
    <div className="min-h-screen paper-grid text-[#18181B] flex flex-col items-center justify-center p-4 sm:p-6 gap-5">
      <div className="text-center">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#F59E0B] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] mb-2">
          <span className="text-base font-black tracking-tight text-[#18181B]">Instant Photo</span>
        </div>
        <p className="text-[#52525B] text-sm font-medium">
          {itemType === "photo" ? "Unduh foto kamu langsung ke galeri HP" : "Unduh photostrip & GIF ke galeri HP kamu"}
        </p>
      </div>

      {status === "loading" && (
        <div className="studio-card rounded-2xl p-8 flex flex-col items-center gap-3 text-[#52525B] max-w-sm w-full text-center">
          <Loader size={28} className="animate-spin text-[#1A75D2]" />
          <span className="text-sm font-bold text-[#18181B]">{loadingMessage}</span>
          <p className="text-xs text-[#52525B]">Harap tunggu sebentar...</p>
        </div>
      )}

      {status === "error" && (
        <div className="studio-card rounded-2xl p-6 text-center max-w-sm">
          <AlertCircle size={36} className="text-[#DF2B23] mx-auto mb-3" />
          <p className="text-[#DF2B23] font-extrabold">Foto tidak ditemukan</p>
          <p className="text-[#52525B] text-xs mt-1.5 leading-relaxed font-medium">
            Link mungkin sudah kedaluwarsa atau server baru saja restart.<br />
            Silakan scan ulang QR Code terbaru dari layar komputer Photobooth.
          </p>
        </div>
      )}

      {status === "ready" && (
        <div className="flex flex-col items-center gap-4 w-full max-w-sm">
          <div className="studio-card rounded-2xl p-5 w-full flex flex-col items-center">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#169C5B] border-2 border-[#18181B] text-white text-xs font-bold mb-3">
              <CheckCircle size={15} />
              <span>Foto Siap Disimpan</span>
            </div>

            <div className="relative w-full rounded-xl overflow-hidden border-2 border-[#18181B] bg-[#FBF5E6] mb-3">
              <img
                src={`${API_URL}/api/download/${key}?fmt=png`}
                alt="Photostrip Final"
                className="w-full max-h-[55vh] object-contain mx-auto"
                loading="eager"
              />
            </div>

            <p className="text-[11px] text-[#52525B] text-center mb-4 font-medium">
              <strong>Tip iPhone/Android:</strong> Tekan &amp; tahan gambar di atas, lalu pilih <em>&ldquo;Simpan ke Foto&rdquo;</em> atau tap tombol di bawah.
            </p>

            <button
              onClick={() => downloadFile("png")}
              disabled={downloading}
              className="btn-tactile w-full py-3.5 bg-[#F59E0B] hover:bg-[#EA8C00] disabled:opacity-60 text-[#18181B] rounded-full font-extrabold text-sm flex items-center justify-center gap-2 mb-2.5"
            >
              {downloading ? (
                <>
                  <Loader size={18} className="animate-spin" /> Memproses...
                </>
              ) : (
                <>
                  <Share2 size={18} /> Simpan ke HP / Unduh (PNG)
                </>
              )}
            </button>

            {hasGif && (
              <div className="w-full mt-3 pt-3 border-t-2 border-[#18181B] flex flex-col items-center">
                <div className="w-full rounded-xl overflow-hidden border-2 border-[#18181B] mb-2.5 bg-[#FBF5E6]">
                  <img
                    src={`${API_URL}/api/download/${key}?fmt=gif`}
                    alt="GIF Boomerang"
                    className="w-full max-h-[30vh] object-contain mx-auto"
                  />
                </div>
                <button
                  onClick={() => downloadFile("gif")}
                  disabled={downloading}
                  className="btn-tactile w-full py-3 bg-[#1A75D2] hover:bg-[#155EB0] disabled:opacity-60 text-white rounded-full font-extrabold text-sm flex items-center justify-center gap-2"
                >
                  {downloading ? (
                    <>
                      <Loader size={18} className="animate-spin" /> Memproses...
                    </>
                  ) : (
                    <>
                      <Download size={18} /> Simpan / Unduh GIF
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <p className="text-[11px] text-[#52525B] text-center font-medium">
            File disimpan sementara di server (± 1 jam).<br />
            Instant Photo • Digital Photobooth
          </p>
        </div>
      )}
    </div>
  );
}
