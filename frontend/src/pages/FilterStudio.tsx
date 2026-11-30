import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight, RotateCcw, Loader, ChevronRight, ChevronLeft, Trash2, GripVertical } from "lucide-react";
import { usePhotobooth } from "../store/photoboothStore";
import FilterCard from "../components/FilterCard";
import ParameterSlider from "../components/ParameterSlider";
import { applyFilter, applyFilterChain, checkBackendHealth } from "../services/api";
import { resizeImageToBase64 } from "../utils/imageUtils";
import type { FilterDefinition, FilterChain } from "../types";

function toDataUrl(b64: string): string {
  return b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`;
}

const FILTERS: FilterDefinition[] = [
  // Tone
  { id: "film_negative", name: "Film Negative", category: "tone", categoryLabel: "Tone", description: "Inversi nilai piksel", params: [], gradientFrom: "#1a1a1a", gradientTo: "#f0f0f0" },
  { id: "shadow_lift", name: "Shadow Lift", category: "tone", categoryLabel: "Tone", description: "Angkat bayangan dengan log", params: [], gradientFrom: "#2d1b69", gradientTo: "#ffeaa7" },
  { id: "gamma_transform", name: "Gamma Transform", category: "tone", categoryLabel: "Tone", description: "Koreksi gamma", params: [{ name: "gamma", label: "Gamma", type: "range", min: 0.1, max: 3.0, step: 0.1, default: 1.0 }], gradientFrom: "#6c5ce7", gradientTo: "#fd79a8" },
  { id: "contrast_stretch", name: "Contrast Stretch", category: "tone", categoryLabel: "Tone", description: "Peregangan kontras", params: [{ name: "r1", label: "r1", type: "range", min: 0, max: 128, step: 1, default: 64 }, { name: "s1", label: "s1", type: "range", min: 0, max: 255, step: 1, default: 0 }, { name: "r2", label: "r2", type: "range", min: 128, max: 255, step: 1, default: 192 }, { name: "s2", label: "s2", type: "range", min: 0, max: 255, step: 1, default: 255 }], gradientFrom: "#fdcb6e", gradientTo: "#e17055" },
  { id: "histogram_equalization", name: "Hist. Equalization", category: "tone", categoryLabel: "Tone", description: "Equalisasi histogram", params: [{ name: "blend", label: "Blend", type: "range", min: 0, max: 1, step: 0.05, default: 1.0 }], gradientFrom: "#00b894", gradientTo: "#00cec9" },
  { id: "retro_8bit", name: "Retro 8-bit", category: "tone", categoryLabel: "Tone", description: "Reduksi bit-depth", params: [{ name: "k", label: "Bit level (k)", type: "range", min: 1, max: 8, step: 1, default: 4 }], gradientFrom: "#6c5ce7", gradientTo: "#00cec9" },
  { id: "spotlight", name: "Spotlight", category: "tone", categoryLabel: "Tone", description: "Sorot rentang intensitas", params: [{ name: "low", label: "Low", type: "range", min: 0, max: 200, step: 1, default: 100 }, { name: "high", label: "High", type: "range", min: 50, max: 255, step: 1, default: 200 }, { name: "dim_factor", label: "Dim", type: "range", min: 0, max: 1, step: 0.05, default: 0.1 }], gradientFrom: "#f9ca24", gradientTo: "#6ab04c" },
  // Frequency
  { id: "dreamy_soft", name: "Dreamy Soft", category: "frequency", categoryLabel: "Frekuensi", description: "Gaussian Low-Pass Filter", params: [{ name: "d0", label: "Cutoff (d0)", type: "range", min: 0.01, max: 0.5, step: 0.01, default: 0.1 }], gradientFrom: "#a29bfe", gradientTo: "#fd79a8" },
  { id: "ghost_glitch", name: "Ghost Glitch", category: "frequency", categoryLabel: "Frekuensi", description: "Ideal Low-Pass Filter", params: [{ name: "d0", label: "Cutoff (d0)", type: "range", min: 0.01, max: 0.5, step: 0.01, default: 0.1 }], gradientFrom: "#2d3436", gradientTo: "#00b894" },
  { id: "butterworth_soft", name: "Butterworth Soft", category: "frequency", categoryLabel: "Frekuensi", description: "Butterworth Low-Pass", params: [{ name: "d0", label: "Cutoff", type: "range", min: 0.01, max: 0.5, step: 0.01, default: 0.1 }, { name: "n", label: "Order", type: "range", min: 1, max: 10, step: 1, default: 2 }], gradientFrom: "#0984e3", gradientTo: "#74b9ff" },
  { id: "detail_pop", name: "Detail Pop", category: "frequency", categoryLabel: "Frekuensi", description: "High-boost sharpening", params: [{ name: "d0", label: "Cutoff", type: "range", min: 0.01, max: 0.5, step: 0.01, default: 0.1 }, { name: "k1", label: "k1", type: "range", min: 0, max: 3, step: 0.1, default: 1.0 }, { name: "k2", label: "k2", type: "range", min: 0, max: 5, step: 0.1, default: 1.5 }], gradientFrom: "#fdcb6e", gradientTo: "#e17055" },
  { id: "sketch_edge", name: "Sketch Edge", category: "frequency", categoryLabel: "Frekuensi", description: "Gaussian High-Pass (edge)", params: [{ name: "d0", label: "Cutoff", type: "range", min: 0.01, max: 0.5, step: 0.01, default: 0.1 }], gradientFrom: "#636e72", gradientTo: "#dfe6e9" },
  { id: "fix_backlight", name: "Fix Backlight", category: "frequency", categoryLabel: "Frekuensi", description: "Homomorphic filtering", params: [{ name: "d0", label: "Cutoff", type: "range", min: 0.01, max: 0.5, step: 0.01, default: 0.1 }, { name: "gl", label: "γl", type: "range", min: 0.1, max: 1.5, step: 0.05, default: 0.5 }, { name: "gh", label: "γh", type: "range", min: 1.0, max: 5.0, step: 0.1, default: 2.0 }], gradientFrom: "#f9ca24", gradientTo: "#e55039" },
  { id: "anti_moire", name: "Anti Moiré", category: "frequency", categoryLabel: "Frekuensi", description: "Notch reject filter", params: [{ name: "u0_norm", label: "u0", type: "range", min: 0, max: 0.5, step: 0.01, default: 0.3 }, { name: "v0_norm", label: "v0", type: "range", min: 0, max: 0.5, step: 0.01, default: 0.0 }, { name: "r_norm", label: "Radius", type: "range", min: 0.01, max: 0.2, step: 0.01, default: 0.05 }], gradientFrom: "#6c5ce7", gradientTo: "#00cec9" },
  // Artistic
  { id: "vignette", name: "Vignette", category: "artistic", categoryLabel: "Artistik", description: "Efek vignette Gaussian", params: [{ name: "sigma", label: "Sigma", type: "range", min: 0.1, max: 1.5, step: 0.05, default: 0.5 }], gradientFrom: "#2d3436", gradientTo: "#b2bec3" },
  { id: "double_exposure", name: "Double Exposure", category: "artistic", categoryLabel: "Artistik", description: "Overlay tekstur sintetis", params: [{ name: "alpha", label: "Alpha", type: "range", min: 0, max: 1, step: 0.05, default: 0.5 }, { name: "texture_type", label: "Texture", type: "select", default: "gradient", options: [{ value: "gradient", label: "Gradient" }, { value: "noise", label: "Noise" }] }], gradientFrom: "#e17055", gradientTo: "#6c5ce7" },
  { id: "low_light_denoise", name: "Low-light Denoise", category: "artistic", categoryLabel: "Artistik", description: "Denoise multi-frame averaging", params: [{ name: "n_frames", label: "Frames", type: "range", min: 2, max: 10, step: 1, default: 4 }, { name: "noise_std", label: "Noise std", type: "range", min: 1, max: 50, step: 1, default: 20 }], gradientFrom: "#2d3436", gradientTo: "#6c5ce7" },
  { id: "masking_stencil", name: "Masking Stencil", category: "artistic", categoryLabel: "Artistik", description: "Masker stensil dengan feathering", params: [{ name: "shape", label: "Shape", type: "select", default: "circle", options: [{ value: "circle", label: "Circle" }, { value: "rect", label: "Rectangle" }] }, { name: "feather", label: "Feather", type: "range", min: 0, max: 30, step: 1, default: 5 }], gradientFrom: "#fd79a8", gradientTo: "#fdcb6e" },
  // Spatial
  { id: "spatial_median", name: "Spatial Median", category: "spatial", categoryLabel: "Spasial", description: "Filter median spasial", params: [], gradientFrom: "#00b894", gradientTo: "#55efc4" },
  { id: "segment_background", name: "Segment Background", category: "spatial", categoryLabel: "Spasial", description: "Segmentasi latar Otsu + morfologi", params: [{ name: "kernel_size", label: "Kernel", type: "range", min: 3, max: 15, step: 2, default: 5 }], gradientFrom: "#0984e3", gradientTo: "#6c5ce7" },
  // Face
  { id: "face_spotlight", name: "Face Spotlight", category: "face", categoryLabel: "Wajah", description: "Spotlight wajah, background gelap", params: [], gradientFrom: "#f9ca24", gradientTo: "#2d3436" },
  { id: "face_smooth", name: "Face Smooth", category: "face", categoryLabel: "Wajah", description: "Haluskan kulit (box blur)", params: [{ name: "strength", label: "Kekuatan", type: "range", min: 0.1, max: 1.0, step: 0.05, default: 0.5 }], gradientFrom: "#fd79a8", gradientTo: "#e84393" },
  { id: "face_brighten", name: "Face Brighten", category: "face", categoryLabel: "Wajah", description: "Cerahkan wajah (brightness boost)", params: [{ name: "amount", label: "Jumlah", type: "range", min: 1.0, max: 1.5, step: 0.05, default: 1.2 }], gradientFrom: "#fdcb6e", gradientTo: "#e17055" },
  { id: "face_vignette", name: "Face Vignette", category: "face", categoryLabel: "Wajah", description: "Vignette fokus wajah (center bright)", params: [{ name: "strength", label: "Kekuatan", type: "range", min: 0.3, max: 1.0, step: 0.05, default: 0.7 }], gradientFrom: "#2d3436", gradientTo: "#6c5ce7" },
  { id: "face_cartoon", name: "Face Cartoon", category: "face", categoryLabel: "Wajah", description: "Kartun: quantisasi warna + edge", params: [], gradientFrom: "#00b894", gradientTo: "#fdcb6e" },
];

type Category = "tone" | "frequency" | "artistic" | "spatial" | "face";

function getDefaultParams(filter: FilterDefinition): Record<string, number | string> {
  const p: Record<string, number | string> = {};
  for (const param of filter.params) p[param.name] = param.default;
  return p;
}

export default function FilterStudio() {
  const navigate = useNavigate();
  const { state, dispatch } = usePhotobooth();

  const [category, setCategory] = useState<Category>("tone");
  const [selectedFilterId, setSelectedFilterId] = useState<string | null>(null);
  const [params, setParams] = useState<Record<string, number | string>>({});
  const [filterChain, setFilterChain] = useState<FilterChain[]>(state.activeFilters);
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [filteredImage, setFilteredImage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dividerX, setDividerX] = useState(0.5);
  const [dragging, setDragging] = useState(false);
  const [histData, setHistData] = useState<{ original: number[]; filtered: number[] } | null>(null);
  const [spectrumImage, setSpectrumImage] = useState<string | null>(null);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(state.currentPhotoIndex);
  const [backendStatus, setBackendStatus] = useState<"checking" | "online" | "offline">("checking");

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);

  // Health-check backend on mount
  useEffect(() => {
    checkBackendHealth().then((ok) => setBackendStatus(ok ? "online" : "offline"));
  }, []);

  const currentPhoto = state.capturedPhotos[photoIndex];

  useEffect(() => {
    if (currentPhoto) {
      setOriginalImage(currentPhoto);
      setFilteredImage(currentPhoto);
    }
  }, [currentPhoto]);

  const selectedFilter = FILTERS.find((f) => f.id === selectedFilterId);

  // Debounced live preview (combines filterChain + currently selected live filter)
  useEffect(() => {
    if (!originalImage) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (filterChain.length === 0 && !selectedFilterId) {
      requestIdRef.current++;
      setFilteredImage(originalImage);
      setLoading(false);
      return;
    }

    const reqId = ++requestIdRef.current;
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        let previewB64 = await resizeImageToBase64(toDataUrl(originalImage), 256);
        let latestHist: { original: number[]; filtered: number[] } | null = null;
        let latestSpectrum: string | null = null;

        if (filterChain.length > 0) {
          const chainRes = await applyFilterChain(
            previewB64,
            filterChain.map((c) => ({ type: c.filterType, params: c.params })),
            !selectedFilterId
          );
          if (reqId !== requestIdRef.current) return;
          previewB64 = chainRes.result_image;
          if (chainRes.histogram_data) latestHist = chainRes.histogram_data;
          if (chainRes.spectrum_image) latestSpectrum = chainRes.spectrum_image;
        }

        if (selectedFilterId) {
          const singleRes = await applyFilter(previewB64, selectedFilterId, params, true);
          if (reqId !== requestIdRef.current) return;
          previewB64 = singleRes.result_image;
          if (singleRes.histogram_data) latestHist = singleRes.histogram_data;
          if (singleRes.spectrum_image) latestSpectrum = singleRes.spectrum_image;
        }

        if (reqId !== requestIdRef.current) return;
        setFilteredImage(previewB64);
        if (latestHist) setHistData(latestHist);
        if (latestSpectrum) setSpectrumImage(latestSpectrum);
      } catch (e) {
        console.error(e);
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
        }
      }
    }, 150);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [selectedFilterId, params, filterChain, originalImage]);

  const handleSelectFilter = (f: FilterDefinition) => {
    setSelectedFilterId(f.id);
    setParams(getDefaultParams(f));
  };

  const handleAddToChain = () => {
    if (!selectedFilterId) return;
    const chain: FilterChain = {
      id: `${selectedFilterId}-${Date.now()}`,
      filterType: selectedFilterId,
      params: { ...params },
    };
    setFilterChain((prev) => [...prev, chain]);
    // Clear live filter so chain + live preview doesn't apply the same filter twice
    setSelectedFilterId(null);
  };

  const handleRemoveChain = (id: string) => setFilterChain((prev) => prev.filter((c) => c.id !== id));

  const handleReset = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    requestIdRef.current++;
    setSelectedFilterId(null);
    setFilterChain([]);
    setFilteredImage(originalImage);
    setHistData(null);
    setSpectrumImage(null);
    setLoading(false);
    if (state.capturedPhotos.length > 0) {
      dispatch({ type: "SET_FILTERED_PHOTOS", payload: state.capturedPhotos });
    }
    dispatch({ type: "SET_ACTIVE_FILTERS", payload: [] });
  };

  const handleApplyAndNavigate = async () => {
    if (state.capturedPhotos.length === 0) { navigate("/photostrip"); return; }

    const effectiveChain: FilterChain[] = [
      ...filterChain,
      ...(selectedFilterId
        ? [{ id: `${selectedFilterId}-${Date.now()}`, filterType: selectedFilterId, params: { ...params } }]
        : []),
    ];

    if (effectiveChain.length === 0) {
      dispatch({ type: "SET_FILTERED_PHOTOS", payload: state.capturedPhotos });
      dispatch({ type: "SET_ACTIVE_FILTERS", payload: [] });
      navigate("/photostrip");
      return;
    }

    setLoading(true);
    try {
      const results: string[] = [];
      for (const photo of state.capturedPhotos) {
        const prepared = await resizeImageToBase64(toDataUrl(photo), 800);
        const res = await applyFilterChain(
          prepared,
          effectiveChain.map((f) => ({ type: f.filterType, params: f.params })),
          false
        );
        results.push(res.result_image);
      }
      dispatch({ type: "SET_FILTERED_PHOTOS", payload: results });
      dispatch({ type: "SET_ACTIVE_FILTERS", payload: effectiveChain });
      navigate("/photostrip");
    } catch (e) {
      console.error(e);
      dispatch({ type: "SET_ACTIVE_FILTERS", payload: effectiveChain });
      navigate("/photostrip");
    } finally {
      setLoading(false);
    }
  };

  // Before/after divider drag (supports both mouse & mobile touch via Pointer Events)
  const updateDividerFromClientX = useCallback((clientX: number) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = (clientX - rect.left) / rect.width;
    setDividerX(Math.max(0.05, Math.min(0.95, x)));
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging) return;
    updateDividerFromClientX(e.clientX);
  }, [dragging, updateDividerFromClientX]);

  const filteredByCategory = FILTERS.filter((f) => f.category === category);

  const categoryTabs: { id: Category; label: string; emoji: string }[] = [
    { id: "tone", label: "Tone", emoji: "🎨" },
    { id: "frequency", label: "Frekuensi", emoji: "🌊" },
    { id: "artistic", label: "Artistik", emoji: "🎭" },
    { id: "spatial", label: "Spasial", emoji: "🔬" },
    { id: "face", label: "Wajah", emoji: "😊" },
  ];

  if (!currentPhoto) {
    return (
      <div className="min-h-[calc(100dvh-56px)] paper-grid flex items-center justify-center px-4">
        <div className="studio-card rounded-2xl p-6 text-center max-w-sm">
          <p className="text-[#18181B] font-bold mb-4">Belum ada foto. Ambil foto dulu!</p>
          <button onClick={() => navigate("/camera")} className="btn-tactile px-6 py-3 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full font-extrabold text-sm">
            Ke Kamera
          </button>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="min-h-[calc(100dvh-56px)] flex flex-col lg:flex-row paper-grid text-[#18181B]"
    >
      {/* Filter list sidebar (below preview on mobile, left on desktop) */}
      <div className="order-2 lg:order-1 w-full lg:w-64 bg-[#FFFDF7] border-t-2 lg:border-t-0 lg:border-r-2 border-[#18181B] flex flex-col lg:max-h-[calc(100dvh-56px)]">
        <div className="p-3 border-b-2 border-[#18181B] bg-[#F7E9C6] flex items-center justify-between gap-2">
          <p className="text-xs font-black text-[#18181B] uppercase tracking-wider">Filter</p>
          {/* Backend status badge */}
          <span className={`text-[10px] font-mono-tech font-bold px-2 py-0.5 rounded-full border border-[#18181B] flex items-center gap-1 ${
            backendStatus === "online"
              ? "bg-[#169C5B] text-white"
              : backendStatus === "offline"
              ? "bg-[#F59E0B] text-[#18181B]"
              : "bg-[#FFFDF7] text-[#18181B]"
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full inline-block ${
              backendStatus === "online" ? "bg-white" :
              backendStatus === "offline" ? "bg-[#18181B]" : "bg-[#1A75D2] animate-pulse"
            }`} />
            {backendStatus === "online" ? "API ✓" : backendStatus === "offline" ? "Lokal" : "Ping..."}
          </span>
        </div>
        {/* Category tabs */}
        <div className="flex border-b-2 border-[#18181B] bg-[#FBF5E6] p-1 gap-1">
          {categoryTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setCategory(tab.id)}
              className={`flex-1 py-1.5 rounded-full text-xs font-bold transition-all border ${
                category === tab.id
                  ? "bg-[#F59E0B] text-[#18181B] border-[#18181B] shadow-[1.5px_1.5px_0_#18181B]"
                  : "border-transparent text-[#52525B] hover:text-[#18181B]"
              }`}
              title={tab.label}
            >
              {tab.emoji}
            </button>
          ))}
        </div>
        <div className="p-2.5 grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-2 gap-2 max-h-56 lg:max-h-none overflow-y-auto">
          {filteredByCategory.map((f) => (
            <FilterCard
              key={f.id}
              filter={f}
              isActive={selectedFilterId === f.id}
              onClick={() => handleSelectFilter(f)}
            />
          ))}
        </div>
      </div>

      {/* Center - before/after canvas (first on mobile) */}
      <div className="order-1 lg:order-2 flex-1 flex flex-col items-center justify-center p-3 sm:p-5 relative">
        {/* Quick jump to Photostrip Editor & Frames */}
        <div className="w-full max-w-xl flex flex-wrap items-center justify-between gap-2 mb-3 bg-[#FFFDF7] px-3.5 sm:px-4 py-2 rounded-full border-2 border-[#18181B] shadow-[3px_3px_0_#18181B]">
          <span className="text-xs text-[#18181B] font-extrabold">Filter Pengolahan Citra</span>
          <button
            onClick={handleApplyAndNavigate}
            className="btn-tactile-sm flex items-center gap-1.5 px-3.5 py-1.5 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-xs font-extrabold"
          >
            Pilih Bingkai <ArrowRight size={14} />
          </button>
        </div>

        {/* Photo navigator */}
        {state.capturedPhotos.length > 1 && (
          <div className="flex items-center gap-2 mb-3">
            <button onClick={() => setPhotoIndex(Math.max(0, photoIndex - 1))} disabled={photoIndex === 0} className="btn-tactile-sm p-1.5 rounded-full bg-[#FFFDF7] text-[#18181B] disabled:opacity-40"><ChevronLeft size={16} /></button>
            <span className="text-[#18181B] font-mono-tech font-bold text-xs px-2.5 py-1 bg-[#FFFDF7] border-2 border-[#18181B] rounded-full">{photoIndex + 1} / {state.capturedPhotos.length}</span>
            <button onClick={() => setPhotoIndex(Math.min(state.capturedPhotos.length - 1, photoIndex + 1))} disabled={photoIndex === state.capturedPhotos.length - 1} className="btn-tactile-sm p-1.5 rounded-full bg-[#FFFDF7] text-[#18181B] disabled:opacity-40"><ChevronRight size={16} /></button>
          </div>
        )}

        <div
          ref={containerRef}
          className="relative max-w-xl w-full select-none cursor-col-resize bg-[#121215] rounded-2xl border-2 border-[#18181B] shadow-[4px_4px_0_#18181B] overflow-hidden"
          style={{ touchAction: "none" }}
          onPointerDown={(e) => {
            setDragging(true);
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            updateDividerFromClientX(e.clientX);
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
        >
          {/* Original — always visible, sets container height */}
          {originalImage && (
            <img
              src={toDataUrl(originalImage)}
              alt="Original"
              className="w-full max-h-[45dvh] lg:max-h-[65vh] object-contain block mx-auto"
            />
          )}
          {/* Filtered overlay — exact same size/position as original, clipped from the right.
              clip-path inset(0 R% 0 0) reveals only the left dividerX fraction. */}
          {filteredImage && originalImage && (
            <img
              src={toDataUrl(filteredImage)}
              alt="Filtered"
              className="absolute top-0 left-0 w-full h-full object-contain pointer-events-none"
              style={{ clipPath: `inset(0 ${(1 - dividerX) * 100}% 0 0)` }}
            />
          )}
          {/* Divider handle */}
          <div
            className="absolute top-0 bottom-0 w-1 bg-[#F59E0B] shadow-lg cursor-col-resize flex items-center justify-center pointer-events-none"
            style={{ left: `calc(${dividerX * 100}% - 2px)` }}
          >
            <div className="w-7 h-7 bg-[#FFFDF7] border-2 border-[#18181B] rounded-full shadow flex items-center justify-center">
              <GripVertical size={13} className="text-[#18181B]" />
            </div>
          </div>
          {/* Labels */}
          <div className="absolute top-2 left-2 bg-[#FFFDF7] border border-[#18181B] text-[#18181B] font-bold text-[10px] px-2 py-0.5 rounded-full pointer-events-none">Sesudah</div>
          <div className="absolute top-2 right-2 bg-[#FFFDF7] border border-[#18181B] text-[#18181B] font-bold text-[10px] px-2 py-0.5 rounded-full pointer-events-none">Asli</div>
          {/* Loading spinner */}
          {loading && (
            <div className="absolute top-2 right-14 bg-[#18181B] rounded-full p-1.5">
              <Loader size={14} className="text-[#F59E0B] animate-spin" />
            </div>
          )}
        </div>

        <div className="flex flex-wrap justify-center gap-2 mt-4">
          <button
            onClick={handleReset}
            className="btn-tactile-sm flex items-center gap-1.5 px-4 py-2 bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] rounded-full text-xs sm:text-sm font-bold"
          >
            <RotateCcw size={14} /> Reset
          </button>
          {selectedFilterId && (
            <button
              onClick={handleAddToChain}
              className="btn-tactile-sm px-4 py-2 bg-[#1A75D2] hover:bg-[#155EB0] text-white rounded-full text-xs sm:text-sm font-bold"
            >
              + Tambah ke Chain
            </button>
          )}
          <button
            onClick={handleApplyAndNavigate}
            disabled={loading}
            className="btn-tactile-sm flex items-center gap-1.5 px-5 py-2 bg-[#169C5B] hover:bg-[#12824B] text-white rounded-full text-xs sm:text-sm disabled:opacity-60 font-extrabold"
          >
            {loading ? (
              <><Loader size={14} className="animate-spin" /> Memproses Filter...</>
            ) : (
              <>Terapkan & Lanjut ke Photostrip <ArrowRight size={14} /></>
            )}
          </button>
        </div>
      </div>

      {/* Right sidebar - params + chain + analysis */}
      <div className="order-3 w-full lg:w-72 bg-[#FFFDF7] border-t-2 lg:border-t-0 lg:border-l-2 border-[#18181B] flex flex-col lg:max-h-[calc(100dvh-56px)] lg:overflow-y-auto">
        {/* Parameter panel */}
        <div className="p-3.5 border-b-2 border-[#18181B]">
          <p className="text-xs font-extrabold text-[#18181B] uppercase tracking-wider mb-2">
            {selectedFilter ? selectedFilter.name : "Parameter"}
          </p>
          {selectedFilter && selectedFilter.params.length > 0 ? (
            <div className="flex flex-col gap-3">
              {selectedFilter.params.map((param) => (
                <ParameterSlider
                  key={param.name}
                  param={param}
                  value={params[param.name] ?? param.default}
                  onChange={(v) => setParams((prev) => ({ ...prev, [param.name]: v }))}
                />
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#52525B] italic">
              {selectedFilter ? "Filter ini tidak memiliki parameter" : "Pilih filter untuk melihat parameter"}
            </p>
          )}
        </div>

        {/* Filter chain */}
        <div className="p-3.5 border-b-2 border-[#18181B]">
          <p className="text-xs font-extrabold text-[#18181B] uppercase tracking-wider mb-2">Filter Chain</p>
          {filterChain.length === 0 ? (
            <p className="text-xs text-[#52525B] italic">Chain kosong — tambahkan filter</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {filterChain.map((f) => (
                <div key={f.id} className="flex items-center gap-2 bg-[#FBF5E6] border-2 border-[#18181B] rounded-xl px-2.5 py-1.5">
                  <GripVertical size={12} className="text-[#52525B]" />
                  <span className="flex-1 text-xs font-bold text-[#18181B] truncate">{f.filterType}</span>
                  <button onClick={() => handleRemoveChain(f.id)} className="text-[#DF2B23] hover:scale-110 transition-transform">
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Analysis panel */}
        <div className="p-3.5">
          <button
            onClick={() => setShowAnalysis(!showAnalysis)}
            className="text-xs font-extrabold text-[#18181B] uppercase tracking-wider mb-2 flex items-center gap-1"
          >
            Analisis {showAnalysis ? "▲" : "▼"}
          </button>
          {showAnalysis && (
            <div className="flex flex-col gap-3">
              {histData && (() => {
                const maxVal = Math.max(1, ...histData.filtered);
                return (
                  <div>
                    <p className="text-xs text-[#52525B] font-semibold mb-1">Histogram (Filtered)</p>
                    <div className="flex items-end gap-px h-16 bg-[#FBF5E6] border-2 border-[#18181B] rounded-lg px-1 py-1">
                      {histData.filtered.filter((_, i) => i % 4 === 0).map((v, i) => (
                        <div
                          key={i}
                          className="flex-1 bg-[#1A75D2] rounded-xs"
                          style={{ height: `${(v / maxVal) * 100}%` }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })()}
              {spectrumImage && (
                <div>
                  <p className="text-xs text-[#52525B] font-semibold mb-1">Spectrum Fourier 2D</p>
                  <img
                    src={`data:image/png;base64,${spectrumImage}`}
                    alt="Spectrum"
                    className="w-full rounded-lg border-2 border-[#18181B]"
                  />
                </div>
              )}
              {!histData && !spectrumImage && (
                <p className="text-xs text-[#52525B] italic">Pilih filter untuk melihat analisis</p>
              )}
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
