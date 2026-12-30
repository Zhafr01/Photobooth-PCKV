import { useRef, useEffect, useState, useCallback } from "react";
import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { usePhotobooth } from "../store/photoboothStore";
import type { Sticker, PhotostripLayout } from "../types";
import {
  ArrowRight, Loader2, ZoomIn, Frame, Sparkles,
  Type, Palette, Move, RotateCcw, X, Camera, SlidersHorizontal,
  Upload, GripVertical, RotateCw, Plus, Trash2
} from "lucide-react";
import {
  FRAME_THEMES,
  STICKER_CATEGORIES,
  FONT_OPTIONS,
  resolveThemeImageUrl,
  type FrameTheme
} from "../constants/frameThemes";
import CustomFrameModal from "../components/CustomFrameModal";

const DEMO_POSES = [
  `${import.meta.env.BASE_URL}demo/pose1.jpg`,
  `${import.meta.env.BASE_URL}demo/pose2.jpg`,
  `${import.meta.env.BASE_URL}demo/pose3.jpg`,
  `${import.meta.env.BASE_URL}demo/pose4.jpg`,
];

/* ── 4. TEXT COLOR PALETTE ── */
const TEXT_COLORS = [
  { id: "auto", name: "Otomatis (Kontras)", value: "auto" },
  { id: "dark", name: "Hitam Pekat", value: "#1A1A1A" },
  { id: "white", name: "Putih Bersih", value: "#FFFFFF" },
  { id: "gold", name: "Gold Emas", value: "#D4AF37" },
  { id: "rose", name: "Crimson Rose", value: "#E11D48" },
  { id: "slate", name: "Slate Grey", value: "#64748B" },
  { id: "pink", name: "Baby Pink", value: "#F472B6" },
];

/** Render centered photostrip text with optional contrast halo/glow or crisp flat ink. */
function drawPhotostripText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
  isLight: boolean,
  scale: number,
  blurBase: number,
  lineWidthBase: number,
  withGlow: boolean,
  alpha = 1
) {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.globalAlpha = alpha;

  if (withGlow) {
    ctx.shadowColor = isLight ? "rgba(0,0,0,0.85)" : "rgba(255,255,255,0.9)";
    ctx.shadowBlur = Math.round(blurBase * scale);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.round(1.5 * scale);
    ctx.lineWidth = Math.round(lineWidthBase * scale);
    ctx.strokeStyle = isLight ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.7)";
    ctx.strokeText(text, x, y);
  } else {
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }

  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

export default function PhotostripEditor() {
  const { state, dispatch } = usePhotobooth();
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loading, setLoading] = useState(false);

  // Active Control Tab: "frame" | "stickers" | "text" (mobile) | "adjust"
  const [leftTab, setLeftTab] = useState<"frame" | "stickers" | "text" | "adjust">("frame");
  const [slotFit, setSlotFit] = useState<"cover" | "contain">("cover");

  const allThemes = [...state.customFrames, ...FRAME_THEMES];

  // Frame Theme Selection
  const [selectedTheme, setSelectedTheme] = useState<FrameTheme>(() => {
    const combined = [...state.customFrames, ...FRAME_THEMES];
    if (state.photostripFrame?.themeId) {
      const byId = combined.find((f) => f.id === state.photostripFrame.themeId);
      if (byId) return byId;
    }
    const found = combined.find((f) => f.color.toLowerCase() === state.photostripFrame.color.toLowerCase());
    return found || FRAME_THEMES[0];
  });
  const [frameCategory, setFrameCategory] = useState<string>("all");
  const [showCustomModal, setShowCustomModal] = useState(false);

  // Sticker State
  const [stickerCategory, setStickerCategory] = useState<string>("cute");
  const [stickerSize, setStickerSize] = useState<number>(48);
  const [stickers, setStickers] = useState<Sticker[]>(state.photostripStickers || []);

  // Sticker drag & selection state
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);
  const dragStateRef = useRef<{
    id: string;
    startPointerX: number;
    startPointerY: number;
    startStickerX: number;
    startStickerY: number;
  } | null>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);

  // Multi-Font & Text Customization (Mix Fonts)
  const [showHeader, setShowHeader] = useState(true);
  const [headerText, setHeaderText] = useState("INSTANT PHOTO");
  const [headerFont, setHeaderFont] = useState(FONT_OPTIONS[3].family); // Playfair
  const [headerSize, setHeaderSize] = useState(36);

  const [caption, setCaption] = useState(state.captionText || "");
  const [captionFont, setCaptionFont] = useState(FONT_OPTIONS[0].family); // Dancing Script
  const [captionSize, setCaptionSize] = useState(26);

  const [showDate, setShowDate] = useState(true);
  const [dateFont, setDateFont] = useState(FONT_OPTIONS[9].family); // Special Elite (Typewriter)
  const [dateSize, setDateSize] = useState(20);
  const [dateCustomText, setDateCustomText] = useState(() =>
    new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })
  );

  const [textColorChoice, setTextColorChoice] = useState<string>("auto");
  const [textGlow, setTextGlow] = useState<boolean>(true);

  // Photo Crop/Pan/Zoom Adjustments
  const [zoom, setZoom] = useState(state.photoZoom || 1.0);
  const [offsetX, setOffsetX] = useState(state.photoOffsetX || 0);
  const [offsetY, setOffsetY] = useState(state.photoOffsetY || 0);

  // Border thickness & layout controls ("border putihnya ketebelan" -> slim modern Korean photobooth)
  const [borderPad, setBorderPad] = useState<number>(16); // Default 16px (Slim & Sleek Korean Photobooth)
  const [photoGap, setPhotoGap] = useState<number>(10); // Default 10px
  const [photoRadius, setPhotoRadius] = useState<number>(6); // Default 6px
  const [showPhotoBorder, setShowPhotoBorder] = useState<boolean>(false); // Default OFF so no extra thick white outlines

  const rawPhotos = state.filteredPhotos.length > 0 ? state.filteredPhotos : state.capturedPhotos;
  const isDemo = rawPhotos.length === 0;
  const photos = isDemo ? DEMO_POSES : rawPhotos;
  const layout = state.photostripLayout;

  /* ── Sticker Actions ── */
  const addSticker = (emoji: string) => {
    const newSticker: Sticker = {
      id: `${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      emoji,
      x: Math.random() * 50 + 25,
      y: Math.random() * 60 + 20,
      size: stickerSize,
    };
    const updated = [...stickers, newSticker];
    setStickers(updated);
    dispatch({ type: "SET_STICKERS", payload: updated });
  };

  const removeSticker = (id: string) => {
    const updated = stickers.filter((s) => s.id !== id);
    setStickers(updated);
    dispatch({ type: "SET_STICKERS", payload: updated });
  };

  const clearAllStickers = () => {
    setStickers([]);
    dispatch({ type: "SET_STICKERS", payload: [] });
  };

  /* ── Sticker Drag Handlers (pointer events on overlay) ── */
  const handleStickerPointerDown = useCallback((e: React.PointerEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setSelectedStickerId(id);
    const s = stickers.find((st) => st.id === id);
    if (!s) return;
    dragStateRef.current = {
      id,
      startPointerX: e.clientX,
      startPointerY: e.clientY,
      startStickerX: s.x,
      startStickerY: s.y,
    };
  }, [stickers]);

  const handleStickerPointerMove = useCallback((e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    if (!drag || !previewContainerRef.current) return;
    const container = previewContainerRef.current;
    const rect = container.getBoundingClientRect();
    const dx = ((e.clientX - drag.startPointerX) / rect.width) * 100;
    const dy = ((e.clientY - drag.startPointerY) / rect.height) * 100;
    const newX = Math.max(2, Math.min(98, drag.startStickerX + dx));
    const newY = Math.max(2, Math.min(98, drag.startStickerY + dy));
    setStickers((prev) =>
      prev.map((s) => s.id === drag.id ? { ...s, x: newX, y: newY } : s)
    );
  }, []);

  const handleStickerPointerUp = useCallback(() => {
    if (!dragStateRef.current) return;
    const id = dragStateRef.current.id;
    dragStateRef.current = null;
    // Sync final position to store
    setStickers((prev) => {
      dispatch({ type: "SET_STICKERS", payload: prev });
      return prev;
    });
    // Keep selected for resize/rotate controls
    setSelectedStickerId(id);
  }, [dispatch]);

  const handleStickerRotate = useCallback((id: string, delta: number) => {
    setStickers((prev) => {
      const updated = prev.map((s) =>
        s.id === id ? { ...s, rotation: ((s.rotation ?? 0) + delta + 360) % 360 } : s
      );
      dispatch({ type: "SET_STICKERS", payload: updated });
      return updated;
    });
  }, [dispatch]);

  const handleStickerResize = useCallback((id: string, delta: number) => {
    setStickers((prev) => {
      const updated = prev.map((s) =>
        s.id === id ? { ...s, size: Math.max(16, Math.min(120, (s.size ?? 48) + delta)) } : s
      );
      dispatch({ type: "SET_STICKERS", payload: updated });
      return updated;
    });
  }, [dispatch]);

  /* ── Custom Sticker Upload ── */
  const handleCustomStickerUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const dataUrl = ev.target?.result as string;
        if (!dataUrl) return;
        const newSticker: Sticker = {
          id: `custom-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          emoji: "🖼️",
          imageUrl: dataUrl,
          x: Math.random() * 50 + 25,
          y: Math.random() * 50 + 25,
          size: stickerSize,
        };
        setStickers((prev) => {
          const updated = [...prev, newSticker];
          dispatch({ type: "SET_STICKERS", payload: updated });
          return updated;
        });
        setSelectedStickerId(newSticker.id);
      };
      reader.readAsDataURL(file);
    });
    e.target.value = ""; // reset so same file can be re-uploaded
  }, [stickerSize, dispatch]);

  /* ── 300 DPI Standard Photostrip Canvas Drawing ── */
  const drawPhotostrip = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || photos.length === 0) return;
    setLoading(true);

    // Wait until Google Web Fonts are ready
    if (document.fonts) {
      await document.fonts.ready;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let canvasWidth = 600;
    let canvasHeight = 1800;
    let count = 4;

    if (layout === "strip3") {
      canvasWidth = 600;
      canvasHeight = 1800;
      count = 3;
    } else if (layout === "grid2x2") {
      canvasWidth = 1200;
      canvasHeight = 1800;
      count = 4;
    } else if (layout === "grid2x2portrait") {
      // Portrait 2×2 grid — 2 columns × 2 rows, each slot is portrait (3:4 ratio)
      // Canvas: 1200×2000 → each slot ~560×860 (portrait, taller than wide)
      canvasWidth = 1200;
      canvasHeight = 2000;
      count = 4;
    } else if (layout === "singleCard") {
      canvasWidth = 1200;
      canvasHeight = 1800;
      count = 1;
    }

    canvas.width = canvasWidth;
    canvas.height = canvasHeight;

    // Scale factor relative to standard 600px width (1.0 for strips, 2.0 for grid2x2/singleCard)
    const scale = canvasWidth / 600;
    const pad = Math.round(borderPad * scale);
    const scaledGap = Math.round(photoGap * scale);

    const topH = showHeader ? Math.round(96 * scale) : Math.round(24 * scale);
    const bottomH = caption || showDate ? Math.round(130 * scale) : Math.round(28 * scale);

    const loadImg = (srcOrB64: string): Promise<HTMLImageElement> =>
      new Promise((res) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        const isJpegB64 = srcOrB64.startsWith("/9j/");
        const isUrlPath =
          !isJpegB64 &&
          (srcOrB64.startsWith("data:") ||
            srcOrB64.startsWith("http") ||
            srcOrB64.startsWith("/") ||
            srcOrB64.startsWith("."));
        const src = isUrlPath
          ? srcOrB64
          : `data:image/${isJpegB64 ? "jpeg" : "png"};base64,${srcOrB64}`;
        img.onload = () => res(img);
        img.onerror = () => {
          const c = document.createElement("canvas");
          c.width = 400; c.height = 300;
          const cx = c.getContext("2d")!;
          cx.fillStyle = "#fecdd3";
          cx.fillRect(0, 0, 400, 300);
          const fallback = new Image();
          fallback.onload = () => res(fallback);
          fallback.src = c.toDataURL();
        };
        img.src = src;
      });

    // ── 1. Draw Frame Background ──
    if (selectedTheme.type === "image" && selectedTheme.imageUrl && selectedTheme.imageLayer !== "overlay") {
      // Illustrated / Custom Frame Background - Cover Crop (no distortion)
      const frameImg = await loadImg(resolveThemeImageUrl(selectedTheme.imageUrl));
      const imgRatio = frameImg.naturalWidth / frameImg.naturalHeight;
      const canvasRatio = canvas.width / canvas.height;
      let sW = frameImg.naturalWidth;
      let sH = frameImg.naturalHeight;
      let sx = 0;
      let sy = 0;
      if (imgRatio > canvasRatio) {
        sW = frameImg.naturalHeight * canvasRatio;
        sx = (frameImg.naturalWidth - sW) / 2;
      } else {
        sH = frameImg.naturalWidth / canvasRatio;
        sy = (frameImg.naturalHeight - sH) / 2;
      }
      ctx.drawImage(frameImg, sx, sy, sW, sH, 0, 0, canvas.width, canvas.height);
    } else if (selectedTheme.type === "image" && selectedTheme.imageLayer === "overlay") {
      // Base color underneath transparent PNG overlay & photos
      ctx.fillStyle = selectedTheme.color || "#FFFFFF";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else if (selectedTheme.type === "film") {
      // Authentic 35mm film strip with sprocket holes
      ctx.fillStyle = "#121212";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const holeW = 14, holeH = 22, holeR = 4;
      const holeStep = 50;
      ctx.fillStyle = "#F8FAFC";
      for (let hy = 16; hy < canvas.height - 16; hy += holeStep) {
        ctx.beginPath();
        ctx.roundRect(pad > 26 ? 8 : 4, hy, holeW, holeH, holeR);
        ctx.fill();
        ctx.beginPath();
        ctx.roundRect(canvas.width - (pad > 26 ? 22 : 18), hy, holeW, holeH, holeR);
        ctx.fill();
      }
    } else if (selectedTheme.type === "gradient" && selectedTheme.gradient) {
      const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0, selectedTheme.gradient[0]);
      grad.addColorStop(1, selectedTheme.gradient[1]);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else if (selectedTheme.type === "pattern") {
      ctx.fillStyle = selectedTheme.color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      if (selectedTheme.pattern === "polka") {
        ctx.fillStyle = selectedTheme.borderColor || "rgba(244, 114, 182, 0.35)";
        const step = 42;
        for (let py = 16; py < canvas.height; py += step) {
          for (let px = 16; px < canvas.width; px += step) {
            ctx.beginPath();
            ctx.arc(px, py, 3.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (selectedTheme.pattern === "checker") {
        ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
        const sq = 32;
        for (let py = 0; py < canvas.height; py += sq) {
          for (let px = 0; px < canvas.width; px += sq) {
            if ((Math.floor(px / sq) + Math.floor(py / sq)) % 2 === 0) {
              ctx.fillRect(px, py, sq, sq);
            }
          }
        }
      } else if (selectedTheme.pattern === "grid") {
        // Delicate, soft notebook grid lines
        ctx.strokeStyle = "rgba(100, 116, 139, 0.16)";
        ctx.lineWidth = 1;
        const gStep = 32;
        ctx.beginPath();
        for (let px = gStep; px < canvas.width; px += gStep) {
          ctx.moveTo(px, 0); ctx.lineTo(px, canvas.height);
        }
        for (let py = gStep; py < canvas.height; py += gStep) {
          ctx.moveTo(0, py); ctx.lineTo(canvas.width, py);
        }
        ctx.stroke();
      } else if (selectedTheme.pattern === "hearts") {
        ctx.fillStyle = "rgba(251, 113, 133, 0.22)";
        ctx.font = "18px serif";
        ctx.textAlign = "center";
        for (let py = 30; py < canvas.height; py += 64) {
          for (let px = 30; px < canvas.width; px += 64) {
            ctx.fillText("♥", px, py);
          }
        }
      }
    } else {
      // Solid color
      ctx.fillStyle = selectedTheme.color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      if (selectedTheme.hasDoubleBorder) {
        ctx.strokeStyle = "rgba(0,0,0,0.12)";
        ctx.lineWidth = 2;
        ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);
        ctx.strokeRect(15, 15, canvas.width - 30, canvas.height - 30);
      }
    }

    // Resolve Text Color (auto or custom choice)
    let resolvedTextColor: string;
    if (textColorChoice !== "auto") {
      resolvedTextColor = textColorChoice;
    } else if (selectedTheme.textColor) {
      resolvedTextColor = selectedTheme.textColor;
    } else {
      const isDark = selectedTheme.color === "#18181B" || selectedTheme.color === "#334155" || selectedTheme.type === "film";
      resolvedTextColor = isDark ? "#FFFFFF" : "#1A1A1A";
    }

    // ── 2. Draw Header (Custom Font with toggleable contrast glow & layout scale) ──
    if (showHeader && headerText) {
      const effectiveHeaderSize = Math.round(headerSize * scale);
      const isLight = resolvedTextColor.toLowerCase() === "#ffffff" || resolvedTextColor.toLowerCase() === "#fff";
      const hy = Math.round(topH / 2);
      drawPhotostripText(
        ctx,
        headerText,
        canvas.width / 2,
        hy,
        `bold ${effectiveHeaderSize}px ${headerFont}`,
        resolvedTextColor,
        isLight,
        scale,
        6,
        2.5,
        textGlow
      );
    }

    // ── 3. Calculate Photo Dimensions (Dynamic Grid Math) ──
    let photoW = canvas.width - pad * 2;
    let photoH = 390;

    if (layout === "strip4") {
      const availH = canvas.height - topH - bottomH - 3 * scaledGap;
      photoH = Math.floor(availH / 4);
    } else if (layout === "strip3") {
      const availH = canvas.height - topH - bottomH - 2 * scaledGap;
      photoH = Math.floor(availH / 3);
    } else if (layout === "grid2x2") {
      const colGap = Math.round(scaledGap * 1.2);
      photoW = Math.floor((canvas.width - pad * 2 - colGap) / 2);
      const availH = canvas.height - topH - bottomH - colGap;
      photoH = Math.floor(availH / 2);
    } else if (layout === "grid2x2portrait") {
      // Portrait 2×2: 2 columns, each slot portrait (tall)
      const colGap = Math.round(scaledGap * 1.2);
      photoW = Math.floor((canvas.width - pad * 2 - colGap) / 2);
      const availH = canvas.height - topH - bottomH - colGap;
      photoH = Math.floor(availH / 2);
    } else if (layout === "singleCard") {
      photoW = canvas.width - pad * 2;
      photoH = canvas.height - topH - bottomH;
    }

    // ── 4. Load & Draw Photos with Aspect-Fill (Cover Crop) & Adjustments ──
    const usedPhotos = photos.slice(0, count);
    const imgEls = await Promise.all(usedPhotos.map(loadImg));

    imgEls.forEach((img, i) => {
      let x = pad;
      let y = topH + i * (photoH + scaledGap);

      if (layout === "grid2x2" || layout === "grid2x2portrait") {
        const colGap = Math.round(scaledGap * 1.2);
        const col = i % 2;
        const row = Math.floor(i / 2);
        x = pad + col * (photoW + colGap);
        y = topH + row * (photoH + colGap);
      } else if (layout === "singleCard") {
        x = pad;
        y = topH;
      }

      ctx.save();
      ctx.beginPath();
      const effectiveRadius = Math.round(photoRadius * scale);
      ctx.roundRect(x, y, photoW, photoH, effectiveRadius);
      ctx.clip();

      if (slotFit === "contain") {
        // Blurred matching backdrop inside slot so portrait/landscape shots fit 100% without cropping edges
        ctx.save();
        ctx.filter = "blur(16px) brightness(0.85)";
        const bgScale = Math.max(photoW / img.width, photoH / img.height);
        const bw = img.width * bgScale;
        const bh = img.height * bgScale;
        ctx.drawImage(img, x + (photoW - bw) / 2, y + (photoH - bh) / 2, bw, bh);
        ctx.restore();

        const fitScale = Math.min(photoW / img.width, photoH / img.height);
        const dw = img.width * fitScale * zoom;
        const dh = img.height * fitScale * zoom;
        const dx = x + (photoW - dw) / 2 + (offsetX / 100) * (photoW * 0.25);
        const dy = y + (photoH - dh) / 2 + (offsetY / 100) * (photoH * 0.25);
        ctx.drawImage(img, dx, dy, dw, dh);
      } else {
        // Aspect-fill (cover crop) to preserve original aspect ratio without distortion
        const targetRatio = photoW / photoH;
        const imgRatio = img.width / img.height;
        let baseW = img.width;
        let baseH = img.height;
        if (imgRatio > targetRatio) {
          baseW = img.height * targetRatio;
        } else {
          baseH = img.width / targetRatio;
        }

        const sWidth = baseW / zoom;
        const sHeight = baseH / zoom;
        const maxOffsetX = img.width - sWidth;
        const maxOffsetY = img.height - sHeight;
        // Headroom-biased portrait crop (preserves hair and head, crops lower torso)
        const defaultYOffset = maxOffsetY * 0.22;
        const sX = Math.max(0, Math.min(maxOffsetX, (img.width - sWidth) / 2 + (offsetX / 100) * (maxOffsetX / 2)));
        const sY = Math.max(0, Math.min(maxOffsetY, defaultYOffset + (offsetY / 100) * (maxOffsetY / 2)));

        ctx.drawImage(img, sX, sY, sWidth, sHeight, x, y, photoW, photoH);
      }
      ctx.restore();

      // Delicate photo card stroke/border
      if (showPhotoBorder) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, photoW, photoH, effectiveRadius);
        ctx.strokeStyle =
          selectedTheme.type === "image" || selectedTheme.color === "#18181B"
            ? "rgba(255, 255, 255, 0.4)"
            : "rgba(0, 0, 0, 0.12)";
        ctx.lineWidth = Math.round(1 * scale);
        ctx.stroke();
        ctx.restore();
      }
    });

    // ── 4.5. Draw Foreground Overlay PNG (for custom transparent PNG frames) ──
    if (selectedTheme.type === "image" && selectedTheme.imageUrl && selectedTheme.imageLayer === "overlay") {
      const overlayImg = await loadImg(resolveThemeImageUrl(selectedTheme.imageUrl));
      const imgRatio = overlayImg.naturalWidth / overlayImg.naturalHeight;
      const canvasRatio = canvas.width / canvas.height;
      let sW = overlayImg.naturalWidth;
      let sH = overlayImg.naturalHeight;
      let sx = 0;
      let sy = 0;
      if (Math.abs(imgRatio - canvasRatio) > 0.04) {
        if (imgRatio > canvasRatio) {
          sW = overlayImg.naturalHeight * canvasRatio;
          sx = (overlayImg.naturalWidth - sW) / 2;
        } else {
          sH = overlayImg.naturalWidth / canvasRatio;
          sy = (overlayImg.naturalHeight - sH) / 2;
        }
      }
      ctx.drawImage(overlayImg, sx, sy, sW, sH, 0, 0, canvas.width, canvas.height);
    }

    // ── 5. Draw Themed Stickers ──
    for (const s of stickers) {
      const effectiveStickerSize = Math.round((s.size || 48) * scale);
      const sx = (s.x / 100) * canvas.width;
      const sy = (s.y / 100) * canvas.height;
      const rot = ((s.rotation ?? 0) * Math.PI) / 180;

      ctx.save();
      ctx.translate(sx, sy);
      if (rot !== 0) ctx.rotate(rot);

      if (s.imageUrl) {
        // Custom uploaded sticker: preload then draw
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            ctx.drawImage(img, -effectiveStickerSize / 2, -effectiveStickerSize / 2, effectiveStickerSize, effectiveStickerSize);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = s.imageUrl!;
        });
      } else {
        // Emoji sticker
        ctx.font = `${effectiveStickerSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(s.emoji, 0, 0);
      }

      ctx.restore();
    }

    // ── 6. Draw Footer: Caption & Date (Separate Mixed Fonts with toggleable glow!) ──
    if (caption || showDate) {
      const footerStartY = canvas.height - bottomH;
      const fy = footerStartY + Math.round(bottomH / 2) - Math.round(4 * scale);
      const effectiveCaptionSize = Math.round(captionSize * scale);
      const effectiveDateSize = Math.round(dateSize * scale);
      const isLight = resolvedTextColor.toLowerCase() === "#ffffff" || resolvedTextColor.toLowerCase() === "#fff";

      if (caption && showDate) {
        drawPhotostripText(
          ctx,
          caption,
          canvas.width / 2,
          fy - Math.round(16 * scale),
          `bold ${effectiveCaptionSize}px ${captionFont}`,
          resolvedTextColor,
          isLight,
          scale,
          5,
          2,
          textGlow
        );
        drawPhotostripText(
          ctx,
          dateCustomText,
          canvas.width / 2,
          fy + Math.round(16 * scale),
          `${effectiveDateSize}px ${dateFont}`,
          resolvedTextColor,
          isLight,
          scale,
          5,
          1.5,
          textGlow
        );
      } else if (caption) {
        drawPhotostripText(
          ctx,
          caption,
          canvas.width / 2,
          fy,
          `bold ${effectiveCaptionSize}px ${captionFont}`,
          resolvedTextColor,
          isLight,
          scale,
          5,
          2,
          textGlow
        );
      } else if (showDate) {
        drawPhotostripText(
          ctx,
          dateCustomText,
          canvas.width / 2,
          fy,
          `${effectiveDateSize}px ${dateFont}`,
          resolvedTextColor,
          isLight,
          scale,
          5,
          1.5,
          textGlow
        );
      }

      // Micro-stamp at the very bottom
      const microStampSize = Math.round(10 * scale);
      drawPhotostripText(
        ctx,
        "✦ LIFE 4 CUTS • INSTANT PHOTO ✦",
        canvas.width / 2,
        canvas.height - Math.round(16 * scale),
        `${microStampSize}px monospace`,
        resolvedTextColor,
        isLight,
        scale,
        4,
        1,
        textGlow,
        0.55
      );
    }

    dispatch({
      type: "SET_PHOTOSTRIP_RESULT",
      payload: canvas.toDataURL("image/png").split(",")[1],
    });
    setLoading(false);
  }, [
    photos, layout, selectedTheme, stickers, caption, captionFont, captionSize,
    showHeader, headerText, headerFont, headerSize, showDate, dateFont, dateSize,
    dateCustomText, textColorChoice, textGlow, zoom, offsetX, offsetY, slotFit, borderPad, photoGap,
    photoRadius, showPhotoBorder, dispatch
  ]);

  useEffect(() => {
    if (photos.length > 0) {
      drawPhotostrip();
    }
  }, [drawPhotostrip, photos.length]);

  const handleProceed = async () => {
    if (isDemo) {
      try {
        const b64List = await Promise.all(
          DEMO_POSES.map(async (url) => {
            return new Promise<string>((resolve) => {
              const img = new Image();
              img.crossOrigin = "anonymous";
              img.onload = () => {
                const c = document.createElement("canvas");
                c.width = img.naturalWidth || 640;
                c.height = img.naturalHeight || 480;
                const ctx = c.getContext("2d")!;
                ctx.drawImage(img, 0, 0);
                resolve(c.toDataURL("image/jpeg", 0.92).split(",")[1]);
              };
              img.onerror = () => resolve("");
              img.src = url;
            });
          })
        );
        const valid = b64List.filter(Boolean);
        if (valid.length > 0) {
          dispatch({ type: "SET_CAPTURED_PHOTOS", payload: valid });
        }
      } catch (err) {
        console.warn("Failed to convert demo poses:", err);
      }
    }
    navigate("/result");
  };

  const filteredThemes = frameCategory === "all"
    ? allThemes
    : allThemes.filter((f) => f.category === frameCategory);

  /* ── Shared Typography Studio Controls (used in mobile Teks tab & desktop right sidebar) ── */
  const renderTypographyControls = () => (
    <>
      <div className="border-b-2 border-[#18181B] pb-3">
        <h3 className="font-black text-[#18181B] text-xs font-mono-tech uppercase tracking-wider flex items-center gap-1.5">
          <Type size={15} className="text-[#1A75D2]" /> Studio Tipografi
        </h3>
        <p className="text-[11px] text-[#52525B] font-medium mt-0.5">
          Padukan font berbeda untuk judul, caption, dan tanggal.
        </p>
      </div>

      {/* ── Section 1: Header Title ── */}
      <div className="bg-[#FFFDF7] p-3 rounded-xl border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="font-extrabold text-xs text-[#18181B]">1. Judul Atas (Header)</span>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={showHeader}
              onChange={(e) => setShowHeader(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-8 h-4 bg-[#F7E9C6] border border-[#18181B] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[#18181B] after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-[#F59E0B]"></div>
          </label>
        </div>

        {showHeader && (
          <>
            <input
              value={headerText}
              onChange={(e) => setHeaderText(e.target.value)}
              placeholder="Tulis judul photostrip..."
              className="w-full bg-[#FBF5E6] border-2 border-[#18181B] text-[#18181B] rounded-xl px-3 py-1.5 text-xs font-bold focus:outline-none focus:border-[#1A75D2]"
            />
            <div>
              <label className="text-[11px] text-[#52525B] font-semibold block mb-1">Font Judul:</label>
              <select
                value={headerFont}
                onChange={(e) => setHeaderFont(e.target.value)}
                className="w-full bg-[#FBF5E6] border-2 border-[#18181B] text-[#18181B] rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:border-[#1A75D2] cursor-pointer"
                style={{ fontFamily: headerFont }}
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.id} value={f.family} style={{ fontFamily: f.family }} className="bg-[#FFFDF7] text-[#18181B]">
                    {f.name} ({f.category})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-[#52525B] font-semibold mb-1">
                <span>Ukuran Judul</span>
                <span className="font-mono-tech font-bold text-[#1A75D2]">{headerSize}px</span>
              </div>
              <input
                type="range"
                min="24"
                max="56"
                step="2"
                value={headerSize}
                onChange={(e) => setHeaderSize(Number(e.target.value))}
                className="w-full h-2 bg-[#F7E9C6] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
              />
            </div>
          </>
        )}
      </div>

      {/* ── Section 2: Caption / Pesan ── */}
      <div className="bg-[#FFFDF7] p-3 rounded-xl border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="font-extrabold text-xs text-[#18181B]">2. Pesan Bawah (Caption)</span>
        </div>
        <input
          value={caption}
          onChange={(e) => {
            setCaption(e.target.value);
            dispatch({ type: "SET_CAPTION", payload: e.target.value });
          }}
          placeholder="Tulis kata-kata / nama..."
          className="w-full bg-[#FBF5E6] border-2 border-[#18181B] text-[#18181B] rounded-xl px-3 py-1.5 text-xs font-bold focus:outline-none focus:border-[#1A75D2]"
        />
        <div>
          <label className="text-[11px] text-[#52525B] font-semibold block mb-1">Font Caption:</label>
          <select
            value={captionFont}
            onChange={(e) => setCaptionFont(e.target.value)}
            className="w-full bg-[#FBF5E6] border-2 border-[#18181B] text-[#18181B] rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:border-[#1A75D2] cursor-pointer"
            style={{ fontFamily: captionFont }}
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.id} value={f.family} style={{ fontFamily: f.family }} className="bg-[#FFFDF7] text-[#18181B]">
                {f.name} ({f.category})
              </option>
            ))}
          </select>
        </div>
        <div>
          <div className="flex justify-between text-[11px] text-[#52525B] font-semibold mb-1">
            <span>Ukuran Caption</span>
            <span className="font-mono-tech font-bold text-[#1A75D2]">{captionSize}px</span>
          </div>
          <input
            type="range"
            min="16"
            max="44"
            step="2"
            value={captionSize}
            onChange={(e) => setCaptionSize(Number(e.target.value))}
            className="w-full h-2 bg-[#F7E9C6] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
          />
        </div>
      </div>

      {/* ── Section 3: Tanggal ── */}
      <div className="bg-[#FFFDF7] p-3 rounded-xl border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="font-extrabold text-xs text-[#18181B]">3. Tanggal / Stempel</span>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={showDate}
              onChange={(e) => setShowDate(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-8 h-4 bg-[#F7E9C6] border border-[#18181B] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-[#18181B] after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-[#F59E0B]"></div>
          </label>
        </div>
        {showDate && (
          <>
            <input
              value={dateCustomText}
              onChange={(e) => setDateCustomText(e.target.value)}
              placeholder="Tanggal / Lokasi..."
              className="w-full bg-[#FBF5E6] border-2 border-[#18181B] text-[#18181B] rounded-xl px-3 py-1.5 text-xs font-bold focus:outline-none focus:border-[#1A75D2]"
            />
            <div>
              <label className="text-[11px] text-[#52525B] font-semibold block mb-1">Font Tanggal:</label>
              <select
                value={dateFont}
                onChange={(e) => setDateFont(e.target.value)}
                className="w-full bg-[#FBF5E6] border-2 border-[#18181B] text-[#18181B] rounded-xl px-2.5 py-1.5 text-xs font-bold focus:outline-none focus:border-[#1A75D2] cursor-pointer"
                style={{ fontFamily: dateFont }}
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.id} value={f.family} style={{ fontFamily: f.family }} className="bg-[#FFFDF7] text-[#18181B]">
                    {f.name} ({f.category})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-[#52525B] font-semibold mb-1">
                <span>Ukuran Tanggal</span>
                <span className="font-mono-tech font-bold text-[#1A75D2]">{dateSize}px</span>
              </div>
              <input
                type="range"
                min="14"
                max="32"
                step="1"
                value={dateSize}
                onChange={(e) => setDateSize(Number(e.target.value))}
                className="w-full h-2 bg-[#F7E9C6] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
              />
            </div>
          </>
        )}
      </div>

      {/* ── Section 4: Text Color Palette ── */}
      <div className="bg-[#FFFDF7] p-3 rounded-xl border-2 border-[#18181B] shadow-[2px_2px_0_#18181B]">
        <label className="font-extrabold text-xs text-[#18181B] flex items-center gap-1.5 mb-2">
          <Palette size={14} className="text-[#1A75D2]" /> Warna Teks
        </label>
        <div className="grid grid-cols-4 gap-1.5">
          {TEXT_COLORS.map((c) => (
            <button
              key={c.id}
              onClick={() => setTextColorChoice(c.value)}
              className={`btn-tactile-sm py-1.5 px-2 rounded-lg text-[10px] font-bold truncate flex items-center justify-center gap-1 ${
                textColorChoice === c.value
                  ? "bg-[#F59E0B] text-[#18181B]"
                  : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
              }`}
            >
              {c.value !== "auto" && (
                <span
                  className="w-2.5 h-2.5 rounded-full border border-[#18181B] shrink-0"
                  style={{ backgroundColor: c.value }}
                />
              )}
              <span className="truncate">{c.name.split(" ")[0]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Section 5: Text Glow Toggle ── */}
      <div className="bg-[#FFFDF7] p-3 rounded-xl border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center justify-between gap-3">
        <div>
          <span className="font-extrabold text-xs text-[#18181B] block">Efek Glow / Halo Teks</span>
          <span className="text-[10px] text-[#52525B] font-medium block mt-0.5">
            {textGlow ? "Aktif — efek glow lembut di teks" : "Mati — teks tajam tanpa glow"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setTextGlow((p) => !p)}
          className={`btn-tactile-sm px-3 py-1.5 rounded-full text-[11px] font-mono-tech font-extrabold shrink-0 ${
            textGlow ? "bg-[#169C5B] text-white" : "bg-[#FBF5E6] text-[#52525B]"
          }`}
          aria-pressed={textGlow}
        >
          {textGlow ? "ON" : "OFF"}
        </button>
      </div>
    </>
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="h-[calc(100dvh-56px)] lg:min-h-[calc(100vh-56px)] lg:h-auto paper-grid text-[#18181B] flex flex-col lg:flex-row overflow-hidden lg:overflow-visible"
    >
      {/* ── CONTROLS PANEL (Bottom on mobile, Left Sidebar on desktop) ── */}
      <div className="order-2 lg:order-1 flex-1 min-h-0 w-full lg:w-80 lg:flex-none bg-[#FFFDF7] border-t-2 lg:border-t-0 lg:border-r-2 border-[#18181B] flex flex-col lg:max-h-[calc(100vh-56px)] overflow-hidden">
        {/* Top Tab Bar */}
        <div className="flex border-b-2 border-[#18181B] px-2 py-2 gap-1.5 bg-[#FBF5E6] flex-shrink-0">
          {([
            { id: "frame", label: "Bingkai", icon: Frame, mobileOnly: false },
            { id: "stickers", label: "Stiker", icon: Sparkles, mobileOnly: false },
            { id: "text", label: "Teks", icon: Type, mobileOnly: true },
            { id: "adjust", label: "Posisi", icon: Move, mobileOnly: false },
          ] as const).map((tab) => {
            const Icon = tab.icon;
            const active = leftTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setLeftTab(tab.id)}
                className={`${tab.mobileOnly ? "lg:hidden flex" : "flex"} flex-1 py-1.5 rounded-full border-2 border-[#18181B] text-[11px] sm:text-xs font-extrabold items-center justify-center gap-1 transition-all ${
                  active
                    ? "bg-[#F59E0B] text-[#18181B] shadow-[2px_2px_0_#18181B]"
                    : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="p-4 flex-1 overflow-y-auto space-y-5">
          {/* ── TAB 1: FRAME & THEMES ── */}
          {leftTab === "frame" && (
            <>
              {/* Template Layout */}
              <div>
                <label className="font-bold text-[#52525B] font-mono-tech text-[11px] uppercase tracking-wider mb-2 block">
                  Tata Letak (Layout)
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { key: "strip4", label: "Strip 4 Foto", sub: "4 foto vertikal" },
                    { key: "strip3", label: "Strip 3 Foto", sub: "3 foto vertikal" },
                    { key: "grid2x2", label: "Grid 2×2", sub: "2×2 kotak" },
                    { key: "grid2x2portrait", label: "Grid 2×2 Potret", sub: "2×2 portrait" },
                    { key: "singleCard", label: "Kartu 1 Foto", sub: "1 foto besar" },
                  ].map((t) => (
                    <button
                      key={t.key}
                      onClick={() => dispatch({ type: "SET_LAYOUT", payload: t.key as PhotostripLayout })}
                      className={`btn-tactile-sm px-3 py-2 rounded-xl text-xs font-extrabold text-center leading-tight ${
                        layout === t.key
                          ? "bg-[#F59E0B] text-[#18181B]"
                          : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                      }`}
                    >
                      <div>{t.label}</div>
                      <div className="text-[10px] font-medium opacity-75 mt-0.5">{t.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Theme Category Filter */}
              <div>
                <div className="flex items-center justify-between mb-2 gap-2">
                  <label className="font-bold text-[#52525B] font-mono-tech text-[11px] uppercase tracking-wider">
                    Tema Bingkai ({allThemes.length})
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowCustomModal(true)}
                    className="btn-tactile-sm flex items-center gap-1 px-2.5 py-1 bg-[#1A75D2] hover:bg-[#155EB0] text-white rounded-full text-[11px] font-bold"
                    title="Buat atau upload desain photostrip sendiri"
                  >
                    <Plus size={12} /> Desain Sendiri
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 mb-3">
                  {[
                    { key: "all", label: "Semua" },
                    { key: "custom", label: `Desain Saya (${state.customFrames.length})` },
                    { key: "ai_art", label: "Ilustrasi" },
                    { key: "klasik", label: "Klasik" },
                    { key: "pastel", label: "Pastel" },
                    { key: "gradient", label: "Gradient" },
                    { key: "vintage", label: "Vintage" },
                    { key: "pattern", label: "Motif" },
                  ].map((c) => (
                    <button
                      key={c.key}
                      onClick={() => setFrameCategory(c.key)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold border-2 border-[#18181B] transition-all ${
                        frameCategory === c.key
                          ? "bg-[#F59E0B] text-[#18181B] shadow-[1.5px_1.5px_0_#18181B]"
                          : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>

                {/* Frame Themes Grid */}
                <div className="grid grid-cols-2 gap-2 max-h-[32vh] overflow-y-auto pr-1">
                  {filteredThemes.length === 0 && frameCategory === "custom" ? (
                    <div className="col-span-2 py-6 px-3 text-center bg-[#FBF5E6] rounded-xl border-2 border-dashed border-[#1A75D2] space-y-2">
                      <p className="text-xs text-[#52525B] font-semibold">Belum ada desain kustom buatanmu.</p>
                      <button
                        type="button"
                        onClick={() => setShowCustomModal(true)}
                        className="btn-tactile-sm inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1A75D2] text-white rounded-full text-xs font-bold"
                      >
                        <Plus size={13} /> Buat Desain Pertama
                      </button>
                    </div>
                  ) : (
                    filteredThemes.map((theme) => {
                      const isSelected = selectedTheme.id === theme.id;
                      const bgStyle: React.CSSProperties =
                        theme.type === "image" && theme.imageUrl
                          ? {
                              backgroundImage: `url(${resolveThemeImageUrl(theme.imageUrl)})`,
                              backgroundSize: "cover",
                              backgroundPosition: "center",
                              backgroundColor: theme.color,
                            }
                          : theme.type === "gradient" && theme.gradient
                          ? { background: `linear-gradient(135deg, ${theme.gradient[0]}, ${theme.gradient[1]})` }
                          : { backgroundColor: theme.color };

                      return (
                        <div
                          key={theme.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setSelectedTheme(theme);
                            dispatch({ type: "SET_FRAME", payload: { color: theme.color, themeId: theme.id } });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedTheme(theme);
                              dispatch({ type: "SET_FRAME", payload: { color: theme.color, themeId: theme.id } });
                            }
                          }}
                          className={`p-2 rounded-xl border-2 border-[#18181B] text-left flex flex-col gap-1.5 transition-all relative overflow-hidden cursor-pointer group ${
                            isSelected
                              ? "bg-[#F7E9C6] shadow-[2px_2px_0_#18181B]"
                              : "bg-[#FFFDF7] hover:bg-[#FBF5E6]"
                          }`}
                        >
                          <div
                            className="w-full h-10 rounded-lg border-2 border-[#18181B] flex items-center justify-center relative overflow-hidden"
                            style={bgStyle}
                          >
                            {theme.badge && (
                              <span className="text-[9px] font-bold text-[#18181B] bg-[#FFFDF7]/90 border border-[#18181B] px-1.5 py-0.5 rounded-full">
                                {theme.isCustom ? "Kustom" : "Ilustrasi"}
                              </span>
                            )}
                            {theme.type === "film" && (
                              <span className="text-[9px] font-mono-tech font-bold text-white tracking-widest bg-black/70 px-1.5 rounded">
                                FILM
                              </span>
                            )}
                            {theme.type === "pattern" && (
                              <span className="text-[10px] font-bold text-[#18181B] bg-white/90 px-1.5 py-0.5 rounded">
                                {theme.pattern}
                              </span>
                            )}
                            {theme.isCustom && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  dispatch({ type: "REMOVE_CUSTOM_FRAME", payload: theme.id });
                                  if (selectedTheme.id === theme.id) {
                                    setSelectedTheme(FRAME_THEMES[0]);
                                    dispatch({
                                      type: "SET_FRAME",
                                      payload: { color: FRAME_THEMES[0].color, themeId: FRAME_THEMES[0].id },
                                    });
                                  }
                                }}
                                className="absolute top-1 right-1 w-5 h-5 rounded-full bg-[#DF2B23] text-white border border-[#18181B] flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                                title="Hapus desain kustom"
                              >
                                <Trash2 size={10} />
                              </button>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-extrabold text-[#18181B] truncate">{theme.name}</span>
                            {isSelected && <span className="w-2.5 h-2.5 rounded-full bg-[#169C5B] border border-[#18181B] flex-shrink-0" />}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* ── BORDER THICKNESS & GAP CONTROLS ── */}
              <div className="bg-[#FBF5E6] p-3.5 rounded-xl border-2 border-[#18181B] space-y-3">
                <div className="flex items-center justify-between">
                  <label className="font-extrabold text-[#18181B] text-xs font-mono-tech uppercase tracking-wider flex items-center gap-1.5">
                    <SlidersHorizontal size={13} className="text-[#1A75D2]" /> Ketebalan Border
                  </label>
                  <span className="text-[11px] font-mono-tech font-bold text-[#18181B] bg-[#F7E9C6] px-2 py-0.5 rounded-full border border-[#18181B]">
                    {borderPad}px
                  </span>
                </div>

                {/* Quick Presets */}
                <div className="grid grid-cols-4 gap-1">
                  {[
                    { label: "Tipis", pad: 10, gap: 6, rad: 4 },
                    { label: "Standar", pad: 16, gap: 10, rad: 6 },
                    { label: "Sedang", pad: 22, gap: 14, rad: 8 },
                    { label: "Tebal", pad: 30, gap: 18, rad: 10 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      onClick={() => {
                        setBorderPad(preset.pad);
                        setPhotoGap(preset.gap);
                        setPhotoRadius(preset.rad);
                      }}
                      className={`btn-tactile-sm py-1.5 px-1 rounded-lg text-[11px] font-bold text-center ${
                        borderPad === preset.pad
                          ? "bg-[#F59E0B] text-[#18181B]"
                          : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Sliders */}
                <div className="space-y-2 pt-1 text-xs text-[#52525B]">
                  <div>
                    <div className="flex justify-between text-[11px] font-semibold mb-1">
                      <span>Margin Tepi Bingkai</span>
                      <span className="font-mono-tech font-bold text-[#18181B]">{borderPad}px</span>
                    </div>
                    <input
                      type="range"
                      min="8"
                      max="48"
                      step="2"
                      value={borderPad}
                      onChange={(e) => setBorderPad(Number(e.target.value))}
                      className="w-full h-2 bg-[#FFFDF7] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] font-semibold mb-1">
                      <span>Jarak Antar Foto (Gap)</span>
                      <span className="font-mono-tech font-bold text-[#18181B]">{photoGap}px</span>
                    </div>
                    <input
                      type="range"
                      min="4"
                      max="28"
                      step="2"
                      value={photoGap}
                      onChange={(e) => setPhotoGap(Number(e.target.value))}
                      className="w-full h-2 bg-[#FFFDF7] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] font-semibold mb-1">
                      <span>Lengkungan Sudut Foto</span>
                      <span className="font-mono-tech font-bold text-[#18181B]">{photoRadius}px</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="20"
                      step="2"
                      value={photoRadius}
                      onChange={(e) => setPhotoRadius(Number(e.target.value))}
                      className="w-full h-2 bg-[#FFFDF7] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
                    />
                  </div>

                  {/* Photo Outline Toggle */}
                  <div className="flex items-center justify-between pt-2 border-t-2 border-[#18181B]">
                    <span className="text-[11px] font-bold text-[#18181B]">Garis Tepi Foto (Outline)</span>
                    <button
                      onClick={() => setShowPhotoBorder((p) => !p)}
                      className={`btn-tactile-sm px-2.5 py-1 rounded-full text-[10px] font-mono-tech font-extrabold ${
                        showPhotoBorder ? "bg-[#169C5B] text-white" : "bg-[#FFFDF7] text-[#52525B]"
                      }`}
                    >
                      {showPhotoBorder ? "ON" : "OFF"}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ── TAB 2: STICKERS ── */}
          {leftTab === "stickers" && (
            <>
              <div>
                <label className="font-bold text-[#52525B] font-mono-tech text-[11px] uppercase tracking-wider mb-2 block">
                  Kategori Stiker
                </label>
                <div className="grid grid-cols-3 gap-1.5 mb-3">
                  {STICKER_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      onClick={() => setStickerCategory(cat.id)}
                      className={`btn-tactile-sm px-2 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1 ${
                        stickerCategory === cat.id
                          ? "bg-[#F59E0B] text-[#18181B]"
                          : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                      }`}
                    >
                      <span>{cat.icon}</span>
                      <span className="truncate">{cat.name.split(" ")[0]}</span>
                    </button>
                  ))}
                </div>

                {/* Sticker Size Option */}
                <div className="flex items-center justify-between text-xs text-[#52525B] font-bold mb-2 bg-[#FBF5E6] p-2 rounded-xl border-2 border-[#18181B]">
                  <span>Ukuran:</span>
                  <div className="flex gap-1">
                    {[
                      { size: 36, label: "Kecil" },
                      { size: 48, label: "Sedang" },
                      { size: 68, label: "Besar" },
                    ].map((s) => (
                      <button
                        key={s.size}
                        onClick={() => setStickerSize(s.size)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border border-[#18181B] ${
                          stickerSize === s.size
                            ? "bg-[#F59E0B] text-[#18181B]"
                            : "bg-[#FFFDF7] text-[#52525B]"
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Stickers Grid */}
                <div className="grid grid-cols-5 gap-1.5 p-2 bg-[#FBF5E6] rounded-xl border-2 border-[#18181B] max-h-[28vh] overflow-y-auto">
                  {STICKER_CATEGORIES.find((c) => c.id === stickerCategory)?.emojis.map((emoji, idx) => (
                    <motion.button
                      whileTap={{ scale: 0.85 }}
                      key={`${emoji}-${idx}`}
                      onClick={() => addSticker(emoji)}
                      className="btn-tactile-sm text-2xl h-10 flex items-center justify-center bg-[#FFFDF7] hover:bg-[#F7E9C6] rounded-lg"
                      title="Klik untuk pasang di foto"
                    >
                      {emoji}
                    </motion.button>
                  ))}
                </div>

                {/* Upload Custom Sticker */}
                <label className="mt-2.5 flex items-center justify-center gap-2 w-full py-2.5 bg-[#FBF5E6] hover:bg-[#F7E9C6] border-2 border-dashed border-[#1A75D2] rounded-xl text-xs font-extrabold text-[#18181B] cursor-pointer transition-colors">
                  <Upload size={14} className="text-[#1A75D2]" /> Upload Gambar Stiker
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={handleCustomStickerUpload}
                  />
                </label>
              </div>

              {/* Active Stickers List with controls */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="font-bold text-[#52525B] font-mono-tech text-[11px] uppercase tracking-wider">
                    Stiker Terpasang ({stickers.length})
                  </label>
                  {stickers.length > 0 && (
                    <button
                      onClick={clearAllStickers}
                      className="text-[11px] text-[#DF2B23] font-extrabold hover:underline"
                    >
                      Hapus Semua
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-[#52525B] mb-2">Drag stiker di preview untuk memindahkan posisinya</p>

                {stickers.length === 0 ? (
                  <p className="text-xs text-[#52525B] py-3 text-center bg-[#FBF5E6] rounded-xl border-2 border-dashed border-[#18181B]">
                    Belum ada stiker terpasang.
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5 max-h-[22vh] overflow-y-auto">
                    {stickers.map((s) => {
                      const isSelected = selectedStickerId === s.id;
                      return (
                        <div
                          key={s.id}
                          onClick={() => setSelectedStickerId(isSelected ? null : s.id)}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-all border-2 border-[#18181B] ${
                            isSelected
                              ? "bg-[#F7E9C6] shadow-[2px_2px_0_#18181B]"
                              : "bg-[#FFFDF7] hover:bg-[#FBF5E6]"
                          }`}
                        >
                          <GripVertical size={12} className="text-[#52525B] flex-shrink-0" />
                          {s.imageUrl ? (
                            <img src={s.imageUrl} className="w-6 h-6 rounded object-cover flex-shrink-0" alt="" />
                          ) : (
                            <span className="text-base flex-shrink-0">{s.emoji}</span>
                          )}
                          <span className="text-[#18181B] truncate flex-1 text-[10px] font-mono-tech font-bold">
                            {s.imageUrl ? "Kustom" : s.emoji} • {Math.round(s.size ?? 48)}px
                          </span>
                          {isSelected && (
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <button
                                onClick={(e) => { e.stopPropagation(); handleStickerResize(s.id, -8); }}
                                className="w-5 h-5 rounded bg-[#FFFDF7] border border-[#18181B] text-[#18181B] flex items-center justify-center font-bold text-xs"
                                title="Perkecil"
                              >−</button>
                              <button
                                onClick={(e) => { e.stopPropagation(); handleStickerResize(s.id, 8); }}
                                className="w-5 h-5 rounded bg-[#FFFDF7] border border-[#18181B] text-[#18181B] flex items-center justify-center font-bold text-xs"
                                title="Perbesar"
                              >+</button>
                              <button
                                onClick={(e) => { e.stopPropagation(); handleStickerRotate(s.id, -15); }}
                                className="w-5 h-5 rounded bg-[#FFFDF7] border border-[#18181B] text-[#18181B] flex items-center justify-center"
                                title="Putar kiri"
                              ><RotateCcw size={10} /></button>
                              <button
                                onClick={(e) => { e.stopPropagation(); handleStickerRotate(s.id, 15); }}
                                className="w-5 h-5 rounded bg-[#FFFDF7] border border-[#18181B] text-[#18181B] flex items-center justify-center"
                                title="Putar kanan"
                              ><RotateCw size={10} /></button>
                            </div>
                          )}
                          <button
                            onClick={(e) => { e.stopPropagation(); removeSticker(s.id); }}
                            className="text-[#52525B] hover:text-[#DF2B23] flex-shrink-0"
                            title="Hapus stiker"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ── TAB 3 (Mobile): TYPOGRAPHY STUDIO ── */}
          {leftTab === "text" && (
            <div className="lg:hidden space-y-4">
              {renderTypographyControls()}
            </div>
          )}

          {/* ── TAB 4: SLOT POSITION ADJUSTMENTS (Zoom & Pan & Fit Mode) ── */}
          {leftTab === "adjust" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="font-extrabold text-[#18181B] font-mono-tech text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                  <ZoomIn size={13} className="text-[#1A75D2]" /> Posisi Foto Slot
                </h4>
                <button
                  onClick={() => {
                    setZoom(1.0);
                    setOffsetX(0);
                    setOffsetY(0);
                    setSlotFit("cover");
                    dispatch({ type: "SET_PHOTO_ADJUSTMENT", payload: { zoom: 1.0, offsetX: 0, offsetY: 0 } });
                  }}
                  className="text-[11px] text-[#DF2B23] font-extrabold hover:underline flex items-center gap-1"
                >
                  <RotateCcw size={11} /> Reset
                </button>
              </div>

              <div>
                <span className="text-xs font-bold text-[#52525B] block mb-1.5">Mode Isi Bingkai</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSlotFit("cover")}
                    className={`btn-tactile-sm py-2 px-2.5 rounded-xl text-xs font-bold ${
                      slotFit === "cover"
                        ? "bg-[#F59E0B] text-[#18181B]"
                        : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                    }`}
                  >
                    Penuh (Cover)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSlotFit("contain")}
                    className={`btn-tactile-sm py-2 px-2.5 rounded-xl text-xs font-bold ${
                      slotFit === "contain"
                        ? "bg-[#F59E0B] text-[#18181B]"
                        : "bg-[#FBF5E6] text-[#52525B] hover:text-[#18181B]"
                    }`}
                  >
                    Pas Utuh (Fit)
                  </button>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs font-semibold text-[#52525B] mb-1">
                  <span>Zoom Foto</span>
                  <span className="font-mono-tech font-bold text-[#1A75D2]">{zoom.toFixed(1)}×</span>
                </div>
                <input
                  type="range"
                  min="1.0"
                  max="2.5"
                  step="0.1"
                  value={zoom}
                  onChange={(e) => {
                    const z = Number(e.target.value);
                    setZoom(z);
                    dispatch({ type: "SET_PHOTO_ADJUSTMENT", payload: { zoom: z } });
                  }}
                  className="w-full h-2 bg-[#F7E9C6] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs font-semibold text-[#52525B] mb-1">
                  <span>Geser Kiri/Kanan (Pan X)</span>
                  <span className="font-mono-tech font-bold text-[#1A75D2]">{offsetX}</span>
                </div>
                <input
                  type="range"
                  min="-50"
                  max="50"
                  step="2"
                  value={offsetX}
                  onChange={(e) => {
                    const ox = Number(e.target.value);
                    setOffsetX(ox);
                    dispatch({ type: "SET_PHOTO_ADJUSTMENT", payload: { offsetX: ox } });
                  }}
                  className="w-full h-2 bg-[#F7E9C6] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs font-semibold text-[#52525B] mb-1">
                  <span>Geser Atas/Bawah (Pan Y)</span>
                  <span className="font-mono-tech font-bold text-[#1A75D2]">{offsetY}</span>
                </div>
                <input
                  type="range"
                  min="-50"
                  max="50"
                  step="2"
                  value={offsetY}
                  onChange={(e) => {
                    const oy = Number(e.target.value);
                    setOffsetY(oy);
                    dispatch({ type: "SET_PHOTO_ADJUSTMENT", payload: { offsetY: oy } });
                  }}
                  className="w-full h-2 bg-[#F7E9C6] rounded-full appearance-none cursor-pointer accent-[#F59E0B] border border-[#18181B]"
                />
              </div>

              <p className="text-[11px] text-[#52525B] bg-[#FBF5E6] p-2.5 rounded-xl border-2 border-[#18181B]">
                Pengaturan zoom &amp; geser diterapkan seragam ke seluruh slot photostrip.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* ── CENTER: LIVE CANVAS PREVIEW ── */}
      <div className="order-1 lg:order-2 flex-none h-[44dvh] sm:h-[46dvh] lg:h-auto lg:flex-1 flex flex-col items-center justify-center p-2.5 sm:p-4 lg:p-6 gap-2 lg:gap-3 lg:min-h-[500px] paper-grid relative">
        {/* Mobile floating quick action bar at top-right of preview */}
        <div className="lg:hidden absolute top-2.5 right-2.5 z-20 flex items-center gap-1.5">
          {isDemo && (
            <button
              onClick={() => navigate("/camera")}
              className="btn-tactile-sm px-2.5 py-1.5 bg-[#FFFDF7] text-[#18181B] rounded-full text-[11px] font-bold flex items-center gap-1"
            >
              <Camera size={12} className="text-[#1A75D2]" /> Kamera
            </button>
          )}
          <button
            onClick={handleProceed}
            className="btn-tactile-sm px-3 py-1.5 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-[11px] font-extrabold flex items-center gap-1"
          >
            Lanjut <ArrowRight size={13} />
          </button>
        </div>

        {/* Demo Mode Banner (Desktop) */}
        {isDemo && (
          <div className="hidden lg:flex bg-[#FFFDF7] border-2 border-[#18181B] shadow-[3px_3px_0_#18181B] rounded-2xl p-3 items-center justify-between gap-3 text-xs text-[#52525B] max-w-xl w-full">
            <span>
              <strong className="text-[#18181B]">Mode Pratinjau:</strong> Menampilkan contoh pose. Pilih bingkai &amp; stiker lalu ambil fotomu di Kamera.
            </span>
            <button
              onClick={() => navigate("/camera")}
              className="btn-tactile-sm px-4 py-1.5 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full font-extrabold whitespace-nowrap flex items-center gap-1.5"
            >
              <Camera size={13} /> Ambil Foto
            </button>
          </div>
        )}

        <div
          className="relative flex items-center justify-center py-1 lg:py-2 overflow-hidden max-h-[39dvh] sm:max-h-[41dvh] lg:max-h-[78vh]"
          ref={previewContainerRef}
        >
          {loading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#FBF5E6]/80 backdrop-blur-xs rounded-xl z-10 gap-2">
              <Loader2 className="animate-spin text-[#1A75D2]" size={30} />
              <span className="text-xs font-mono-tech font-bold text-[#18181B]">Menyiapkan Strip...</span>
            </div>
          )}
          <canvas
            ref={canvasRef}
            className="max-w-full rounded-xl shadow-[5px_5px_0_#18181B] border-2 border-[#18181B] transition-all max-h-[38dvh] sm:max-h-[40dvh] lg:max-h-[72vh] w-auto"
          />

          {/* ── Sticker Drag Overlay — touch-friendly (touchAction: none) ── */}
          {stickers.length > 0 && (
            <div
              className="absolute inset-0 rounded-xl"
              style={{ pointerEvents: "none", touchAction: "none" }}
              onPointerMove={handleStickerPointerMove}
              onPointerUp={handleStickerPointerUp}
              onPointerLeave={handleStickerPointerUp}
              onPointerCancel={handleStickerPointerUp}
            >
              {stickers.map((s) => {
                const isSelected = selectedStickerId === s.id;
                const hitSize = Math.max(28, Math.round((s.size ?? 48) * 0.65));
                return (
                  <div key={s.id} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "none" }}>
                    <div
                      style={{
                        position: "absolute",
                        left: `${s.x}%`,
                        top: `${s.y}%`,
                        width: `${hitSize}px`,
                        height: `${hitSize}px`,
                        transform: `translate(-50%, -50%) rotate(${s.rotation ?? 0}deg)`,
                        cursor: isSelected ? "grab" : "crosshair",
                        userSelect: "none",
                        touchAction: "none",
                        pointerEvents: "auto",
                        zIndex: isSelected ? 20 : 10,
                        boxSizing: "border-box",
                        border: isSelected ? "2px dashed #1A75D2" : "2px dashed transparent",
                        borderRadius: "4px",
                      }}
                      onPointerDown={(e) => handleStickerPointerDown(e, s.id)}
                      title={`Drag untuk pindah • Klik untuk pilih`}
                    />
                    {isSelected && (
                      <button
                        style={{
                          position: "absolute",
                          left: `${s.x}%`,
                          top: `${s.y}%`,
                          transform: `translate(calc(-50% + ${hitSize / 2}px - 9px), calc(-50% - ${hitSize / 2}px - 9px))`,
                          width: "20px",
                          height: "20px",
                          borderRadius: "50%",
                          background: "#DF2B23",
                          color: "#FFFDF7",
                          border: "1.5px solid #18181B",
                          cursor: "pointer",
                          fontSize: "11px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          pointerEvents: "auto",
                          touchAction: "none",
                          zIndex: 30,
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); removeSticker(s.id); setSelectedStickerId(null); }}
                        title="Hapus stiker"
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {selectedStickerId && (
            <div
              className="absolute inset-0 z-5"
              style={{ pointerEvents: "auto" }}
              onClick={() => setSelectedStickerId(null)}
            />
          )}
        </div>

        <button
          onClick={handleProceed}
          className="hidden lg:flex btn-tactile items-center gap-2 px-7 py-3 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full font-extrabold text-sm cursor-pointer"
        >
          Lanjut ke Hasil &amp; Cetak <ArrowRight size={17} />
        </button>
      </div>

      {/* ── RIGHT PANEL (Desktop only; rendered in mobile "Teks" tab above) ── */}
      <div className="hidden lg:flex lg:order-3 w-full lg:w-80 bg-[#FFFDF7] border-l-2 border-[#18181B] p-4 flex-col gap-5 overflow-y-auto max-h-[calc(100vh-56px)]">
        {renderTypographyControls()}
      </div>

      {/* Custom Frame Builder Modal */}
      <CustomFrameModal
        open={showCustomModal}
        onClose={() => setShowCustomModal(false)}
        onCreated={(theme) => {
          dispatch({ type: "ADD_CUSTOM_FRAME", payload: theme });
          setSelectedTheme(theme);
          dispatch({ type: "SET_FRAME", payload: { color: theme.color, themeId: theme.id } });
          setFrameCategory("custom");
        }}
      />
    </motion.div>
  );
}
