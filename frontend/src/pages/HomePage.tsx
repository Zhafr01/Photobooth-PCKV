import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { Camera, Upload, BookOpen, Image, Frame, ArrowRight } from "lucide-react";
import { useRef, useState, useEffect } from "react";
import { usePhotobooth } from "../store/photoboothStore";
import { fileToBase64 } from "../utils/imageUtils";

const SHOWCASE_FRAMES = [
  { num: "01", src: `${import.meta.env.BASE_URL}demo/pose1.jpg`, tag: "POSE 1" },
  { num: "02", src: `${import.meta.env.BASE_URL}demo/pose2.jpg`, tag: "POSE 2" },
  { num: "03", src: `${import.meta.env.BASE_URL}demo/pose3.jpg`, tag: "POSE 3" },
  { num: "04", src: `${import.meta.env.BASE_URL}demo/pose4.jpg`, tag: "POSE 4" },
];

function StarburstStamp({ fill, size = 38 }: { fill: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 60 60" aria-hidden="true">
      <path
        d="M30 2 L35 19 L52 10 L42 26 L58 31 L42 36 L50 51 L35 42 L30 58 L25 42 L10 51 L18 36 L2 31 L18 26 L8 10 L25 19 Z"
        fill={fill}
        stroke="#18181B"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const { dispatch } = usePhotobooth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeFrame, setActiveFrame] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => {
      setActiveFrame((prev) => (prev + 1) % SHOWCASE_FRAMES.length);
    }, 3000);
    return () => clearInterval(id);
  }, [paused]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const photos: string[] = [];
    for (const file of Array.from(files)) {
      const b64 = await fileToBase64(file);
      photos.push(b64);
    }
    dispatch({ type: "SET_CAPTURED_PHOTOS", payload: photos });
    navigate("/studio");
  };

  return (
    <div className="min-h-[calc(100dvh-56px)] paper-grid relative flex flex-col justify-between px-4 sm:px-6 lg:px-10 py-8 sm:py-10 overflow-hidden">
      <div className="h-1 hidden sm:block" />

      {/* Main Studio Split */}
      <div className="max-w-6xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center my-auto relative z-10">
        {/* Left Column: Brand Headline & Primary Actions */}
        <div className="lg:col-span-7 flex flex-col items-start text-left">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#1A75D2] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] text-[11px] font-bold uppercase tracking-wider text-white mb-5"
          >
            <span className="w-2 h-2 rounded-full bg-[#F59E0B] border border-[#18181B]" />
            <span>Photobooth Digital • QR Instan ke HP</span>
          </motion.div>

          {/* Framed Sticker Wordmark Box with Selection Handles */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.38, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
            className="anchor-group relative w-full max-w-xl bg-[#FFFDF7] border-2 border-dashed border-[#1A75D2] rounded-xl p-5 sm:p-6 mb-6 shadow-[4px_4px_0_rgba(24,24,27,0.08)]"
          >
            <span className="anchor-handle -top-1.5 -left-1.5" />
            <span className="anchor-handle -top-1.5 -right-1.5" />
            <span className="anchor-handle -bottom-1.5 -left-1.5" />
            <span className="anchor-handle -bottom-1.5 -right-1.5" />

            <h1 className="text-4xl sm:text-6xl font-black tracking-tight sticker-display leading-none mb-3 select-none">
              Instant Photo
            </h1>
            <p className="text-base sm:text-xl text-[#18181B] font-serif-accent italic leading-snug">
              &ldquo;Tangkap momen seru, hias bingkai sesukamu, dan simpan langsung lewat QR.&rdquo;
            </p>
          </motion.div>

          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
            className="text-sm sm:text-base text-[#52525B] font-medium max-w-xl leading-relaxed mb-7"
          >
            Ambil foto lewat webcam, DSLR USB, atau kamera HP, racik desain photostrip buatanmu sendiri, lalu unduh hasilnya langsung di smartphone.
          </motion.p>

          {/* Primary & Secondary Action Buttons */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.36, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col sm:flex-row w-full sm:w-auto gap-3 mb-7"
          >
            <button
              onClick={() => navigate("/camera")}
              className="group btn-tactile flex items-center justify-center gap-2.5 px-7 py-3.5 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-sm font-extrabold cursor-pointer"
            >
              <Camera size={18} className="transition-transform duration-200 group-hover:-rotate-6" />
              <span>Mulai Instant Photo</span>
              <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-1" />
            </button>

            <button
              onClick={() => fileInputRef.current?.click()}
              className="btn-tactile flex items-center justify-center gap-2 px-6 py-3.5 bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] rounded-full text-sm font-bold cursor-pointer"
            >
              <Upload size={17} />
              <span>Unggah Foto</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={handleFileUpload}
            />
          </motion.div>

          {/* Secondary Utility Links */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.35, delay: 0.2 }}
            className="flex flex-wrap items-center gap-2.5"
          >
            <button
              onClick={() => navigate("/photostrip")}
              className="btn-tactile-sm flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#FFFDF7] hover:bg-[#F7E9C6] text-xs font-bold text-[#18181B] cursor-pointer"
            >
              <Frame size={14} className="text-[#1A75D2]" />
              Bingkai &amp; Stiker
            </button>
            <button
              onClick={() => navigate("/gallery")}
              className="btn-tactile-sm flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#FFFDF7] hover:bg-[#F7E9C6] text-xs font-bold text-[#18181B] cursor-pointer"
            >
              <Image size={14} className="text-[#169C5B]" />
              Galeri Sesi
            </button>
            <button
              onClick={() => navigate("/education")}
              className="btn-tactile-sm flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#FFFDF7] hover:bg-[#F7E9C6] text-xs font-bold text-[#18181B] cursor-pointer"
            >
              <BookOpen size={14} className="text-[#DF2B23]" />
              Behind the Filter
            </button>
          </motion.div>
        </div>

        {/* Right Column: Interactive 4-Pose Strip Preview Card */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
          className="lg:col-span-5 flex flex-col items-center lg:items-end"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          <div className="relative w-full max-w-sm">
            {/* Tactile Decorative Starburst Accents (outside card border, zero text overlap) */}
            <motion.div
              animate={{ rotate: [0, 8, 0] }}
              transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
              className="hidden sm:block pointer-events-none absolute -top-5 -right-4 z-20"
            >
              <StarburstStamp fill="#F59E0B" size={44} />
            </motion.div>
            <motion.div
              animate={{ rotate: [0, -8, 0] }}
              transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
              className="hidden sm:block pointer-events-none absolute -bottom-4 -left-4 z-20"
            >
              <StarburstStamp fill="#169C5B" size={36} />
            </motion.div>

            <div className="studio-card rounded-2xl p-4 relative z-10">
              <div className="flex items-center justify-between text-xs font-mono-tech font-bold text-[#18181B] pb-2.5 mb-3 border-b-2 border-[#18181B]">
                <span>INSTANT PHOTO • 4-CUT</span>
                <span className="px-2 py-0.5 rounded-full bg-[#F7E9C6] border border-[#18181B] text-[10px]">
                  {SHOWCASE_FRAMES[activeFrame].num} / 04
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {SHOWCASE_FRAMES.map((frame, idx) => {
                  const isActive = activeFrame === idx;
                  return (
                    <button
                      key={frame.num}
                      type="button"
                      onClick={() => setActiveFrame(idx)}
                      onMouseEnter={() => setActiveFrame(idx)}
                      className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#FBF5E6] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] group text-left cursor-pointer transition-transform duration-200 hover:-translate-y-0.5"
                    >
                      <img
                        src={frame.src}
                        alt={`Contoh Pose ${frame.num}`}
                        className={`w-full h-full object-cover transition-all duration-300 ${
                          isActive ? "scale-[1.03]" : "opacity-90 group-hover:opacity-100"
                        }`}
                      />
                      <span
                        className={`absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded text-[10px] font-mono-tech font-bold border border-[#18181B] transition-colors ${
                          isActive ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#18181B]"
                        }`}
                      >
                        {frame.num}
                      </span>

                      {isActive && (
                        <motion.div
                          layoutId="home-frame-reticle"
                          transition={{ type: "spring", stiffness: 450, damping: 32 }}
                          className="absolute inset-0 border-2 border-[#1A75D2] rounded-xl pointer-events-none"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-[11px] font-bold text-[#18181B] pt-3 mt-3 border-t-2 border-[#18181B]">
                <span>SIAP CETAK &amp; BAGIKAN</span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#1A75D2] text-white border border-[#18181B] text-[10px]">
                  QR Scan Instan
                </span>
              </div>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Footer Strip */}
      <div className="max-w-7xl w-full mx-auto pt-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] font-mono-tech font-semibold text-[#52525B] relative z-10">
        <span>INSTANT PHOTO • DIGITAL PHOTOBOOTH</span>
        <span>WEBCAM • DSLR USB • KAMERA HP • QR DOWNLOAD</span>
      </div>
    </div>
  );
}
