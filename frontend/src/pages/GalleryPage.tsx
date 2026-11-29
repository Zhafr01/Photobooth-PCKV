import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { usePhotobooth } from "../store/photoboothStore";
import {
  Trash2, Download, ImageOff, Camera, Frame, X, Check, QrCode
} from "lucide-react";
import type { GalleryItem } from "../types";
import QrDownloadModal from "../components/QrDownloadModal";

export default function GalleryPage() {
  const { state, dispatch } = usePhotobooth();
  const navigate = useNavigate();
  const gallery = state.sessionGallery;

  const [filterType, setFilterType] = useState<"all" | "strip" | "photo">("all");
  const [selectedItem, setSelectedItem] = useState<GalleryItem | null>(null);
  const [qrItem, setQrItem] = useState<GalleryItem | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState(false);

  const checkIsStrip = (item: GalleryItem) => item.itemType === "strip" || item.id.startsWith("strip");

  const filteredItems = gallery.filter((item) => {
    const isStrip = checkIsStrip(item);
    if (filterType === "strip") return isStrip;
    if (filterType === "photo") return !isStrip;
    return true;
  });

  const handleDelete = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    dispatch({ type: "REMOVE_GALLERY_ITEM", payload: id });
    if (selectedItem?.id === id) setSelectedItem(null);
  };

  const handleClearAll = () => {
    if (window.confirm("Hapus seluruh riwayat foto dan photostrip di galeri sesi ini?")) {
      dispatch({ type: "CLEAR_GALLERY" });
      setSelectedItem(null);
    }
  };

  const handleDownload = (item: GalleryItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const link = document.createElement("a");
    link.href = item.fullImage.startsWith("data:")
      ? item.fullImage
      : `data:image/png;base64,${item.fullImage}`;
    const prefix = item.id.startsWith("strip") ? "InstantPhoto-Strip" : "InstantPhoto-Photo";
    link.download = `${prefix}-${new Date(item.createdAt).toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
    link.click();
    setDownloadSuccess(true);
    setTimeout(() => setDownloadSuccess(false), 2000);
  };

  const handleOpenInEditor = (item: GalleryItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    dispatch({ type: "SET_CAPTURED_PHOTOS", payload: [item.fullImage] });
    navigate("/photostrip");
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="min-h-[calc(100dvh-56px)] paper-grid p-4 sm:p-8 text-[#18181B]"
    >
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-[#18181B]">
              Galeri Sesi Instant Photo
            </h1>
            <p className="text-[#52525B] text-xs sm:text-sm font-medium mt-0.5">
              Tersimpan otomatis di sesi ini ({gallery.length} berkas)
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => navigate("/camera")}
              className="btn-tactile-sm flex items-center gap-1.5 px-4 py-2 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-xs font-extrabold"
            >
              <Camera size={15} /> Ambil Foto
            </button>
            <button
              onClick={() => navigate("/photostrip")}
              className="btn-tactile-sm flex items-center gap-1.5 px-4 py-2 bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] rounded-full text-xs font-bold"
            >
              <Frame size={15} className="text-[#1A75D2]" /> Bingkai &amp; Stiker
            </button>
            {gallery.length > 0 && (
              <button
                onClick={handleClearAll}
                className="btn-tactile-sm p-2 bg-[#FFFDF7] text-[#DF2B23] hover:bg-[#DF2B23] hover:text-white rounded-full"
                title="Hapus Semua Galeri"
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Category Filter Tabs */}
        {gallery.length > 0 && (
          <div className="flex gap-2 mb-6 border-b-2 border-[#18181B] pb-3 overflow-x-auto">
            {[
              { id: "all", label: `Semua (${gallery.length})` },
              { id: "strip", label: `Photostrip (${gallery.filter(checkIsStrip).length})` },
              { id: "photo", label: `Foto Satuan (${gallery.filter((g) => !checkIsStrip(g)).length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilterType(tab.id as any)}
                className={`btn-tactile-sm px-4 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap ${
                  filterType === tab.id
                    ? "bg-[#F59E0B] text-[#18181B]"
                    : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Empty State */}
        {filteredItems.length === 0 ? (
          <div className="studio-card flex flex-col items-center justify-center py-20 rounded-2xl text-[#52525B] gap-4">
            <ImageOff size={56} className="opacity-35 text-[#18181B]" />
            <div className="text-center px-4">
              <p className="text-base font-extrabold text-[#18181B]">
                {gallery.length === 0
                  ? "Belum ada foto atau photostrip di galeri."
                  : "Tidak ada berkas pada kategori ini."}
              </p>
              <p className="text-xs text-[#52525B] font-medium mt-1 max-w-sm">
                Foto yang diambil melalui Kamera dan desain bingkai dari Photostrip akan otomatis muncul di sini.
              </p>
            </div>
            <button
              onClick={() => navigate("/camera")}
              className="btn-tactile mt-1 px-6 py-2.5 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-xs font-extrabold"
            >
              Mulai Foto Sekarang
            </button>
          </div>
        ) : (
          /* Grid of Gallery Items */
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {filteredItems.map((item, i) => {
              const isStrip = checkIsStrip(item);
              return (
                <motion.div
                  key={item.id}
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: i * 0.03 }}
                  onClick={() => setSelectedItem(item)}
                  className={`group relative bg-[#FFFDF7] rounded-2xl overflow-hidden border-2 border-[#18181B] shadow-[3px_3px_0_#18181B] hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#18181B] transition-all cursor-pointer flex flex-col ${
                    isStrip ? "row-span-2" : ""
                  }`}
                >
                  <div className={`relative w-full overflow-hidden bg-[#FBF5E6] flex items-center justify-center ${
                    isStrip ? "aspect-[1/2.8] p-2" : "aspect-square"
                  }`}>
                    <img
                      src={item.thumbnail.startsWith("data:") ? item.thumbnail : `data:image/png;base64,${item.thumbnail}`}
                      alt="Hasil Foto"
                      className={`w-full h-full ${isStrip ? "object-contain rounded-lg" : "object-cover group-hover:scale-105 transition-transform duration-300"}`}
                      loading="lazy"
                    />

                    {/* Badge */}
                    <div className="absolute top-2 left-2">
                      <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-[#18181B] ${
                        isStrip ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#1A75D2] text-white"
                      }`}>
                        {isStrip ? "Strip" : "Foto"}
                      </span>
                    </div>

                    {/* Touch-friendly mobile corner bar + Desktop Hover Overlay Actions */}
                    <div className="absolute bottom-2 right-2 flex items-center gap-1.5 sm:inset-0 sm:bottom-auto sm:right-auto sm:bg-black/45 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity sm:justify-center sm:gap-2 sm:p-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setQrItem(item);
                        }}
                        className="btn-tactile-sm p-2 sm:p-2.5 bg-[#169C5B] rounded-full text-white"
                        title="Scan QR ke HP"
                      >
                        <QrCode size={14} className="sm:w-4 sm:h-4" />
                      </button>
                      <button
                        onClick={(e) => handleDownload(item, e)}
                        className="btn-tactile-sm p-2 sm:p-2.5 bg-[#FFFDF7] rounded-full text-[#18181B]"
                        title="Unduh PNG"
                      >
                        <Download size={14} className="sm:w-4 sm:h-4" />
                      </button>
                      <button
                        onClick={(e) => handleDelete(item.id, e)}
                        className="btn-tactile-sm p-2 sm:p-2.5 bg-[#FFFDF7] rounded-full text-[#DF2B23]"
                        title="Hapus"
                      >
                        <Trash2 size={14} className="sm:w-4 sm:h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Footer item info */}
                  <div className="p-2.5 text-[11px] text-[#52525B] bg-[#FFFDF7] flex items-center justify-between border-t-2 border-[#18181B]">
                    <span className="truncate font-mono-tech font-bold">{new Date(item.createdAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</span>
                    <span className="text-[10px] text-[#1A75D2] font-extrabold">Buka</span>
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Lightbox Modal Preview ── */}
      <AnimatePresence>
        {selectedItem && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
            onClick={() => setSelectedItem(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="studio-card rounded-2xl p-5 max-w-xl w-full flex flex-col max-h-[90vh] text-[#18181B] relative"
            >
              <button
                onClick={() => setSelectedItem(null)}
                className="btn-tactile-sm absolute top-4 right-4 text-[#18181B] p-1.5 rounded-full bg-[#F7E9C6]"
                title="Tutup"
              >
                <X size={16} />
              </button>

              <div className="flex items-center gap-2 mb-3">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#1A75D2]">
                  {selectedItem.id.startsWith("strip") ? "Photobooth Strip" : "Hasil Foto"}
                </span>
                <span className="text-xs text-[#52525B] font-mono-tech font-semibold">
                  • {new Date(selectedItem.createdAt).toLocaleString("id-ID")}
                </span>
              </div>

              {/* Image Preview */}
              <div className="flex-1 overflow-auto flex items-center justify-center p-2 bg-[#FBF5E6] border-2 border-[#18181B] rounded-xl mb-4 max-h-[62vh]">
                <img
                  src={selectedItem.fullImage.startsWith("data:") ? selectedItem.fullImage : `data:image/png;base64,${selectedItem.fullImage}`}
                  alt="Detail Foto"
                  className="max-h-[58vh] max-w-full rounded-lg object-contain shadow"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <button
                  onClick={(e) => handleDelete(selectedItem.id, e)}
                  className="btn-tactile-sm flex items-center gap-1.5 px-4 py-2 bg-[#FFFDF7] hover:bg-[#DF2B23] text-[#DF2B23] hover:text-white rounded-full text-xs font-bold"
                >
                  <Trash2 size={15} /> Hapus
                </button>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() => setQrItem(selectedItem)}
                    className="btn-tactile-sm flex items-center gap-1.5 px-4 py-2 bg-[#169C5B] hover:bg-[#12824B] text-white rounded-full text-xs font-bold"
                  >
                    <QrCode size={15} /> Scan QR ke HP
                  </button>
                  {!selectedItem.id.startsWith("strip") && (
                    <button
                      onClick={(e) => handleOpenInEditor(selectedItem, e)}
                      className="btn-tactile-sm flex items-center gap-1.5 px-4 py-2 bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] rounded-full text-xs font-bold"
                    >
                      <Frame size={15} className="text-[#1A75D2]" /> Buat Strip
                    </button>
                  )}
                  <button
                    onClick={(e) => handleDownload(selectedItem, e)}
                    className="btn-tactile-sm flex items-center gap-2 px-5 py-2 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-xs font-extrabold"
                  >
                    {downloadSuccess ? <Check size={16} /> : <Download size={16} />}
                    <span>{downloadSuccess ? "Tersimpan!" : "Unduh Foto (PNG)"}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* QR Download Modal for selected gallery item */}
      <QrDownloadModal
        open={Boolean(qrItem)}
        onClose={() => setQrItem(null)}
        title={qrItem && checkIsStrip(qrItem) ? "Unduh Photostrip ke HP" : "Unduh Foto ke HP"}
        items={
          qrItem
            ? [
                {
                  id: qrItem.id,
                  label: checkIsStrip(qrItem) ? "Photostrip" : "Hasil Foto",
                  image: qrItem.fullImage,
                  kind: checkIsStrip(qrItem) ? "strip" : "photo",
                },
              ]
            : []
        }
      />
    </motion.div>
  );
}
