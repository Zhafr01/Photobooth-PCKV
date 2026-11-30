/**
 * DownloadPage — halaman yang dibuka HP saat scan QR Code
 * Mendukung mode tunggal (Photostrip / 1 Foto + GIF) maupun mode batch ("Semua Foto").
 */
import { useEffect, useState, useRef, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, CheckCircle, AlertCircle, Loader, Share2, FolderArchive, Images } from "lucide-react";
import { getApiUrl } from "../services/api";
import { buildZipBlob } from "../utils/zipUtils";

const API_URL = getApiUrl();

export default function DownloadPage() {
  const [params] = useSearchParams();
  const singleKey = params.get("key");
  const keysParam = params.get("keys");
  const itemType = params.get("type") || "strip";

  const targetKeys = useMemo(() => {
    if (keysParam && keysParam.trim() !== "") {
      return keysParam
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
    }
    if (singleKey && singleKey.trim() !== "") {
      return [singleKey.trim()];
    }
    return [];
  }, [singleKey, keysParam]);

  const isBatch = targetKeys.length > 1 || itemType === "photos";

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadingMessage, setLoadingMessage] = useState("Menghubungi server Instant Photo...");
  const [hasGif, setHasGif] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [zipping, setZipping] = useState(false);
  const retryCountRef = useRef(0);

  useEffect(() => {
    if (targetKeys.length === 0) {
      setStatus("error");
      return;
    }

    let isMounted = true;
    retryCountRef.current = 0;

    const checkStatus = () => {
      Promise.all(
        targetKeys.map(async (k) => {
          const r = await fetch(`${API_URL}/api/download/${k}/info`);
          if (!r.ok) throw new Error(`Status ${r.status}`);
          return r.json() as Promise<{ has_png: boolean; has_gif: boolean }>;
        })
      )
        .then((infos) => {
          if (!isMounted) return;
          setHasGif(!isBatch && Boolean(infos[0]?.has_gif));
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
  }, [targetKeys, isBatch]);

  const triggerLinkDownload = (href: string, filename: string) => {
    const link = document.createElement("a");
    link.href = href;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadSingleFile = async (keyVal: string, fmt: "png" | "gif", idx?: number) => {
    const url = `${API_URL}/api/download/${keyVal}?fmt=${fmt}`;
    setDownloading(true);
    const labelIdx = typeof idx === "number" ? `-foto-${idx + 1}` : "";
    const prefix = itemType === "strip" ? "instantphoto-strip" : `instantphoto${labelIdx || "-photo"}`;

    if (typeof navigator !== "undefined" && navigator.share && navigator.canShare) {
      try {
        const response = await fetch(url);
        if (response.ok) {
          const blob = await response.blob();
          const ext = fmt === "gif" ? "gif" : "png";
          const mime = fmt === "gif" ? "image/gif" : "image/png";
          const file = new File([blob], `${prefix}-${Date.now()}.${ext}`, { type: mime });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: "Instant Photo" });
            setDownloading(false);
            return;
          }
        }
      } catch (e: any) {
        if (e?.name !== "AbortError") {
          console.log("Web Share dismissed, falling back to link download:", e);
        }
      }
    }

    triggerLinkDownload(url, `${prefix}-${Date.now()}.${fmt}`);
    setDownloading(false);
  };

  const downloadAllPhotos = async () => {
    if (targetKeys.length === 0) return;
    setDownloading(true);

    try {
      const blobs = await Promise.all(
        targetKeys.map(async (k) => {
          const res = await fetch(`${API_URL}/api/download/${k}?fmt=png`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.blob();
        })
      );

      const files = blobs.map(
        (blob, idx) =>
          new File([blob], `instantphoto-foto-${idx + 1}.png`, { type: blob.type || "image/png" })
      );

      // Native mobile share saves all photos straight to Camera Roll / Gallery in 1 tap
      if (typeof navigator !== "undefined" && navigator.share && navigator.canShare?.({ files })) {
        try {
          await navigator.share({ files, title: `Instant Photo (${files.length} Foto)` });
          setDownloading(false);
          return;
        } catch (e: any) {
          if (e?.name === "AbortError") {
            setDownloading(false);
            return;
          }
        }
      }

      // Desktop / browser without multi-file share → trigger sequential downloads via object URLs
      for (let i = 0; i < blobs.length; i++) {
        const objUrl = URL.createObjectURL(blobs[i]);
        triggerLinkDownload(objUrl, `instantphoto-foto-${i + 1}.png`);
        setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
        if (i < blobs.length - 1) {
          await new Promise((r) => setTimeout(r, 320));
        }
      }
    } catch (err) {
      console.error("Failed batch download:", err);
      targetKeys.forEach((k, i) => {
        setTimeout(() => {
          triggerLinkDownload(`${API_URL}/api/download/${k}?fmt=png`, `instantphoto-foto-${i + 1}.png`);
        }, i * 350);
      });
    } finally {
      setDownloading(false);
    }
  };

  const downloadAllAsZip = async () => {
    if (targetKeys.length === 0) return;
    setZipping(true);
    try {
      const entries = await Promise.all(
        targetKeys.map(async (k, idx) => {
          const res = await fetch(`${API_URL}/api/download/${k}?fmt=png`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = await res.arrayBuffer();
          return {
            name: `instantphoto-foto-${idx + 1}.png`,
            data: new Uint8Array(buf),
          };
        })
      );
      const zipBlob = buildZipBlob(entries);
      const zipUrl = URL.createObjectURL(zipBlob);
      triggerLinkDownload(zipUrl, `instantphoto-semua-foto-${Date.now()}.zip`);
      setTimeout(() => URL.revokeObjectURL(zipUrl), 5000);
    } catch (err) {
      console.error("ZIP packaging failed:", err);
    } finally {
      setZipping(false);
    }
  };

  return (
    <div className="min-h-screen paper-grid text-[#18181B] flex flex-col items-center justify-center p-4 sm:p-6 gap-5">
      <div className="text-center">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#F59E0B] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] mb-2">
          <span className="text-base font-black tracking-tight text-[#18181B]">Instant Photo</span>
        </div>
        <p className="text-[#52525B] text-sm font-medium">
          {isBatch
            ? `Unduh semua ${targetKeys.length} foto sesi kamu ke galeri HP`
            : itemType === "photo"
            ? "Unduh foto kamu langsung ke galeri HP"
            : "Unduh photostrip & GIF ke galeri HP kamu"}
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

      {status === "ready" && isBatch && (
        <div className="flex flex-col items-center gap-4 w-full max-w-md">
          <div className="studio-card rounded-2xl p-5 w-full flex flex-col items-center">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#169C5B] border-2 border-[#18181B] text-white text-xs font-bold mb-3">
              <Images size={15} />
              <span>{targetKeys.length} Foto Siap Disimpan</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 w-full mb-3.5">
              {targetKeys.map((k, idx) => (
                <div
                  key={k}
                  className="relative rounded-xl overflow-hidden border-2 border-[#18181B] bg-[#FBF5E6] group"
                >
                  <img
                    src={`${API_URL}/api/download/${k}?fmt=png`}
                    alt={`Foto ${idx + 1}`}
                    className="w-full aspect-[4/3] object-cover block"
                    loading="eager"
                  />
                  <div className="flex items-center justify-between px-2 py-1 bg-[#FFFDF7] border-t border-[#18181B]">
                    <span className="text-[11px] font-extrabold text-[#18181B]">Foto {idx + 1}</span>
                    <button
                      type="button"
                      onClick={() => downloadSingleFile(k, "png", idx)}
                      className="text-[11px] font-bold text-[#1A75D2] hover:underline flex items-center gap-0.5"
                      title={`Unduh Foto ${idx + 1}`}
                    >
                      <Download size={12} /> Simpan
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <p className="text-[11px] text-[#52525B] text-center mb-3.5 font-medium leading-relaxed">
              Ketuk tombol utama di bawah untuk menyimpan <strong>semua {targetKeys.length} foto</strong> sekaligus ke galeri HP, atau unduh sebagai arsip <strong>.ZIP</strong>.
            </p>

            <button
              onClick={downloadAllPhotos}
              disabled={downloading || zipping}
              className="btn-tactile w-full py-3.5 bg-[#F59E0B] hover:bg-[#EA8C00] disabled:opacity-60 text-[#18181B] rounded-full font-extrabold text-sm flex items-center justify-center gap-2 mb-2.5"
            >
              {downloading ? (
                <>
                  <Loader size={18} className="animate-spin" /> Memproses {targetKeys.length} Foto...
                </>
              ) : (
                <>
                  <Share2 size={18} /> Simpan Semua ({targetKeys.length} Foto)
                </>
              )}
            </button>

            <button
              onClick={downloadAllAsZip}
              disabled={downloading || zipping}
              className="btn-tactile-sm w-full py-2.5 bg-[#FFFDF7] hover:bg-[#F7E9C6] disabled:opacity-60 text-[#18181B] rounded-full font-bold text-xs flex items-center justify-center gap-1.5"
            >
              {zipping ? (
                <>
                  <Loader size={15} className="animate-spin" /> Mengemas File ZIP...
                </>
              ) : (
                <>
                  <FolderArchive size={15} className="text-[#1A75D2]" /> Unduh Paket .ZIP ({targetKeys.length} Foto)
                </>
              )}
            </button>
          </div>

          <p className="text-[11px] text-[#52525B] text-center font-medium">
            File disimpan sementara di server (± 1 jam).<br />
            Instant Photo • Digital Photobooth
          </p>
        </div>
      )}

      {status === "ready" && !isBatch && targetKeys[0] && (
        <div className="flex flex-col items-center gap-4 w-full max-w-sm">
          <div className="studio-card rounded-2xl p-5 w-full flex flex-col items-center">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#169C5B] border-2 border-[#18181B] text-white text-xs font-bold mb-3">
              <CheckCircle size={15} />
              <span>Foto Siap Disimpan</span>
            </div>

            <div className="relative w-full rounded-xl overflow-hidden border-2 border-[#18181B] bg-[#FBF5E6] mb-3">
              <img
                src={`${API_URL}/api/download/${targetKeys[0]}?fmt=png`}
                alt="Photostrip Final"
                className="w-full max-h-[55vh] object-contain mx-auto"
                loading="eager"
              />
            </div>

            <p className="text-[11px] text-[#52525B] text-center mb-4 font-medium">
              <strong>Tip iPhone/Android:</strong> Tekan &amp; tahan gambar di atas, lalu pilih <em>&ldquo;Simpan ke Foto&rdquo;</em> atau tap tombol di bawah.
            </p>

            <button
              onClick={() => downloadSingleFile(targetKeys[0], "png")}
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
                    src={`${API_URL}/api/download/${targetKeys[0]}?fmt=gif`}
                    alt="GIF Boomerang"
                    className="w-full max-h-[30vh] object-contain mx-auto"
                  />
                </div>
                <button
                  onClick={() => downloadSingleFile(targetKeys[0], "gif")}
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
