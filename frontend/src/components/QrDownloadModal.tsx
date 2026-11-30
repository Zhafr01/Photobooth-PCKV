import { useEffect, useState, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import QRCode from "qrcode";
import {
  QrCode, X, Smartphone, RefreshCw, AlertCircle, CheckCircle2, Copy, Check, Loader2
} from "lucide-react";
import { uploadForQrDownload, uploadPhotosBatchForQrDownload } from "../services/api";

export interface QrPhotoItem {
  id: string;
  label: string;
  image?: string; // raw base64 or data URI
  images?: string[]; // batch photos
  kind?: "photo" | "strip" | "photos";
  gif?: string | null;
}

interface QrDownloadModalProps {
  open: boolean;
  onClose: () => void;
  items: QrPhotoItem[];
  initialIndex?: number;
  title?: string;
}

interface CachedQrEntry {
  qrDataUrl: string;
  downloadUrl: string;
}

export default function QrDownloadModal({
  open,
  onClose,
  items,
  initialIndex = 0,
  title = "Unduh Foto ke HP (Scan QR)",
}: QrDownloadModalProps) {
  const [selectedIndex, setSelectedIndex] = useState(initialIndex);
  const [status, setStatus] = useState<"idle" | "uploading" | "ready" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [copied, setCopied] = useState(false);

  const cacheRef = useRef<Record<string, CachedQrEntry>>({});

  useEffect(() => {
    if (open) {
      setSelectedIndex(Math.min(initialIndex, Math.max(0, items.length - 1)));
      setCopied(false);
    }
  }, [open, initialIndex, items.length]);

  const currentItem = items[selectedIndex];

  const generateQrForItem = useCallback(async (item: QrPhotoItem | undefined, forceRefresh = false) => {
    if (!item) return;
    const isBatchItem = Boolean(item.images && item.images.length > 0);
    const cacheSig = isBatchItem
      ? `${item.images!.length}:${item.images![0]?.slice(0, 24)}:${item.images![item.images!.length - 1]?.slice(0, 24)}`
      : (item.image ?? "").slice(0, 48);
    const cacheKey = `${item.id}:${cacheSig}:${item.kind ?? "photo"}`;

    if (!forceRefresh && cacheRef.current[cacheKey]) {
      setQrDataUrl(cacheRef.current[cacheKey].qrDataUrl);
      setDownloadUrl(cacheRef.current[cacheKey].downloadUrl);
      setStatus("ready");
      return;
    }

    setStatus("uploading");
    setErrorMsg("");
    setQrDataUrl("");
    setDownloadUrl("");

    try {
      const targetUrl = isBatchItem
        ? (await uploadPhotosBatchForQrDownload(item.images!)).downloadUrl
        : (await uploadForQrDownload(item.image || "", item.kind === "strip" ? "strip" : "photo", item.gif)).downloadUrl;
      const qr = await QRCode.toDataURL(targetUrl, {
        margin: 1,
        width: 260,
        color: { dark: "#18181B", light: "#FFFFFF" },
      });
      cacheRef.current[cacheKey] = { qrDataUrl: qr, downloadUrl: targetUrl };
      setQrDataUrl(qr);
      setDownloadUrl(targetUrl);
      setStatus("ready");
    } catch (err: any) {
      console.error("QR upload failed:", err);
      setErrorMsg(err?.message || "Gagal mengunggah foto ke server transfer");
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    if (!open || !currentItem) return;
    generateQrForItem(currentItem);
  }, [open, currentItem, generateQrForItem]);

  if (!open || items.length === 0) return null;

  const toSrc = (raw: string) => (raw.startsWith("data:") ? raw : `data:image/png;base64,${raw}`);
  const batchImgs = currentItem?.images && currentItem.images.length > 0 ? currentItem.images : null;
  const previewSrc = currentItem?.image ? toSrc(currentItem.image) : batchImgs ? toSrc(batchImgs[0]) : "";

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.94, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.94, opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="studio-card rounded-2xl max-w-md w-full p-5 sm:p-6 relative max-h-[90vh] overflow-y-auto text-[#18181B]"
        >
          <button
            onClick={onClose}
            className="btn-tactile-sm absolute top-4 right-4 text-[#18181B] p-1.5 rounded-full bg-[#F7E9C6]"
            title="Tutup"
          >
            <X size={16} />
          </button>

          <div className="flex items-center gap-2 mb-1 text-[#1A75D2] font-mono-tech font-bold text-[11px] uppercase tracking-wider">
            <QrCode size={14} /> Instant Photo Wireless Transfer
          </div>
          <h3 className="text-lg font-extrabold text-[#18181B] mb-3 pr-8">{title}</h3>

          {items.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-2 mb-3">
              {items.map((it, idx) => {
                const thumbRaw = it.image || it.images?.[0] || "";
                const thumbSrc = toSrc(thumbRaw);
                const active = idx === selectedIndex;
                return (
                  <button
                    key={it.id}
                    onClick={() => setSelectedIndex(idx)}
                    className={`btn-tactile-sm flex items-center gap-2 px-2.5 py-1.5 rounded-full text-xs font-bold flex-shrink-0 ${
                      active
                        ? "bg-[#F59E0B] text-[#18181B]"
                        : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                    }`}
                  >
                    <img src={thumbSrc} alt={it.label} className="w-6 h-6 rounded-full object-cover border border-[#18181B]" />
                    <span>{it.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="bg-[#FBF5E6] border-2 border-[#18181B] rounded-xl p-4 flex flex-col items-center text-center">
            {status === "uploading" && (
              <div className="py-10 flex flex-col items-center gap-3">
                <Loader2 size={32} className="animate-spin text-[#1A75D2]" />
                <p className="text-sm font-extrabold text-[#18181B]">Menyiapkan QR Code...</p>
                <p className="text-xs text-[#52525B] max-w-xs">
                  Mengunggah {currentItem?.label} ke server cloud. Jika server baru bangun, proses ini bisa memakan ±10–25 detik.
                </p>
              </div>
            )}

            {status === "error" && (
              <div className="py-6 flex flex-col items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-[#DF2B23]/15 border-2 border-[#18181B] text-[#DF2B23] flex items-center justify-center">
                  <AlertCircle size={24} />
                </div>
                <p className="text-sm font-extrabold text-[#18181B]">Gagal Mengunggah Foto</p>
                <p className="text-xs text-[#52525B] max-w-xs">{errorMsg}</p>
                <button
                  onClick={() => generateQrForItem(currentItem, true)}
                  className="btn-tactile-sm px-4 py-2 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-xs font-extrabold flex items-center gap-1.5"
                >
                  <RefreshCw size={13} /> Coba Lagi
                </button>
              </div>
            )}

            {status === "ready" && (
              <>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#169C5B] border-2 border-[#18181B] text-white rounded-full text-[11px] font-mono-tech font-bold mb-3">
                  <CheckCircle2 size={13} />
                  <span>SIAP SCAN • {currentItem?.label}</span>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 mb-3 w-full">
                  {batchImgs && batchImgs.length > 1 ? (
                    <div className="grid grid-cols-2 gap-1.5 w-28 sm:w-32">
                      {batchImgs.slice(0, 4).map((bimg, bi) => (
                        <img
                          key={bi}
                          src={toSrc(bimg)}
                          alt={`Foto ${bi + 1}`}
                          className="w-full aspect-[4/3] object-cover rounded-lg border-2 border-[#18181B]"
                        />
                      ))}
                    </div>
                  ) : (
                    <img
                      src={previewSrc}
                      alt={currentItem?.label}
                      className="w-24 h-24 sm:w-28 sm:h-28 object-cover rounded-xl border-2 border-[#18181B] shadow-[2px_2px_0_#18181B]"
                    />
                  )}
                  {/* Keep crisp white QR background for reliable camera scanning */}
                  <div className="p-2.5 bg-white rounded-xl border-2 border-[#18181B] shadow-[3px_3px_0_#18181B]">
                    {qrDataUrl && <img src={qrDataUrl} alt="QR Code Unduh" className="w-44 h-44 rounded-md" />}
                  </div>
                </div>

                <p className="text-xs font-extrabold text-[#18181B] flex items-center gap-1.5 mb-1">
                  <Smartphone size={14} className="text-[#1A75D2]" /> Arahkan Kamera HP ke QR Code
                </p>
                <p className="text-[11px] text-[#52525B] max-w-xs mb-3 leading-relaxed font-medium">
                  Ketuk link yang muncul di layar HP untuk melihat &amp; menyimpan foto langsung ke galeri smartphone.
                </p>

                {downloadUrl && (
                  <div className="flex items-center gap-2 bg-[#FFFDF7] border-2 border-[#18181B] rounded-xl px-3 py-1.5 w-full text-left">
                    <span className="text-[10px] text-[#52525B] font-mono-tech truncate flex-1">{downloadUrl}</span>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(downloadUrl);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      }}
                      className="text-[11px] text-[#1A75D2] font-extrabold hover:underline flex items-center gap-1 flex-shrink-0"
                    >
                      {copied ? (
                        <>
                          <Check size={12} /> Tersalin
                        </>
                      ) : (
                        <>
                          <Copy size={12} /> Salin
                        </>
                      )}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
