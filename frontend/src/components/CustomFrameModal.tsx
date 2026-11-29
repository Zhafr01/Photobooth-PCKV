import { useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Upload, Palette, Sparkles, Layers, Image as ImageIcon, Check } from "lucide-react";
import type { FrameTheme } from "../constants/frameThemes";

interface CustomFrameModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (theme: FrameTheme) => void;
}

async function processFrameImageFile(file: File, preserveAlpha: boolean): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => resolve(String(ev.target?.result || ""));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      const maxW = 900;
      const maxH = 2200;
      const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const isPng = preserveAlpha || file.type === "image/png";
      resolve(isPng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export default function CustomFrameModal({ open, onClose, onCreated }: CustomFrameModalProps) {
  const [tab, setTab] = useState<"image" | "color">("image");
  const [name, setName] = useState("");
  const [uploadedImage, setUploadedImage] = useState<string>("");
  const [imageLayer, setImageLayer] = useState<"background" | "overlay">("background");
  const [baseColor, setBaseColor] = useState("#FBF5E6");

  const [colorStyle, setColorStyle] = useState<"solid" | "gradient">("gradient");
  const [gradientEnd, setGradientEnd] = useState("#F7E9C6");
  const [hasDoubleBorder, setHasDoubleBorder] = useState(false);

  const [textColor, setTextColor] = useState("#18181B");
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const previewBgStyle = useMemo<React.CSSProperties>(() => {
    if (tab === "image" && uploadedImage && imageLayer === "background") {
      return {
        backgroundImage: `url(${uploadedImage})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundColor: baseColor,
      };
    }
    if (tab === "color" && colorStyle === "gradient") {
      return { background: `linear-gradient(135deg, ${baseColor}, ${gradientEnd})` };
    }
    return { backgroundColor: baseColor };
  }, [tab, uploadedImage, imageLayer, baseColor, colorStyle, gradientEnd]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg("");
    setProcessing(true);
    try {
      const processed = await processFrameImageFile(file, file.type === "image/png" || imageLayer === "overlay");
      setUploadedImage(processed);
      if (!name.trim()) {
        const cleanFileName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 26);
        setName(cleanFileName || "Desain Kustom");
      }
    } catch {
      setErrorMsg("Gagal membaca berkas gambar. Coba gambar PNG atau JPG lain.");
    } finally {
      setProcessing(false);
      e.target.value = "";
    }
  };

  const handleSave = () => {
    setErrorMsg("");
    const finalName = name.trim() || (tab === "image" ? "Desain Gambar Kustom" : "Desain Warna Kustom");

    if (tab === "image" && !uploadedImage) {
      setErrorMsg("Unggah gambar bingkai (PNG/JPG) terlebih dahulu.");
      return;
    }

    const theme: FrameTheme =
      tab === "image"
        ? {
            id: `custom_${Date.now()}`,
            name: finalName,
            category: "custom",
            type: "image",
            color: baseColor,
            imageUrl: uploadedImage,
            imageLayer,
            textColor,
            isCustom: true,
            badge: "Kustom",
          }
        : colorStyle === "gradient"
        ? {
            id: `custom_${Date.now()}`,
            name: finalName,
            category: "custom",
            type: "gradient",
            color: baseColor,
            gradient: [baseColor, gradientEnd],
            textColor,
            isCustom: true,
            badge: "Kustom",
          }
        : {
            id: `custom_${Date.now()}`,
            name: finalName,
            category: "custom",
            type: "solid",
            color: baseColor,
            hasDoubleBorder,
            textColor,
            isCustom: true,
            badge: "Kustom",
          };

    onCreated(theme);
    setName("");
    setUploadedImage("");
    setErrorMsg("");
    onClose();
  };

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
          className="studio-card rounded-2xl max-w-xl w-full p-5 sm:p-6 relative max-h-[90vh] overflow-y-auto text-[#18181B]"
        >
          <button
            onClick={onClose}
            className="btn-tactile-sm absolute top-4 right-4 text-[#18181B] p-1.5 rounded-full bg-[#F7E9C6]"
            title="Tutup"
          >
            <X size={16} />
          </button>

          <div className="flex items-center gap-2 text-[#1A75D2] font-mono-tech font-bold text-[11px] uppercase tracking-wider mb-1">
            <Sparkles size={14} /> Studio Desain Kustom
          </div>
          <h3 className="text-xl font-black text-[#18181B] mb-1">Tambah Desain Photostrip Sendiri</h3>
          <p className="text-xs text-[#52525B] font-medium mb-4">
            Unggah template desain sendiri (Canva/Figma PNG atau JPG) atau racik tema warna kustom.
          </p>

          {/* Mode Tabs */}
          <div className="flex gap-1.5 bg-[#FBF5E6] border-2 border-[#18181B] p-1 rounded-full mb-4">
            <button
              onClick={() => setTab("image")}
              className={`flex-1 py-2 px-3 rounded-full text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                tab === "image" ? "bg-[#F59E0B] text-[#18181B] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B]" : "text-[#52525B] hover:text-[#18181B]"
              }`}
            >
              <ImageIcon size={14} /> Upload Gambar (PNG/JPG)
            </button>
            <button
              onClick={() => setTab("color")}
              className={`flex-1 py-2 px-3 rounded-full text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                tab === "color" ? "bg-[#F59E0B] text-[#18181B] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B]" : "text-[#52525B] hover:text-[#18181B]"
              }`}
            >
              <Palette size={14} /> Warna &amp; Gradien
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
            {/* Controls Column */}
            <div className="sm:col-span-3 space-y-3.5">
              <div>
                <label className="text-xs font-extrabold text-[#18181B] block mb-1">Nama Desain</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Desain Ulang Tahun, Tema Acara..."
                  className="w-full px-3 py-2 rounded-xl bg-[#FBF5E6] border-2 border-[#18181B] text-[#18181B] text-xs font-semibold focus:outline-none focus:border-[#1A75D2]"
                />
              </div>

              {tab === "image" ? (
                <>
                  <div>
                    <label className="text-xs font-extrabold text-[#18181B] block mb-1">Berkas Gambar Bingkai</label>
                    <label className="flex flex-col items-center justify-center gap-1.5 py-4 px-3 border-2 border-dashed border-[#1A75D2] bg-[#FBF5E6] hover:bg-[#F7E9C6]/60 rounded-xl cursor-pointer transition-colors text-center">
                      <Upload size={18} className="text-[#1A75D2]" />
                      <span className="text-xs font-extrabold text-[#18181B]">
                        {processing
                          ? "Memproses gambar..."
                          : uploadedImage
                          ? "Ganti Gambar Bingkai"
                          : "Pilih PNG / JPG dari Perangkat"}
                      </span>
                      <span className="text-[10px] text-[#52525B] font-medium">
                        Rasio ideal 1:3 (Strip) atau 2:3 (Grid 2×2)
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={handleFileChange}
                      />
                    </label>
                  </div>

                  <div>
                    <label className="text-xs font-extrabold text-[#18181B] flex items-center gap-1.5 mb-1.5">
                      <Layers size={13} className="text-[#1A75D2]" /> Mode Lapisan Gambar
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setImageLayer("background")}
                        className={`btn-tactile-sm p-2.5 rounded-xl text-left ${
                          imageLayer === "background"
                            ? "bg-[#F59E0B] text-[#18181B]"
                            : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                        }`}
                      >
                        <div className="text-xs font-extrabold">Background</div>
                        <div className="text-[10px] opacity-80 mt-0.5 leading-tight">
                          Gambar di belakang foto
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setImageLayer("overlay")}
                        className={`btn-tactile-sm p-2.5 rounded-xl text-left ${
                          imageLayer === "overlay"
                            ? "bg-[#F59E0B] text-[#18181B]"
                            : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                        }`}
                      >
                        <div className="text-xs font-extrabold">Overlay PNG</div>
                        <div className="text-[10px] opacity-80 mt-0.5 leading-tight">
                          Frame PNG berlubang di atas foto
                        </div>
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="text-xs font-extrabold text-[#18181B] block mb-1.5">Tipe Latar</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setColorStyle("solid")}
                        className={`btn-tactile-sm py-2 px-3 rounded-xl text-xs font-extrabold ${
                          colorStyle === "solid"
                            ? "bg-[#F59E0B] text-[#18181B]"
                            : "bg-[#FBF5E6] text-[#52525B]"
                        }`}
                      >
                        Warna Polos
                      </button>
                      <button
                        type="button"
                        onClick={() => setColorStyle("gradient")}
                        className={`btn-tactile-sm py-2 px-3 rounded-xl text-xs font-extrabold ${
                          colorStyle === "gradient"
                            ? "bg-[#F59E0B] text-[#18181B]"
                            : "bg-[#FBF5E6] text-[#52525B]"
                        }`}
                      >
                        Gradien 2 Warna
                      </button>
                    </div>
                  </div>

                  {colorStyle === "solid" && (
                    <label className="flex items-center gap-2 text-xs text-[#18181B] cursor-pointer bg-[#FBF5E6] px-3 py-2 rounded-xl border-2 border-[#18181B]">
                      <input
                        type="checkbox"
                        checked={hasDoubleBorder}
                        onChange={(e) => setHasDoubleBorder(e.target.checked)}
                        className="accent-[#1A75D2] rounded"
                      />
                      <span className="font-bold">Tambahkan Garis Bingkai Ganda (Polaroid)</span>
                    </label>
                  )}
                </>
              )}

              {/* Color pickers */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="bg-[#FBF5E6] p-2.5 rounded-xl border-2 border-[#18181B]">
                  <label className="text-[11px] font-bold text-[#52525B] block mb-1">
                    {tab === "image" ? "Warna Dasar" : colorStyle === "gradient" ? "Warna Atas" : "Warna Bingkai"}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={baseColor}
                      onChange={(e) => setBaseColor(e.target.value)}
                      className="w-8 h-7 rounded cursor-pointer border border-[#18181B] bg-transparent"
                    />
                    <span className="text-[11px] font-mono-tech font-bold text-[#18181B] uppercase">{baseColor}</span>
                  </div>
                </div>

                {tab === "color" && colorStyle === "gradient" ? (
                  <div className="bg-[#FBF5E6] p-2.5 rounded-xl border-2 border-[#18181B]">
                    <label className="text-[11px] font-bold text-[#52525B] block mb-1">Warna Bawah</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={gradientEnd}
                        onChange={(e) => setGradientEnd(e.target.value)}
                        className="w-8 h-7 rounded cursor-pointer border border-[#18181B] bg-transparent"
                      />
                      <span className="text-[11px] font-mono-tech font-bold text-[#18181B] uppercase">{gradientEnd}</span>
                    </div>
                  </div>
                ) : (
                  <div className="bg-[#FBF5E6] p-2.5 rounded-xl border-2 border-[#18181B]">
                    <label className="text-[11px] font-bold text-[#52525B] block mb-1">Warna Teks</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={textColor}
                        onChange={(e) => setTextColor(e.target.value)}
                        className="w-8 h-7 rounded cursor-pointer border border-[#18181B] bg-transparent"
                      />
                      <span className="text-[11px] font-mono-tech font-bold text-[#18181B] uppercase">{textColor}</span>
                    </div>
                  </div>
                )}
              </div>

              {tab === "color" && colorStyle === "gradient" && (
                <div className="bg-[#FBF5E6] p-2.5 rounded-xl border-2 border-[#18181B] flex items-center justify-between">
                  <label className="text-[11px] font-bold text-[#52525B]">Warna Teks Default</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={textColor}
                      onChange={(e) => setTextColor(e.target.value)}
                      className="w-8 h-7 rounded cursor-pointer border border-[#18181B] bg-transparent"
                    />
                    <span className="text-[11px] font-mono-tech font-bold text-[#18181B] uppercase">{textColor}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Mini Live Strip Preview */}
            <div className="sm:col-span-2 flex flex-col items-center justify-center bg-[#FBF5E6] rounded-xl p-3 border-2 border-[#18181B]">
              <span className="text-[10px] font-mono-tech font-bold text-[#52525B] uppercase tracking-wider mb-2">
                Pratinjau Mini
              </span>
              <div
                className="relative w-24 h-64 rounded-lg shadow-[3px_3px_0_#18181B] p-1.5 flex flex-col justify-between overflow-hidden border-2 border-[#18181B]"
                style={previewBgStyle}
              >
                <div className="text-[6.5px] font-black text-center tracking-wider z-10 truncate" style={{ color: textColor }}>
                  INSTANT PHOTO
                </div>
                <div className="flex-1 flex flex-col gap-1 my-1">
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="flex-1 rounded-[3px] bg-white/75 border border-[#18181B]/40 flex items-center justify-center text-[8px] font-mono-tech font-bold text-[#18181B]">
                      {n}
                    </div>
                  ))}
                </div>
                <div className="text-[6px] text-center opacity-80 z-10 font-bold" style={{ color: textColor }}>
                  {new Date().toLocaleDateString("id-ID")}
                </div>

                {tab === "image" && uploadedImage && imageLayer === "overlay" && (
                  <img
                    src={uploadedImage}
                    alt="Overlay Preview"
                    className="absolute inset-0 w-full h-full object-cover pointer-events-none z-20"
                  />
                )}
              </div>
            </div>
          </div>

          {errorMsg && (
            <p className="mt-3 text-xs font-bold text-[#DF2B23] bg-[#DF2B23]/10 border-2 border-[#DF2B23] rounded-xl px-3 py-2">
              {errorMsg}
            </p>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-tactile-sm px-4 py-2 rounded-full text-xs font-bold text-[#18181B] bg-[#FBF5E6]"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={processing}
              className="btn-tactile-sm px-5 py-2 bg-[#169C5B] hover:bg-[#12824B] disabled:opacity-50 text-white rounded-full text-xs font-extrabold flex items-center gap-1.5"
            >
              <Check size={14} /> Simpan &amp; Gunakan
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
