import { useRef, useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Camera, FlipHorizontal, ArrowRight, RotateCcw,
  Upload, SlidersHorizontal, X, Layers, Clock, Video,
  Smartphone, CheckCircle2, Zap, Maximize, Minimize, RotateCw,
  RefreshCw, Scan, Usb, Frame, Sparkles, ChevronDown, Check, Loader2,
  QrCode, Plus
} from "lucide-react";
import QRCode from "qrcode";
import Peer, { type DataConnection } from "peerjs";
import { usePhotobooth } from "../store/photoboothStore";
import { faceTracker, type FaceBox } from "../services/faceTracker";
import { FRAME_THEMES, resolveThemeImageUrl, type FrameTheme } from "../constants/frameThemes";
import { checkDslrStatus, captureDslrPhoto, getDslrPreviewUrl } from "../services/api";
import QrDownloadModal from "../components/QrDownloadModal";
import CustomFrameModal from "../components/CustomFrameModal";

// Color/screen overlay filter — applied independently on top of AI face filter
type ColorFilter = "normal" | "bw" | "vintage" | "dreamy" | "vignette" | "negative" | "pixel8bit" | "poster";
// Face AI filter — requires MediaPipe face tracking
type FaceFilter = "none" | "face_blur_bg" | "face_soft_blur" | "face_beauty" | "face_funny" | "face_spotlight";
// Legacy combined type (kept for applyLiveFilter signature compatibility)
type LiveFilter = ColorFilter | Exclude<FaceFilter, "none">;
type Mode = "single" | "burst3" | "burst4" | "quick";

const FACE_FILTERS: LiveFilter[] = ["face_blur_bg", "face_soft_blur", "face_beauty", "face_funny", "face_spotlight"];
// Color filters that require per-pixel live canvas processing in camera preview
const CANVAS_COLOR_FILTERS: ColorFilter[] = ["pixel8bit", "poster"];

function applyLiveFilter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  filter: LiveFilter,
  faceBoxes: FaceBox[] = [],
  blurK = 6   // blur radius (1–20), default 6
) {
  if (filter === "normal") return;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  if (filter === "bw") {
    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      d[i] = d[i + 1] = d[i + 2] = gray;
    }
  } else if (filter === "vintage") {
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.min(255, d[i] * 1.1 + 20);
      d[i + 1] = Math.min(255, d[i + 1] * 0.9 + 10);
      d[i + 2] = Math.min(255, d[i + 2] * 0.7);
    }
  } else if (filter === "dreamy") {
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.min(255, d[i] * 1.05 + 10);
      d[i + 1] = Math.min(255, d[i + 1] * 1.0 + 5);
      d[i + 2] = Math.min(255, d[i + 2] * 1.1 + 15);
    }
  } else if (filter === "vignette") {
    const cx = w / 2, cy = h / 2;
    const maxR = Math.sqrt(cx * cx + cy * cy);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
        const factor = Math.exp(-((r / maxR) ** 2) / (2 * 0.5 * 0.5));
        d[idx] *= factor;
        d[idx + 1] *= factor;
        d[idx + 2] *= factor;
      }
    }
  } else if (filter === "negative") {
    // Film negative inversion: s = 255 - r
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 255 - d[i];
      d[i + 1] = 255 - d[i + 1];
      d[i + 2] = 255 - d[i + 2];
    }
  } else if (filter === "pixel8bit") {
    // Mosaic pixelation + 8-bit palette quantization with resolution-proportional block size
    const block = Math.max(4, Math.round(Math.min(w, h) / 64));
    for (let by = 0; by < h; by += block) {
      const maxY = Math.min(h, by + block);
      const sy = Math.min(h - 1, by + (block >> 1));
      for (let bx = 0; bx < w; bx += block) {
        const maxX = Math.min(w, bx + block);
        const sx = Math.min(w - 1, bx + (block >> 1));
        const srcIdx = (sy * w + sx) * 4;
        const qR = Math.min(255, Math.round(d[srcIdx] / 36) * 36);
        const qG = Math.min(255, Math.round(d[srcIdx + 1] / 36) * 36);
        const qB = Math.min(255, Math.round(d[srcIdx + 2] / 36) * 36);
        for (let py = by; py < maxY; py++) {
          let rowOffset = (py * w + bx) * 4;
          for (let px = bx; px < maxX; px++) {
            d[rowOffset] = qR;
            d[rowOffset + 1] = qG;
            d[rowOffset + 2] = qB;
            rowOffset += 4;
          }
        }
      }
    }
  } else if (filter === "poster") {
    // Posterization (n=3 top bits per channel: 0, 32, 64, 96, 128, 160, 192, 224)
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i] & 0xe0;
      d[i + 1] = d[i + 1] & 0xe0;
      d[i + 2] = d[i + 2] & 0xe0;
    }
  } else if (filter === "face_blur_bg" && faceBoxes.length > 0) {
    // Build ellipse feathered mask (0=blur bg, 1=keep face sharp)
    // Using bigger padding to avoid cutting off hair/forehead/neck
    const mask = new Float32Array(w * h);
    for (const fb of faceBoxes) {
      const cx = fb.x + fb.w / 2;
      const cy = fb.y + fb.h / 2;
      const rx = fb.w / 2 * 1.55;   // wide enough for cheeks
      const ry = fb.h / 2 * 1.70;   // tall enough for hair + neck
      const feather = 0.30;
      const x0 = Math.max(0, Math.floor(cx - rx - 2));
      const y0 = Math.max(0, Math.floor(cy - ry - 2));
      const x1 = Math.min(w - 1, Math.ceil(cx + rx + 2));
      const y1 = Math.min(h - 1, Math.ceil(cy + ry + 2));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const dist = Math.sqrt(((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2);
          let alpha = 0;
          if (dist <= 1 - feather) { alpha = 1; }
          else if (dist < 1) { const t = (1 - dist) / feather; alpha = t * t * (3 - 2 * t); }
          if (alpha > mask[py * w + px]) mask[py * w + px] = alpha;
        }
      }
    }

    // Separable box blur using prefix sums -- O(n) per row/col, correct at all edges
    const k = Math.max(1, Math.round(blurK));
    const tmp = new Float32Array(w * h * 3);

    // Horizontal pass
    for (let y = 0; y < h; y++) {
      let sr = 0, sg = 0, sb = 0;
      // Build running prefix: sum pixels in [x-k .. x+k]
      // Initialize with pixels 0..k
      for (let ix = 0; ix <= Math.min(k, w - 1); ix++) {
        const p = (y * w + ix) * 4; sr += d[p]; sg += d[p+1]; sb += d[p+2];
      }
      let lo = 0, hi = Math.min(k, w - 1);
      for (let x = 0; x < w; x++) {
        // Extend right
        const newHi = Math.min(x + k, w - 1);
        while (hi < newHi) { hi++; const p = (y * w + hi) * 4; sr += d[p]; sg += d[p+1]; sb += d[p+2]; }
        // Shrink left
        const newLo = Math.max(x - k, 0);
        while (lo < newLo) { const p = (y * w + lo) * 4; sr -= d[p]; sg -= d[p+1]; sb -= d[p+2]; lo++; }
        const cnt = hi - lo + 1;
        const ti = (y * w + x) * 3; tmp[ti] = sr/cnt; tmp[ti+1] = sg/cnt; tmp[ti+2] = sb/cnt;
      }
    }

    // Vertical pass + blend with face mask
    for (let x = 0; x < w; x++) {
      let sr = 0, sg = 0, sb = 0;
      for (let iy = 0; iy <= Math.min(k, h - 1); iy++) {
        const ti = (iy * w + x) * 3; sr += tmp[ti]; sg += tmp[ti+1]; sb += tmp[ti+2];
      }
      let lo = 0, hi = Math.min(k, h - 1);
      for (let y = 0; y < h; y++) {
        const newHi = Math.min(y + k, h - 1);
        while (hi < newHi) { hi++; const ti = (hi * w + x) * 3; sr += tmp[ti]; sg += tmp[ti+1]; sb += tmp[ti+2]; }
        const newLo = Math.max(y - k, 0);
        while (lo < newLo) { const ti = (lo * w + x) * 3; sr -= tmp[ti]; sg -= tmp[ti+1]; sb -= tmp[ti+2]; lo++; }
        const cnt = hi - lo + 1;
        const faceA = mask[y * w + x];
        if (faceA >= 1) continue;
        const idx = (y * w + x) * 4;
        const blurR = sr/cnt, blurG = sg/cnt, blurB = sb/cnt;
        d[idx]   = blurR + (d[idx]   - blurR) * faceA;
        d[idx+1] = blurG + (d[idx+1] - blurG) * faceA;
        d[idx+2] = blurB + (d[idx+2] - blurB) * faceA;
      }
    }
  } else if (filter === "face_beauty" && faceBoxes.length > 0) {
    // Beauty: skin tone warmth + brightness boost + subtle contrast (NO blur)
    for (const fb of faceBoxes) {
      const pad = 10;
      const x0 = Math.max(0, Math.floor(fb.x) - pad);
      const y0 = Math.max(0, Math.floor(fb.y) - pad);
      const x1 = Math.min(w - 1, Math.floor(fb.x + fb.w) + pad);
      const y1 = Math.min(h - 1, Math.floor(fb.y + fb.h) + pad);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const idx = (y * w + x) * 4;
          const r = d[idx], g = d[idx + 1], b = d[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const lift = (v: number) => Math.min(255, v + (255 - v) * 0.08);
          d[idx]     = Math.min(255, lift(r) * 1.06 + lum * 0.02);
          d[idx + 1] = Math.min(255, lift(g) * 1.02);
          d[idx + 2] = Math.min(255, lift(b) * 0.95);
        }
      }
    }
  } else if (filter === "face_soft_blur" && faceBoxes.length > 0) {
    // Soft blur on face area -- separable blur with ellipse feathered mask
    const k = Math.max(1, Math.round(blurK));
    const tmp = new Float32Array(w * h * 3);

    // Horizontal pass (full image)
    for (let y = 0; y < h; y++) {
      let sr = 0, sg = 0, sb = 0;
      for (let ix = 0; ix <= Math.min(k, w - 1); ix++) {
        const p = (y * w + ix) * 4; sr += d[p]; sg += d[p+1]; sb += d[p+2];
      }
      let lo = 0, hi = Math.min(k, w - 1);
      for (let x = 0; x < w; x++) {
        const newHi = Math.min(x + k, w - 1);
        while (hi < newHi) { hi++; const p = (y * w + hi) * 4; sr += d[p]; sg += d[p+1]; sb += d[p+2]; }
        const newLo = Math.max(x - k, 0);
        while (lo < newLo) { const p = (y * w + lo) * 4; sr -= d[p]; sg -= d[p+1]; sb -= d[p+2]; lo++; }
        const cnt = hi - lo + 1;
        const ti = (y * w + x) * 3; tmp[ti] = sr/cnt; tmp[ti+1] = sg/cnt; tmp[ti+2] = sb/cnt;
      }
    }

    // Vertical pass + apply only inside face ellipse
    for (const fb of faceBoxes) {
      const cx = fb.x + fb.w / 2, cy = fb.y + fb.h / 2;
      const rx = fb.w / 2 * 1.1, ry = fb.h / 2 * 1.1;
      const feather = 0.25;
      const x0 = Math.max(0, Math.floor(cx - rx - 2));
      const y0 = Math.max(0, Math.floor(cy - ry - 2));
      const x1 = Math.min(w - 1, Math.ceil(cx + rx + 2));
      const y1 = Math.min(h - 1, Math.ceil(cy + ry + 2));
      for (let px = x0; px <= x1; px++) {
        let sr = 0, sg = 0, sb = 0;
        for (let iy = Math.max(0, y0 - k); iy <= Math.min(h-1, y0); iy++) {
          const ti = (iy * w + px) * 3; sr += tmp[ti]; sg += tmp[ti+1]; sb += tmp[ti+2];
        }
        let lo = Math.max(0, y0 - k), hi = Math.min(h-1, y0);
        for (let py = y0; py <= y1; py++) {
          const newHi = Math.min(py + k, h - 1);
          while (hi < newHi) { hi++; const ti = (hi * w + px) * 3; sr += tmp[ti]; sg += tmp[ti+1]; sb += tmp[ti+2]; }
          const newLo = Math.max(py - k, 0);
          while (lo < newLo) { const ti = (lo * w + px) * 3; sr -= tmp[ti]; sg -= tmp[ti+1]; sb -= tmp[ti+2]; lo++; }
          const cnt = hi - lo + 1;
          const dist = Math.sqrt(((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2);
          let alpha = 0;
          if (dist <= 1 - feather) { alpha = 1; }
          else if (dist < 1) { const t = (1 - dist) / feather; alpha = t * t * (3 - 2 * t); }
          if (alpha <= 0) continue;
          const idx = (py * w + px) * 4;
          d[idx]   = d[idx]   + (sr/cnt - d[idx])   * alpha;
          d[idx+1] = d[idx+1] + (sg/cnt - d[idx+1]) * alpha;
          d[idx+2] = d[idx+2] + (sb/cnt - d[idx+2]) * alpha;
        }
      }
    }
  } else if (filter === "face_funny" && faceBoxes.length > 0) {
    const copy = new Uint8ClampedArray(d);
    for (const fb of faceBoxes) {
      const fcx = fb.x + fb.w / 2;
      const fcy = fb.y + fb.h / 2;
      const scale = 1.35;
      const x0 = Math.max(0, Math.floor(fb.x));
      const y0 = Math.max(0, Math.floor(fb.y));
      const x1 = Math.min(w - 1, Math.floor(fb.x + fb.w));
      const y1 = Math.min(h - 1, Math.floor(fb.y + fb.h));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          // Sample from scaled-down source (magnify face)
          const sx = Math.round(fcx + (x - fcx) / scale);
          const sy = Math.round(fcy + (y - fcy) / scale);
          if (sx >= 0 && sx < w && sy >= 0 && sy < h) {
            const src = (sy * w + sx) * 4;
            const dst = (y * w + x) * 4;
            d[dst] = copy[src];
            d[dst + 1] = copy[src + 1];
            d[dst + 2] = copy[src + 2];
          }
        }
      }
    }
  } else if (filter === "face_spotlight") {
    // Spotlight: radial darkness around detected faces, or center if no faces
    const centers = faceBoxes.length > 0
      ? faceBoxes.map((fb) => ({ cx: fb.x + fb.w / 2, cy: fb.y + fb.h / 2, r: Math.max(fb.w, fb.h) * 0.75 }))
      : [{ cx: w / 2, cy: h / 2, r: Math.min(w, h) * 0.35 }];

    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const idx = (py * w + px) * 4;
        // Distance to nearest spotlight center (normalized)
        let minDist = Infinity;
        for (const { cx, cy, r } of centers) {
          const dist = Math.hypot(px - cx, py - cy) / r;
          if (dist < minDist) minDist = dist;
        }
        // Inside spotlight: slight brighten. Outside: darken strongly
        let factor: number;
        if (minDist <= 1.0) {
          factor = 1.0 + (1.0 - minDist) * 0.15; // slight brighten at center
        } else {
          // Smooth fade to 0.15 at edge
          factor = Math.max(0.12, 1.0 - (minDist - 1.0) * 0.6);
        }
        d[idx] = Math.min(255, d[idx] * factor);
        d[idx + 1] = Math.min(255, d[idx + 1] * factor);
        d[idx + 2] = Math.min(255, d[idx + 2] * factor);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

const COUNTDOWN_OPTIONS = [3, 5, 10];

export default function CameraPage() {
  const navigate = useNavigate();
  const { state, dispatch } = usePhotobooth();

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const liveRenderCanvasRef = useRef<HTMLCanvasElement>(null); // live face filter preview
  const viewportContainerRef = useRef<HTMLDivElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const peerRef = useRef<Peer | null>(null);
  const phoneConnRef = useRef<DataConnection | null>(null);
  const rafRef = useRef<number | null>(null);
  const faceBoxesRef = useRef<FaceBox[]>([]);
  // Mutable refs so the RAF loop always reads latest values without stale closure
  const isMirroredRef = useRef(true);
  const liveFilterRef = useRef<LiveFilter>("normal");
  const colorFilterRef = useRef<ColorFilter>("normal");

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => localStorage.getItem("pckv_camera_device_id") || ""
  );
  const [isMirrored, setIsMirrored] = useState(true);
  const [fitMode, setFitMode] = useState<"cover" | "contain">("cover");
  const [rotation, setRotation] = useState<number>(0);

  // Resolution display
  const [resolution, setResolution] = useState<string>("");

  // Phone Camera WebRTC state
  const [, setBoothPeerId] = useState<string>("");
  const [phoneConnected, setPhoneConnected] = useState(false);
  const [phoneFacingMode, setPhoneFacingMode] = useState<"environment" | "user">("environment");
  const [showPhoneModal, setShowPhoneModal] = useState(false);
  const [phoneQrUrl, setPhoneQrUrl] = useState<string>("");

  const allFrameThemes = [...state.customFrames, ...FRAME_THEMES];

  // Frame theme on camera
  const [showFrameDrawer, setShowFrameDrawer] = useState(false);
  const [showCustomFrameModal, setShowCustomFrameModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [selectedFrameTheme, setSelectedFrameTheme] = useState<FrameTheme>(() => {
    const combined = [...state.customFrames, ...FRAME_THEMES];
    if (state.photostripFrame?.themeId) {
      const byId = combined.find((f) => f.id === state.photostripFrame.themeId);
      if (byId) return byId;
    }
    const found = combined.find((f) => f.color.toLowerCase() === state.photostripFrame.color.toLowerCase());
    return found || FRAME_THEMES[0];
  });

  const [liveFilter, setLiveFilter] = useState<LiveFilter>("normal");
  const [colorFilter, setColorFilter] = useState<ColorFilter>("normal");
  const [faceFilter, setFaceFilter] = useState<FaceFilter>("none");
  const [blurStrength, setBlurStrength] = useState(6); // 1–20, default 6
  const blurStrengthRef = useRef(6);
  const [mode, setMode] = useState<Mode>("burst4");
  const [countdownSecs, setCountdownSecs] = useState(3);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [capturedPhotos, setCapturedPhotos] = useState<string[]>([]);
  const [flash, setFlash] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showCameraDropdown, setShowCameraDropdown] = useState(false);
  // Retake: null = normal capture; number = replace photo at that index
  const [retakeIndex, setRetakeIndex] = useState<number | null>(null);
  const retakeIndexRef = useRef<number | null>(null);

  // Face tracker
  const [faceBoxes, setFaceBoxes] = useState<FaceBox[]>([]);
  const [showFaceOverlay, setShowFaceOverlay] = useState(false);
  const [faceTrackerReady, setFaceTrackerReady] = useState(false);
  const [faceTrackerLoading, setFaceTrackerLoading] = useState(false);

  // Hybrid DSLR Mode (Sony A6000 / Canon EOS live preview + hardware shutter trigger via USB)
  const [dslrConnected, setDslrConnected] = useState(false);
  const [dslrModel, setDslrModel] = useState<string>("");
  const [dslrPreviewSupported, setDslrPreviewSupported] = useState(false);
  const [dslrPreviewFailed, setDslrPreviewFailed] = useState(false);
  const [dslrPreviewKey, setDslrPreviewKey] = useState(0);
  const [hybridMode, setHybridMode] = useState(true); // default true when camera connected
  const [isCapturingDslr, setIsCapturingDslr] = useState(false);
  const [dslrError, setDslrError] = useState<string | null>(null);
  const dslrImgRef = useRef<HTMLImageElement>(null);

  const dslrPreviewActive = dslrConnected && hybridMode && dslrPreviewSupported && !dslrPreviewFailed && !phoneConnected;

  // Periodic polling for DSLR USB connection
  useEffect(() => {
    let mounted = true;
    const pollDslr = async () => {
      try {
        const res = await checkDslrStatus();
        if (!mounted) return;
        setDslrConnected(res.connected);
        if (res.model) setDslrModel(res.model);
        setDslrPreviewSupported(Boolean(res.connected && res.preview_supported));
        if (res.connected) {
          setDslrPreviewFailed(false);
        }
      } catch {
        if (mounted) {
          setDslrConnected(false);
          setDslrPreviewSupported(false);
        }
      }
    };
    pollDslr();
    const interval = setInterval(pollDslr, 6000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, []);

  const targetCount = mode === "single" ? 1 : mode === "burst3" ? 3 : 4;

  // Face tracker auto-activates when AI face filter selected OR manual overlay ON
  const needsFaceTracker = faceFilter !== "none" || showFaceOverlay;
  const needsCanvasColorFilter = CANVAS_COLOR_FILTERS.includes(colorFilter);
  const showLiveCanvas = faceFilter !== "none" || needsCanvasColorFilter;

  // Combined liveFilter = faceFilter (if active) or colorFilter (for applyLiveFilter compat)
  // liveFilter state kept in sync for capture logic
  useEffect(() => {
    const combined: LiveFilter = faceFilter !== "none" ? (faceFilter as LiveFilter) : colorFilter;
    setLiveFilter(combined);
    liveFilterRef.current = combined;
    colorFilterRef.current = colorFilter;
  }, [faceFilter, colorFilter]);

  // Keep mutable refs in sync with state (avoid stale closures in RAF)
  useEffect(() => { isMirroredRef.current = isMirrored; }, [isMirrored]);
  useEffect(() => { blurStrengthRef.current = blurStrength; }, [blurStrength]);
  useEffect(() => { retakeIndexRef.current = retakeIndex; }, [retakeIndex]);

  // Clear live render canvas whenever neither face filter nor canvas color filter is active
  useEffect(() => {
    if (!showLiveCanvas) {
      const rc = liveRenderCanvasRef.current;
      if (rc) rc.getContext("2d")?.clearRect(0, 0, rc.width, rc.height);
    }
  }, [showLiveCanvas]);

  /* ── Face Tracker Init & RAF Loop ── */
  useEffect(() => {
    if (!needsFaceTracker) {
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
      setFaceBoxes([]);
      faceBoxesRef.current = [];
      const oc = overlayCanvasRef.current;
      if (oc) oc.getContext("2d")?.clearRect(0, 0, oc.width, oc.height);
      return;
    }

    let cancelled = false;

    const initAndRun = async () => {
      if (!faceTracker.isReady()) {
        setFaceTrackerLoading(true);
        const ok = await faceTracker.init();
        if (!ok || cancelled) { setFaceTrackerLoading(false); return; }
        setFaceTrackerReady(true);
        setFaceTrackerLoading(false);
      } else {
        setFaceTrackerReady(true);
      }

      let frame = 0;
      const loop = () => {
        if (cancelled) return;
        frame++;
        const video = videoRef.current;
        if (video && !video.paused && video.videoWidth > 0) {
          // 1. Detect faces every 3rd frame for performance
          if (frame % 3 === 0) {
            const boxes = faceTracker.detect(video);
            faceBoxesRef.current = boxes;
            setFaceBoxes(boxes);
          }
          // 2. Render live face + canvas color filter to canvas (every frame)
          drawLiveFilter(video);
          // 3. Draw scan overlay on top (every frame)
          drawScanOverlay(frame);
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    };

    initAndRun();
    return () => {
      cancelled = true;
      if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    };
  }, [needsFaceTracker]); // eslint-disable-line

  /* ── Lightweight Standalone Canvas Color Filter Loop (Poster / Pixel 8-Bit without MediaPipe) ── */
  useEffect(() => {
    if (needsFaceTracker || !needsCanvasColorFilter) return;
    let cancelled = false;
    let colorRafId = 0;

    const loop = () => {
      if (cancelled) return;
      const video = videoRef.current;
      if (video && !video.paused && video.videoWidth > 0) {
        drawLiveFilter(video);
      }
      colorRafId = requestAnimationFrame(loop);
    };
    colorRafId = requestAnimationFrame(loop);

    return () => {
      cancelled = true;
      cancelAnimationFrame(colorRafId);
    };
  }, [needsFaceTracker, needsCanvasColorFilter]); // eslint-disable-line

  /* ── Live filter render: draws video + face/canvas filters to visible canvas ── */
  const drawLiveFilter = useCallback((video: HTMLVideoElement) => {
    const canvas = liveRenderCanvasRef.current;
    if (!canvas) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;

    // Half raw resolution → 4× fewer pixels for 60fps performance, exact same aspect ratio as video
    const dw = Math.round(vw / 2);
    const dh = Math.round(vh / 2);

    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw;
      canvas.height = dh;
    }

    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    // Apply CSS-capable color filter on the canvas element so it stacks on top of face filter at zero cost
    const cf = colorFilterRef.current;
    const cssColorFilter =
      cf === "bw"       ? "grayscale(100%) contrast(110%)"
      : cf === "vintage"  ? "sepia(60%) contrast(115%) brightness(95%)"
      : cf === "dreamy"   ? "brightness(110%) saturate(125%) contrast(95%)"
      : cf === "negative" ? "invert(100%)"
      : "none";
    canvas.style.filter = cssColorFilter;

    // Draw full video frame 1:1 into canvas (CSS objectFit handles cover/contain positioning)
    ctx.drawImage(video, 0, 0, dw, dh);

    const currentFilter = liveFilterRef.current;
    const hasFaceFilter = FACE_FILTERS.includes(currentFilter);

    if (hasFaceFilter) {
      // Map faceBoxes directly: video pixel coords → canvas coords
      const scaleX = dw / vw;
      const scaleY = dh / vh;
      const scaledBoxes: FaceBox[] = faceBoxesRef.current.map((fb) => ({
        x: fb.x * scaleX,
        y: fb.y * scaleY,
        w: fb.w * scaleX,
        h: fb.h * scaleY,
      }));

      const blurPx = Math.round(blurStrengthRef.current * 1.5);

      if (currentFilter === "face_blur_bg") {
        ctx.filter = `blur(${blurPx}px)`;
        ctx.drawImage(video, 0, 0, dw, dh);
        ctx.filter = "none";
        if (scaledBoxes.length > 0) {
          ctx.save();
          ctx.beginPath();
          for (const fb of scaledBoxes) {
            ctx.ellipse(
              fb.x + fb.w / 2,
              fb.y + fb.h / 2,
              (fb.w / 2) * 1.55,
              (fb.h / 2) * 1.70,
              0,
              0,
              Math.PI * 2
            );
          }
          ctx.clip();
          ctx.drawImage(video, 0, 0, dw, dh);
          ctx.restore();
        }
      } else if (currentFilter === "face_soft_blur") {
        if (scaledBoxes.length > 0) {
          ctx.save();
          ctx.beginPath();
          for (const fb of scaledBoxes) {
            ctx.ellipse(
              fb.x + fb.w / 2,
              fb.y + fb.h / 2,
              (fb.w / 2) * 1.1,
              (fb.h / 2) * 1.1,
              0,
              0,
              Math.PI * 2
            );
          }
          ctx.clip();
          ctx.filter = `blur(${blurPx}px)`;
          ctx.drawImage(video, 0, 0, dw, dh);
          ctx.filter = "none";
          ctx.restore();
        }
      } else {
        // Apply other pixel face filters (beauty, funny, spotlight)
        applyLiveFilter(ctx, dw, dh, currentFilter, scaledBoxes, blurStrengthRef.current);
      }
    }

    // Apply pixel-based color filters (Pixel 8-Bit, Poster) on top so they render live both standalone and stacked with Face filters
    if (CANVAS_COLOR_FILTERS.includes(cf)) {
      applyLiveFilter(ctx, dw, dh, cf, []);
    }
  }, []);

  /* ── Draw animated scan overlay on canvas ── */
  const drawScanOverlay = useCallback((frame: number) => {
    const canvas = overlayCanvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video || video.videoWidth === 0) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const dw = Math.round(vw / 2);
    const dh = Math.round(vh / 2);
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw;
      canvas.height = dh;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, dw, dh);

    const boxes = faceBoxesRef.current;
    const hasFaces = boxes.length > 0;
    const mirrored = isMirroredRef.current;
    const scaleX = dw / vw;
    const scaleY = dh / vh;

    if (hasFaces) {
      for (const fb of boxes) {
        const rawX = fb.x * scaleX;
        const rawY = fb.y * scaleY;
        const rawW = fb.w * scaleX;
        const rawH = fb.h * scaleY;
        const bx = mirrored ? dw - rawX - rawW : rawX;
        const by = rawY;
        const bw = rawW;
        const bh = rawH;

        const ecx = bx + bw / 2;
        const ecy = by + bh / 2;
        const erx = (bw / 2) * 1.18;
        const ery = (bh / 2) * 1.22;

        const pulse = 0.75 + 0.25 * Math.sin(frame * 0.12);

        // Outer glow ellipse
        ctx.shadowColor = "#22c55e";
        ctx.shadowBlur = 14 * pulse;
        ctx.strokeStyle = `rgba(34, 197, 94, ${pulse * 0.5})`;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.ellipse(ecx, ecy, erx + 4, ery + 4, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Main ellipse ring
        ctx.shadowBlur = 8 * pulse;
        ctx.strokeStyle = `rgba(34, 197, 94, ${pulse})`;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([Math.PI * erx * 0.15, Math.PI * erx * 0.05]);
        ctx.lineDashOffset = -(frame * 1.5);
        ctx.beginPath();
        ctx.ellipse(ecx, ecy, erx, ery, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.shadowBlur = 0;

        // Label badge
        const label = "WAJAH TERDETEKSI";
        ctx.font = "bold 10px monospace";
        const tw = ctx.measureText(label).width;
        const badgeX = ecx - tw / 2 - 6;
        const badgeY = ecy - ery - 24;
        ctx.fillStyle = `rgba(34, 197, 94, ${pulse * 0.9})`;
        ctx.beginPath();
        ctx.roundRect(badgeX, badgeY, tw + 12, 16, 4);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.fillText(label, badgeX + 6, badgeY + 11);
      }
    } else {
      // Idle scan indicator
      const sweepY = (frame * 3) % (dh + 60) - 30;
      const scanGrad = ctx.createLinearGradient(0, sweepY - 20, 0, sweepY + 20);
      scanGrad.addColorStop(0, "rgba(251, 191, 36, 0)");
      scanGrad.addColorStop(0.5, "rgba(251, 191, 36, 0.55)");
      scanGrad.addColorStop(1, "rgba(251, 191, 36, 0)");
      ctx.fillStyle = scanGrad;
      ctx.fillRect(0, sweepY - 20, dw, 40);

      const L2 = 24;
      const p2 = 12;
      const pulse2 = 0.5 + 0.5 * Math.sin(frame * 0.08);
      ctx.strokeStyle = `rgba(251, 191, 36, ${0.6 + 0.4 * pulse2})`;
      ctx.lineWidth = 2;
      ctx.shadowColor = "#fbbf24";
      ctx.shadowBlur = 8;
      ctx.lineCap = "round";
      const corners: [number, number, number, number][] = [
        [p2, p2, 1, 1],
        [dw - p2, p2, -1, 1],
        [p2, dh - p2, 1, -1],
        [dw - p2, dh - p2, -1, -1],
      ];
      for (const [cx2, cy2, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx2 + dx * L2, cy2);
        ctx.lineTo(cx2, cy2);
        ctx.lineTo(cx2, cy2 + dy * L2);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    }
  }, []);

  /* ── 1. Enumerate Video Devices ── */
  const refreshDevices = useCallback(async () => {
    if (!navigator?.mediaDevices?.enumerateDevices) return;
    try {
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = allDevices.filter((d) => d.kind === "videoinput");
      setDevices(videoInputs);
      // Only auto-select if nothing selected yet
      setSelectedDeviceId((prev) => {
        if (!prev && videoInputs.length > 0) return videoInputs[0].deviceId;
        return prev;
      });
    } catch (err) {
      console.warn("Gagal membaca daftar perangkat kamera:", err);
    }
  }, []);

  /* ── 2. Start Camera Stream (Enhanced Quality) ── */
  const startCamera = useCallback(async (deviceIdToUse?: string) => {
    if (!navigator?.mediaDevices?.getUserMedia) {
      setCameraError(true);
      return;
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    const isMobilePortrait =
      typeof window !== "undefined" && window.innerHeight > window.innerWidth && window.innerWidth < 768;

    const videoConstraints: MediaTrackConstraints = deviceIdToUse
      ? isMobilePortrait
        ? {
            deviceId: { exact: deviceIdToUse },
            width: { ideal: 1080 },
            height: { ideal: 1440 },
            frameRate: { ideal: 30 },
          }
        : {
            deviceId: { exact: deviceIdToUse },
            width: { ideal: 3840, min: 1280 },
            height: { ideal: 2160, min: 720 },
            frameRate: { ideal: 60, min: 30 },
          }
      : isMobilePortrait
        ? {
            facingMode: "user",
            width: { ideal: 1080 },
            height: { ideal: 1440 },
            frameRate: { ideal: 30 },
          }
        : {
            facingMode: "user",
            width: { ideal: 3840, min: 1280 },
            height: { ideal: 2160, min: 720 },
            frameRate: { ideal: 60, min: 30 },
          };

    const tryGetStream = async (constraints: MediaStreamConstraints): Promise<MediaStream> => {
      return navigator.mediaDevices.getUserMedia(constraints);
    };

    try {
      let stream: MediaStream;
      try {
        stream = await tryGetStream({ video: videoConstraints, audio: false });
      } catch {
        console.warn("Primary camera constraints failed, falling back...");
        const fallbackW = isMobilePortrait ? 720 : 1920;
        const fallbackH = isMobilePortrait ? 1280 : 1080;
        stream = await tryGetStream({
          video: deviceIdToUse
            ? { deviceId: { exact: deviceIdToUse }, width: { ideal: fallbackW }, height: { ideal: fallbackH } }
            : { facingMode: "user", width: { ideal: fallbackW }, height: { ideal: fallbackH } },
          audio: false,
        });
      }

      localStreamRef.current = stream;

      // Apply advanced camera settings
      const track = stream.getVideoTracks()[0];
      if (track) {
        try {
          const caps = track.getCapabilities() as Record<string, unknown>;
          const applySettings: MediaTrackConstraints = {};
          if (caps.exposureMode) (applySettings as Record<string, unknown>).exposureMode = "continuous";
          if (caps.whiteBalanceMode) (applySettings as Record<string, unknown>).whiteBalanceMode = "continuous";
          if (caps.focusMode) (applySettings as Record<string, unknown>).focusMode = "continuous";
          if (Object.keys(applySettings).length > 0) {
            await track.applyConstraints(applySettings);
          }
        } catch {
          // Not all cameras support advanced settings
        }
      }

      if (videoRef.current && !remoteStreamRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute("playsinline", "true");
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play().catch(console.error);
          if (videoRef.current) {
            const vw = videoRef.current.videoWidth;
            const vh = videoRef.current.videoHeight;
            const fps = track?.getSettings().frameRate;
            setResolution(`${vw}×${vh}${fps ? ` • ${Math.round(fps)}fps` : ""}`);
            // Auto-switch to cover mode for portrait video on landscape screen
            if (vh > vw) {
              setFitMode("cover");
            }
          }
        };
        videoRef.current.play().catch(console.error);
      }

      setCameraError(false);
      refreshDevices();
    } catch (err) {
      console.error("Camera completely unavailable:", err);
      try {
        const fallback = await navigator.mediaDevices.getUserMedia({ video: true });
        localStreamRef.current = fallback;
        if (videoRef.current && !remoteStreamRef.current) {
          videoRef.current.srcObject = fallback;
          videoRef.current.play().catch(console.error);
          videoRef.current.onloadedmetadata = () => {
            if (videoRef.current) {
              setResolution(`${videoRef.current.videoWidth}×${videoRef.current.videoHeight}`);
            }
          };
        }
        setCameraError(false);
        refreshDevices();
      } catch {
        setCameraError(true);
      }
    }
  }, [refreshDevices]);

  /* ── 3. PeerJS Listener for Phone Camera ── */
  useEffect(() => {
    const randomId = `booth-${Math.random().toString(36).substring(2, 8)}`;
    setBoothPeerId(randomId);

    const peer = new Peer(randomId);
    peerRef.current = peer;

    peer.on("call", (call) => {
      call.answer();
      call.on("stream", (remotePhoneStream) => {
        if (localStreamRef.current) {
          localStreamRef.current.getTracks().forEach((t) => t.stop());
          localStreamRef.current = null;
        }
        remoteStreamRef.current = remotePhoneStream;
        if (videoRef.current) {
          videoRef.current.srcObject = remotePhoneStream;
          videoRef.current.setAttribute("playsinline", "true");
          videoRef.current.onloadedmetadata = () => {
            videoRef.current?.play().catch(console.error);
            if (videoRef.current) {
              setResolution(`${videoRef.current.videoWidth}×${videoRef.current.videoHeight} • 📱 HP`);
            }
          };
          videoRef.current.play().catch(console.error);
        }
        setPhoneConnected(true);
        setIsMirrored(false);
        setShowPhoneModal(false);
      });
    });

    peer.on("connection", (conn) => {
      phoneConnRef.current = conn;
      conn.on("data", (data: any) => {
        if (data?.type === "FACING_CHANGED" && data.facingMode) {
          setPhoneFacingMode(data.facingMode);
        }
      });
      conn.on("close", () => {
        phoneConnRef.current = null;
      });
    });

    const cleanPath = window.location.pathname.endsWith("/")
      ? window.location.pathname
      : `${window.location.pathname}/`;
    const remoteUrl = `${window.location.origin}${cleanPath}#/remote-camera?peer=${randomId}`;
    QRCode.toDataURL(remoteUrl, { margin: 1, width: 220 })
      .then((qr) => setPhoneQrUrl(qr))
      .catch(console.error);

    return () => {
      peer.destroy();
      remoteStreamRef.current?.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (phoneConnected && remoteStreamRef.current && videoRef.current) {
      videoRef.current.srcObject = remoteStreamRef.current;
      videoRef.current.play().catch(console.error);
    }
  }, [phoneConnected]);

  /* ── 4. Lifecycle ── */
  useEffect(() => {
    let isCancelled = false;
    if (!phoneConnected) {
      startCamera(selectedDeviceId || undefined).then(() => {
        if (isCancelled && localStreamRef.current) {
          localStreamRef.current.getTracks().forEach((t) => t.stop());
          localStreamRef.current = null;
        }
      });
    }
    const handleDeviceChange = () => refreshDevices();
    if (navigator?.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener("devicechange", handleDeviceChange);
    }
    return () => {
      isCancelled = true;
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      if (navigator?.mediaDevices?.removeEventListener) {
        navigator.mediaDevices.removeEventListener("devicechange", handleDeviceChange);
      }
    };
  }, [selectedDeviceId, startCamera, refreshDevices, phoneConnected]);

  const handleSelectCamera = (deviceId: string) => {
    // Stop ALL active streams before switching so the camera hardware is released
    // (critical for external cameras like Sony A6000 via Imaging Edge)
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    }
    setPhoneConnected(false);
    setSelectedDeviceId(deviceId);
    localStorage.setItem("pckv_camera_device_id", deviceId);
    const chosenLabel = devices.find((d) => d.deviceId === deviceId)?.label || "";
    if (/back|rear|environment/i.test(chosenLabel)) {
      setIsMirrored(false);
    } else if (/front|user|selfie/i.test(chosenLabel)) {
      setIsMirrored(true);
    }
  };

  // Flip front/back camera (works for phone remote stream, multi-device switcher, or facingMode)
  const handleFlipPhoneCamera = useCallback(async () => {
    // 1. If connected to phone camera via PeerJS: signal the phone to toggle front/back
    if (phoneConnected && phoneConnRef.current) {
      try {
        phoneConnRef.current.send({ type: "FLIP_CAMERA" });
        setPhoneFacingMode((prev) => (prev === "environment" ? "user" : "environment"));
        return;
      } catch (e) {
        console.warn("Failed to send FLIP_CAMERA to phone:", e);
      }
    }

    // 2. If multiple local cameras exist on Mac/PC/mobile: cycle through them
    if (devices.length > 1) {
      const currentIdx = devices.findIndex((d) => d.deviceId === selectedDeviceId);
      const nextIdx = (currentIdx + 1) % devices.length;
      handleSelectCamera(devices[nextIdx].deviceId);
      return;
    }

    // 3. Fallback: try switching facingMode on current local stream
    if (!videoRef.current) return;
    const currentStream = localStreamRef.current;
    if (!currentStream) return;
    const track = currentStream.getVideoTracks()[0];
    const settings = track?.getSettings() as (MediaTrackSettings & { facingMode?: string }) | undefined;
    const currentFacing = settings?.facingMode || "user";
    const nextFacing = currentFacing === "user" ? "environment" : "user";
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: nextFacing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      currentStream.getVideoTracks().forEach((t) => t.stop());
      localStreamRef.current = newStream;
      videoRef.current.srcObject = newStream;
      videoRef.current.play().catch(console.error);
    } catch {
      try {
        const newStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: nextFacing },
          audio: false,
        });
        currentStream.getVideoTracks().forEach((t) => t.stop());
        localStreamRef.current = newStream;
        videoRef.current.srcObject = newStream;
        videoRef.current.play().catch(console.error);
      } catch (err) {
        console.warn("Cannot flip camera:", err);
      }
    }
  }, [phoneConnected, devices, selectedDeviceId]);

  /* ── Shared WYSIWYG Frame Capture Helper (matches mobile/desktop cover viewport) ── */
  const captureCurrentFrameBase64 = useCallback((): string | null => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return null;

    const rawW = video.videoWidth || 1920;
    const rawH = video.videoHeight || 1080;
    const isSideways = rotation % 180 !== 0;
    const rotW = isSideways ? rawH : rawW;
    const rotH = isSideways ? rawW : rawH;

    // In "cover" mode, match visible viewport framing so portrait phone shots don't jump unexpectedly
    let outW = rotW;
    let outH = rotH;
    const container = viewportContainerRef.current;
    if (fitMode === "cover" && container && container.clientWidth > 0 && container.clientHeight > 0) {
      const viewRatio = Math.max(0.58, Math.min(1.85, container.clientWidth / container.clientHeight));
      const rotRatio = rotW / rotH;
      if (Math.abs(rotRatio - viewRatio) > 0.12) {
        if (rotRatio > viewRatio) {
          outW = Math.round(rotH * viewRatio);
          outH = rotH;
        } else {
          outW = rotW;
          outH = Math.round(rotW / viewRatio);
        }
      }
    }

    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    const isFaceFilter = FACE_FILTERS.includes(liveFilter);
    const liveCanvas = liveRenderCanvasRef.current;
    const source: HTMLCanvasElement | HTMLVideoElement =
      isFaceFilter && liveCanvas && liveCanvas.width > 0 ? liveCanvas : video;

    ctx.save();
    ctx.translate(outW / 2, outH / 2);
    if (rotation !== 0) ctx.rotate((rotation * Math.PI) / 180);
    if (isMirrored) ctx.scale(-1, 1);
    ctx.drawImage(source, -rawW / 2, -rawH / 2, rawW, rawH);
    ctx.restore();

    if (isFaceFilter) {
      // Canvas-based color filters were already drawn onto liveCanvas; CSS-only filters must be applied here
      const alreadyBakedOnLiveCanvas = source === liveCanvas && CANVAS_COLOR_FILTERS.includes(colorFilter);
      if (colorFilter !== "normal" && !alreadyBakedOnLiveCanvas) {
        applyLiveFilter(ctx, canvas.width, canvas.height, colorFilter as LiveFilter, []);
      }
    } else {
      applyLiveFilter(ctx, canvas.width, canvas.height, liveFilter, []);
    }

    return canvas.toDataURL("image/png", 1.0).split(",")[1];
  }, [fitMode, isMirrored, liveFilter, colorFilter, rotation]);

  /* ── Grab current frame from DSLR MJPEG live view <img> (Canon, never laptop webcam) ── */
  const grabDslrLiveViewFrame = useCallback((): string | null => {
    const img = dslrImgRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return null;
    try {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0);
      return c.toDataURL("image/jpeg", 0.95).split(",")[1];
    } catch (err) {
      console.warn("Cannot read DSLR live view frame:", err);
      return null;
    }
  }, []);

  /* ── 5. Capture Photo ── */
  const capturePhoto = useCallback(async () => {
    const commitCapturedPhoto = (b64: string, flashMs: number) => {
      // Capture retake index synchronously before resetting the ref so React's async state updater reads the intended slot.
      const targetRetakeIdx = retakeIndexRef.current;
      retakeIndexRef.current = null;
      setRetakeIndex(null);

      setFlash(true);
      setTimeout(() => setFlash(false), flashMs);

      setCapturedPhotos((prev) => {
        if (targetRetakeIdx !== null && targetRetakeIdx >= 0 && targetRetakeIdx < prev.length) {
          const next = [...prev];
          next[targetRetakeIdx] = b64;
          return next;
        }
        return [...prev, b64];
      });

      dispatch({
        type: "ADD_GALLERY_ITEM",
        payload: {
          id: `photo-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          thumbnail: b64,
          fullImage: b64,
          createdAt: new Date().toISOString(),
          filters: liveFilter !== "normal" ? [{ id: liveFilter, filterType: liveFilter, params: {} }] : [],
          itemType: "photo",
        },
      });
    };

    // ── Hybrid Mode: Trigger hardware shutter on Sony A6000 / Canon T5 via USB ──
    // IMPORTANT: When DSLR is active we NEVER fall back to the laptop webcam.
    if (hybridMode && dslrConnected) {
      // Snapshot the current Canon live-view frame BEFORE the preview <img> unmounts (used as fallback)
      const liveViewFallback = grabDslrLiveViewFrame();
      setIsCapturingDslr(true);
      setDslrError(null);
      let errMsg = "";
      try {
        const dslrRes = await captureDslrPhoto();
        if (dslrRes.success && dslrRes.image) {
          commitCapturedPhoto(dslrRes.image, 220);
          setIsCapturingDslr(false);
          setDslrPreviewKey((k) => k + 1);
          return;
        }
        errMsg = dslrRes.error || "Shutter DSLR gagal";
      } catch (err) {
        errMsg = err instanceof Error ? err.message : String(err);
      }
      console.warn("DSLR shutter failed:", errMsg);
      setIsCapturingDslr(false);
      setDslrPreviewKey((k) => k + 1);

      if (liveViewFallback) {
        setDslrError(`Shutter DSLR gagal (${errMsg}). Foto diambil dari live view kamera DSLR.`);
        commitCapturedPhoto(liveViewFallback, 180);
      } else {
        setDslrError(`Shutter DSLR gagal: ${errMsg}`);
      }
      setTimeout(() => setDslrError(null), 7000);
      return;
    }

    const b64 = captureCurrentFrameBase64();
    if (!b64) return;
    commitCapturedPhoto(b64, 180);
  }, [captureCurrentFrameBase64, grabDslrLiveViewFrame, liveFilter, dispatch, hybridMode, dslrConnected]);

  /* ── 6. Video Recording ── */
  const startRecordingVideo = useCallback(() => {
    const activeStream = remoteStreamRef.current || localStreamRef.current;
    if (!activeStream) return;
    try {
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(activeStream, {
        mimeType: MediaRecorder.isTypeSupported("video/webm") ? "video/webm" : "",
      });
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: "video/webm" });
        const videoUrl = URL.createObjectURL(blob);
        dispatch({ type: "SET_SESSION_VIDEO", payload: videoUrl });
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
    } catch (err) {
      console.warn("MediaRecorder tidak didukung:", err);
    }
  }, [dispatch]);

  const stopRecordingVideo = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
      mediaRecorderRef.current.stop();
    }
  }, []);

  /* ── Auto-pick friendly layout for shot count & portrait mobile shots ── */
  const applyRecommendedLayout = useCallback(
    async (photos: string[]) => {
      if (photos.length === 1) {
        dispatch({ type: "SET_LAYOUT", payload: "singleCard" });
        return;
      }
      if (photos.length === 3) {
        dispatch({ type: "SET_LAYOUT", payload: "strip3" });
        return;
      }
      if (photos.length >= 4) {
        const first = photos[0];
        const isPortrait = await new Promise<boolean>((resolve) => {
          const img = new window.Image();
          img.onload = () => resolve(img.height > img.width * 1.08);
          img.onerror = () => resolve(false);
          img.src = first.startsWith("data:") ? first : `data:image/png;base64,${first}`;
        });
        if (isPortrait) {
          dispatch({ type: "SET_LAYOUT", payload: "grid2x2portrait" });
        }
      }
    },
    [dispatch]
  );

  /* ── 7. Shutter Logic ── */
  const handleShutter = useCallback(() => {
    // In retake mode: allow clicking shutter even if full, to replace the selected photo
    const isRetakeMode = retakeIndexRef.current !== null;
    if (countdown !== null) return;
    if (!isRetakeMode && capturedPhotos.length >= targetCount) return;
    if (capturedPhotos.length === 0 && !isRetakeMode) startRecordingVideo();

    if (mode === "quick") {
      let currentShot = 0;
      const quickPhotos: string[] = []; // collect locally (avoid stale state closure)
      const takeNextShot = () => {
        let c = 3;
        setCountdown(c);
        const timerId = setInterval(() => {
          c -= 1;
          if (c <= 0) {
            clearInterval(timerId);
            setCountdown(null);

            const b64 = captureCurrentFrameBase64();
            if (b64) {
              quickPhotos.push(b64);
              setFlash(true);
              setTimeout(() => setFlash(false), 180);
            }

            currentShot += 1;
            if (currentShot < 4) {
              setTimeout(takeNextShot, 1200);
            } else {
              stopRecordingVideo();
              dispatch({ type: "SET_CAPTURED_PHOTOS", payload: quickPhotos });
              applyRecommendedLayout(quickPhotos).then(() => {
                setTimeout(() => navigate("/photostrip"), 350);
              });
            }
          } else {
            setCountdown(c);
          }
        }, 1000);
      };
      takeNextShot();
      return;
    }

    let c = countdownSecs;
    setCountdown(c);
    const id = setInterval(() => {
      c -= 1;
      if (c <= 0) {
        clearInterval(id);
        setCountdown(null);
        capturePhoto();
        if (!isRetakeMode && capturedPhotos.length + 1 >= targetCount) stopRecordingVideo();
      } else {
        setCountdown(c);
      }
    }, 1000);
  }, [
    countdown,
    capturedPhotos.length,
    targetCount,
    countdownSecs,
    capturePhoto,
    captureCurrentFrameBase64,
    applyRecommendedLayout,
    mode,
    startRecordingVideo,
    stopRecordingVideo,
    navigate,
    dispatch,
  ]);

  const handleRetake = () => {
    setCapturedPhotos([]);
    setRetakeIndex(null);
    retakeIndexRef.current = null;
    dispatch({ type: "SET_SESSION_VIDEO", payload: null });
  };

  const handleRetakePhoto = (index: number) => {
    // Enter retake mode: next shutter replaces photo[index] instead of pushing
    setRetakeIndex(index);
    retakeIndexRef.current = index;
  };

  const handleCancelRetake = () => {
    setRetakeIndex(null);
    retakeIndexRef.current = null;
  };

  // Primary: go directly to Photostrip Editor (Frames, Stickers, Mix Fonts)
  const handleProceed = async () => {
    dispatch({ type: "SET_CAPTURED_PHOTOS", payload: capturedPhotos });
    await applyRecommendedLayout(capturedPhotos);
    navigate("/photostrip");
  };

  // Optional: go to DSP Filter Studio
  const handleProceedStudio = () => {
    dispatch({ type: "SET_CAPTURED_PHOTOS", payload: capturedPhotos });
    navigate("/studio");
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const photos: string[] = [];
    for (const file of Array.from(files)) {
      const b64 = await new Promise<string>((res, rej) => {
        const reader = new FileReader();
        reader.onload = (ev) => res((ev.target?.result as string).split(",")[1]);
        reader.onerror = rej;
        reader.readAsDataURL(file);
      });
      photos.push(b64);
    }
    dispatch({ type: "SET_CAPTURED_PHOTOS", payload: photos });
    navigate("/photostrip");
  };

  // Camera source label — prefer live track label (always populated after getUserMedia)
  // then fall back to device list label (which requires permission to show names).
  const liveTrackLabel = localStreamRef.current?.getVideoTracks()[0]?.label?.replace(/\(.*?\)/g, "").trim();
  const activeDevice = devices.find((d) => d.deviceId === selectedDeviceId);
  const cleanActiveDeviceLabel = (liveTrackLabel || activeDevice?.label?.replace(/\(.*?\)/g, "").trim()) ?? "";
  const cameraSourceLabel = phoneConnected
    ? "📱 HP Wireless"
    : cleanActiveDeviceLabel
    ? `${/external|usb|sony|canon|capture|obs/i.test(cleanActiveDeviceLabel) ? "🎥" : "📷"} ${cleanActiveDeviceLabel}`
    : "💻 Laptop Cam";

  // CSS filter for video element — uses colorFilter (independent of face filter)
  // When live canvas active (face filter or pixel canvas filter), CSS is applied to canvas in drawLiveFilter
  const videoCssFilter =
    colorFilter === "bw"
      ? "grayscale(100%) contrast(110%)"
      : colorFilter === "vintage"
      ? "sepia(60%) contrast(115%) brightness(95%)"
      : colorFilter === "dreamy"
      ? "brightness(110%) saturate(125%) contrast(95%)"
      : colorFilter === "negative"
      ? "invert(100%)"
      : "none";

  const isSideways = rotation % 180 !== 0;
  const viewportStyle: React.CSSProperties = {
    position: "absolute",
    top: "50%",
    left: "50%",
    width: isSideways ? "calc(100dvh - 56px)" : "100%",
    height: isSideways ? "100vw" : "100%",
    maxWidth: isSideways ? "calc(100dvh - 56px)" : "100%",
    maxHeight: isSideways ? "100vw" : "100%",
    transform: `translate(-50%, -50%) rotate(${rotation}deg) ${isMirrored ? "scaleX(-1)" : ""}`,
    objectFit: fitMode,
  };

  return (
    <motion.div
      ref={viewportContainerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="relative w-full bg-[#121215] overflow-hidden"
      style={{ height: "calc(100dvh - 56px)" }}
    >
      {/* ── Video Viewfinder (hidden visually when live render canvas or DSLR live preview active) ── */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className="absolute transition-all duration-200"
        style={{
          ...viewportStyle,
          filter: videoCssFilter,
          // When face filter, canvas color filter, or DSLR MJPEG preview is active: hide webcam video
          opacity: showLiveCanvas || dslrPreviewActive ? 0 : 1,
          pointerEvents: "none",
        }}
      />

      {/* ── Direct DSLR USB Live Preview (MJPEG from local bridge: digiCamControl / gphoto2) ── */}
      {dslrPreviewActive && !isCapturingDslr && (
        <img
          ref={dslrImgRef}
          key={dslrPreviewKey}
          src={`${getDslrPreviewUrl()}?t=${dslrPreviewKey}`}
          alt={dslrModel || "DSLR Live Preview"}
          crossOrigin="anonymous"
          onError={() => setDslrPreviewFailed(true)}
          className="absolute transition-all duration-200 object-cover select-none"
          style={{
            ...viewportStyle,
            filter: videoCssFilter,
            zIndex: 7,
            pointerEvents: "none",
          }}
        />
      )}

      {/* ── Live Filter Render Canvas (replaces video when face or pixel canvas filter active) ── */}
      {/* Canvas does NOT support objectFit — we use same style as video so it overlaps exactly */}
      <canvas
        ref={liveRenderCanvasRef}
        className="absolute pointer-events-none"
        style={{
          ...viewportStyle,
          // Override transform: canvas content is already cover-cropped internally, no CSS scaleX needed here
          // (mirror is done by drawLiveFilter flipping srcX)
          // canvas.style.filter is set dynamically in drawLiveFilter to apply CSS colorFilter on top
          opacity: showLiveCanvas ? 1 : 0,
          transition: "opacity 0.2s",
          zIndex: 8,
        }}
      />

      {/* ── Face Scan Overlay Canvas (always visible when face filter active) ── */}
      {/* NOTE: overlay canvas uses NO CSS scaleX mirror — face coords are flipped manually in drawScanOverlay */}
      <canvas
        ref={overlayCanvasRef}
        className="absolute pointer-events-none z-10"
        style={{
          // Same size/position as video but WITHOUT scaleX(-1) — text stays readable
          ...viewportStyle,
          transform: rotation % 180 !== 0
            ? `translate(-50%, -50%) rotate(${rotation}deg)`
            : `translate(-50%, -50%)`,
          opacity: needsFaceTracker ? 1 : 0,
          transition: "opacity 0.3s",
        }}
      />

      {/* ── Face Scan Status Badge (top-center, only when face filter active) ── */}
      {needsFaceTracker && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
          {faceTrackerLoading ? (
            <div className="flex items-center gap-2 bg-black/70 backdrop-blur-md border border-yellow-500/40 text-yellow-300 text-xs font-mono px-3 py-1.5 rounded-full shadow-lg">
              <span className="inline-block animate-spin">⟳</span>
              Memuat AI Face Detector...
            </div>
          ) : faceBoxes.length > 0 ? (
            <div className="flex items-center gap-1.5 bg-black/70 backdrop-blur-md border border-green-500/50 text-green-300 text-xs font-mono px-3 py-1.5 rounded-full shadow-lg">
              <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse inline-block" />
              {faceBoxes.length} WAJAH TERDETEKSI
            </div>
          ) : faceTrackerReady ? (
            <div className="flex items-center gap-1.5 bg-black/70 backdrop-blur-md border border-yellow-500/40 text-yellow-300 text-xs font-mono px-3 py-1.5 rounded-full shadow-lg">
              <span className="w-2 h-2 rounded-full bg-yellow-400 animate-ping inline-block" />
              MEMINDAI WAJAH...
            </div>
          ) : null}
        </div>
      )}

      {/* Vignette Overlay */}
      {liveFilter === "vignette" && (
        <div
          className="absolute inset-0 pointer-events-none z-10"
          style={{ background: "radial-gradient(circle at center, transparent 40%, rgba(0,0,0,0.75) 100%)" }}
        />
      )}

      {/* face_spotlight live CSS approximation (darkens edges) */}
      {liveFilter === "face_spotlight" && (
        <div
          className="absolute inset-0 pointer-events-none z-[9]"
          style={{ background: "radial-gradient(ellipse 55% 65% at 50% 45%, transparent 0%, rgba(0,0,0,0.78) 100%)" }}
        />
      )}

      {/* Off-screen canvas for snapshots */}
      <canvas ref={canvasRef} className="hidden" />

      {/* Flash */}
      <AnimatePresence>
        {flash && (
          <motion.div
            className="absolute inset-0 bg-white z-30 pointer-events-none"
            initial={{ opacity: 0.9 }} animate={{ opacity: 0 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          />
        )}
      </AnimatePresence>

      {/* DSLR Shutter Capturing Indicator */}
      <AnimatePresence>
        {isCapturingDslr && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="absolute inset-0 z-28 flex flex-col items-center justify-center bg-black/60 backdrop-blur-xs gap-3 pointer-events-none"
          >
            <div className="w-16 h-16 rounded-full bg-amber-500/20 border-2 border-amber-400 flex items-center justify-center animate-pulse shadow-lg">
              <Camera size={32} className="text-amber-400" />
            </div>
            <div className="bg-black/80 px-4 py-2 rounded-xl border border-amber-500/40 text-center shadow-xl">
              <div className="text-sm font-bold text-amber-300 flex items-center gap-2">
                <Loader2 size={16} className="animate-spin text-amber-400" />
                <span>Menjepret dengan {dslrModel || "DSLR"}...</span>
              </div>
              <div className="text-[11px] text-gray-300 mt-0.5 font-mono">Resolusi tinggi (24MP) sedang diproses</div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* DSLR shutter error banner */}
      {dslrError && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-40 max-w-[90%] bg-red-600/90 text-white text-xs font-bold px-4 py-2 rounded-xl shadow-lg">
          {dslrError}
        </div>
      )}

      {/* Error Fallback (skip if DSLR USB live preview is active) */}
      {cameraError && !dslrPreviewActive && (
        <div className="absolute inset-0 flex flex-col items-center justify-center paper-grid bg-[#FBF5E6]/95 z-20 gap-4 text-center p-6">
          <div className="w-16 h-16 rounded-2xl bg-[#F7E9C6] border-2 border-[#18181B] shadow-[3px_3px_0_#18181B] flex items-center justify-center">
            <Camera size={32} className="text-[#18181B]" />
          </div>
          <h2 className="text-[#18181B] text-xl font-black">Kamera Tidak Terdeteksi / Izin Diblokir</h2>
          <p className="text-[#52525B] text-sm font-medium max-w-md">
            {!navigator?.mediaDevices?.getUserMedia
              ? "Browser memblokir kamera karena dibuka via IP HTTP lokal. Buka melalui http://localhost:5173"
              : "Pastikan webcam laptop atau kamera eksternal sudah terpasang dan izin kamera diizinkan."}
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            {window.location.hostname !== "localhost" && (
              <button
                onClick={() => { window.location.href = window.location.href.replace(window.location.hostname, "localhost"); }}
                className="btn-tactile px-5 py-2.5 bg-[#F59E0B] hover:bg-[#EA8C00] rounded-full text-[#18181B] text-sm font-extrabold"
              >
                Buka via Localhost
              </button>
            )}
            <button onClick={() => setShowPhoneModal(true)} className="btn-tactile flex items-center gap-2 px-5 py-2.5 bg-[#1A75D2] rounded-full text-white text-sm font-bold">
              <Smartphone size={18} /> Sambungkan Kamera HP
            </button>
            <label className="btn-tactile flex items-center gap-2 px-5 py-2.5 bg-[#FFFDF7] hover:bg-[#F7E9C6] rounded-full text-[#18181B] text-sm font-bold cursor-pointer">
              <Upload size={18} /> Unggah Foto
              <input type="file" accept="image/*" multiple className="hidden" onChange={handleFileUpload} />
            </label>
          </div>
        </div>
      )}

      {/* Viewfinder Framing Corner Marks */}
      <div className="pointer-events-none absolute inset-4 sm:inset-6 z-[11]">
        <span className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-[#FFFDF7]/45" />
        <span className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-[#FFFDF7]/45" />
        <span className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-[#FFFDF7]/45" />
        <span className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-[#FFFDF7]/45" />
      </div>

      {/* Top HUD Bar: Left status + Right quick actions (responsive, collision-free on mobile) */}
      <div className="absolute top-3 left-3 right-3 z-20 flex items-start justify-between gap-2 pointer-events-none">
        {/* Top-Left: Shot counter + resolution (desktop) + camera switcher */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap min-w-0 flex-1 pointer-events-auto">
          <div className="bg-[#FFFDF7] text-[#18181B] text-[11px] sm:text-xs font-mono-tech font-bold px-2.5 sm:px-3 py-1.5 rounded-full border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#DF2B23] border border-[#18181B]" />
            {mode === "quick" ? "QUICK 4×" : `${capturedPhotos.length}/${targetCount}`}
          </div>
          {resolution && (
            <div className="hidden md:block bg-[#FFFDF7] text-[#52525B] text-[11px] font-mono-tech font-semibold px-2.5 py-1.5 rounded-full border-2 border-[#18181B] shadow-[2px_2px_0_#18181B]">
              {resolution}
            </div>
          )}

          {/* ── Camera Switcher Dropdown ── */}
          {!phoneConnected && devices.length > 0 && (
            <div className="relative min-w-0 max-w-full">
              <button
                onClick={() => setShowCameraDropdown((p) => !p)}
                className={`btn-tactile-sm max-w-full min-w-0 flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-bold ${
                  showCameraDropdown
                    ? "bg-[#F59E0B] text-[#18181B]"
                    : "bg-[#FFFDF7] text-[#18181B] hover:bg-[#F7E9C6]"
                }`}
                title="Ganti kamera"
              >
                <Video size={12} className="flex-shrink-0" />
                <span className="max-w-[95px] sm:max-w-[140px] truncate">
                  {devices.find((d) => d.deviceId === selectedDeviceId)?.label?.replace(/\(.*?\)/g, "").trim() || "Kamera"}
                </span>
                <ChevronDown size={11} className={`flex-shrink-0 transition-transform ${showCameraDropdown ? "rotate-180" : ""}`} />
              </button>

              <AnimatePresence>
                {showCameraDropdown && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.97 }}
                    transition={{ duration: 0.14 }}
                    className="absolute top-full left-0 mt-2 min-w-[230px] max-w-[85vw] sm:max-w-[300px] bg-[#FFFDF7] border-2 border-[#18181B] shadow-[4px_4px_0_#18181B] rounded-2xl overflow-hidden z-50"
                  >
                    <div className="flex items-center justify-between px-3.5 py-2 border-b-2 border-[#18181B] bg-[#F7E9C6]">
                      <span className="text-[10px] text-[#18181B] font-mono-tech font-bold uppercase tracking-widest">Pilih Kamera</span>
                      <button
                        onClick={async () => { await refreshDevices(); }}
                        className="text-[#18181B] hover:text-[#1A75D2] transition-colors"
                        title="Refresh daftar kamera"
                      >
                        <RefreshCw size={12} />
                      </button>
                    </div>

                    <div className="py-1 max-h-56 overflow-y-auto">
                      {devices.map((device, idx) => {
                        const isActive = device.deviceId === selectedDeviceId;
                        const label = device.label || `Kamera ${idx + 1}`;
                        const isExternal = /external|usb|sony|canon|imaging edge|capture|cam link|hdmi/i.test(label);
                        return (
                          <button
                            key={device.deviceId}
                            onClick={() => {
                              handleSelectCamera(device.deviceId);
                              setShowCameraDropdown(false);
                            }}
                            className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors ${
                              isActive
                                ? "bg-[#F59E0B]/25 text-[#18181B] font-bold"
                                : "text-[#52525B] hover:bg-[#FBF5E6] hover:text-[#18181B]"
                            }`}
                          >
                            <Video size={13} className={isActive ? "text-[#1A75D2] flex-shrink-0" : "flex-shrink-0"} />
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-bold truncate">{label}</p>
                              {isExternal && (
                                <p className="text-[10px] text-[#169C5B] font-mono-tech font-bold">USB / EKSTERNAL</p>
                              )}
                            </div>
                            {isActive && (
                              <Check size={14} className="text-[#169C5B] flex-shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="px-3.5 py-2 border-t-2 border-[#18181B] bg-[#FBF5E6]">
                      <p className="text-[10px] text-[#52525B] font-medium leading-tight">
                        {devices.length} kamera terdeteksi. Pasang DSLR / kamera eksternal → pilih di sini.
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {showCameraDropdown && (
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setShowCameraDropdown(false)}
                />
              )}
            </div>
          )}

          {phoneConnected && (
            <div className="bg-[#169C5B] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] text-white text-[11px] sm:text-xs font-bold px-2.5 sm:px-3 py-1.5 rounded-full flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#FFFDF7]" />
              <Smartphone size={13} /> HP Aktif
            </div>
          )}
        </div>

        {/* Top-Right: Quick Actions */}
        <div className="flex flex-wrap gap-1.5 min-w-0 max-w-full items-center justify-end pointer-events-auto">
          <button
            onClick={() => setShowFrameDrawer(true)}
            className="btn-tactile-sm max-w-full min-w-0 px-2.5 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-extrabold flex items-center gap-1.5 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B]"
            title="Pilih Tema Bingkai"
          >
            <Frame size={14} className="flex-shrink-0" />
            <span className="hidden sm:inline flex-shrink-0">Bingkai:</span>
            <span className="max-w-[68px] sm:max-w-[130px] truncate">{selectedFrameTheme.name}</span>
          </button>

          <button
            onClick={() => setShowPhoneModal(true)}
            className={`btn-tactile-sm hidden sm:flex px-3 py-1.5 rounded-full text-xs font-bold items-center gap-1.5 ${
              phoneConnected
                ? "bg-[#169C5B] text-white"
                : "bg-[#FFFDF7] text-[#18181B] hover:bg-[#F7E9C6]"
            }`}
            title="Koneksi Kamera HP"
          >
            <Smartphone size={14} />
            <span className="hidden md:inline">Kamera HP</span>
          </button>

          {/* ── Mode Hybrid DSLR Button ── */}
          <button
            onClick={() => setHybridMode((p) => !p)}
            className={`btn-tactile-sm ${dslrConnected ? "flex" : "hidden md:flex"} px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-bold items-center gap-1.5 ${
              dslrConnected
                ? hybridMode
                  ? "bg-[#169C5B] text-white"
                  : "bg-[#F7E9C6] text-[#18181B]"
                : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
            }`}
            title={
              dslrConnected
                ? `Mode Hybrid aktif: Shutter jepret dengan ${dslrModel || "DSLR"}`
                : "DSLR belum terdeteksi (Pastikan kamera ON, mode MF, dan PC Connection → PTP)"
            }
          >
            <Camera size={14} />
            <span className="hidden sm:inline font-mono-tech text-[11px]">
              {dslrConnected
                ? hybridMode
                  ? `${dslrModel ? dslrModel.split(" ").slice(-2).join(" ") : "DSLR"} ON`
                  : `${dslrModel ? dslrModel.split(" ").slice(-2).join(" ") : "DSLR"} OFF`
                : "Hybrid DSLR"}
            </span>
          </button>

          {/* Flip front/back camera */}
          {phoneConnected ? (
            <button
              onClick={handleFlipPhoneCamera}
              className="btn-tactile-sm px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-bold flex items-center gap-1 bg-[#169C5B] text-white"
              title="Klik untuk pindah antara Kamera Depan & Belakang HP"
            >
              <RotateCcw size={14} />
              <span className="hidden sm:inline">HP:</span>
              <span>{phoneFacingMode === "environment" ? "Belakang" : "Depan"}</span>
            </button>
          ) : (
            <button
              onClick={handleFlipPhoneCamera}
              className="btn-tactile-sm w-9 h-9 rounded-full text-[#18181B] flex items-center justify-center bg-[#FFFDF7] hover:bg-[#F7E9C6]"
              title="Balik Kamera Depan / Belakang"
            >
              <RotateCcw size={15} />
            </button>
          )}

          <button
            onClick={() => setIsMirrored((prev) => !prev)}
            className={`btn-tactile-sm hidden md:flex w-9 h-9 rounded-full items-center justify-center ${
              isMirrored ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#18181B] hover:bg-[#F7E9C6]"
            }`}
            title={isMirrored ? "Cermin: Aktif" : "Cermin: Mati"}
          >
            <FlipHorizontal size={16} />
          </button>

          <button
            onClick={() => setRotation((r) => (r + 90) % 360)}
            className={`btn-tactile-sm hidden md:flex w-9 h-9 rounded-full items-center justify-center ${
              rotation !== 0 ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#18181B] hover:bg-[#F7E9C6]"
            }`}
            title={`Putar Kamera (${rotation}°)`}
          >
            <RotateCw size={16} />
          </button>

          <button
            onClick={() => setFitMode((prev) => (prev === "cover" ? "contain" : "cover"))}
            className={`btn-tactile-sm hidden md:flex w-9 h-9 rounded-full items-center justify-center ${
              fitMode === "cover" ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#18181B] hover:bg-[#F7E9C6]"
            }`}
            title={fitMode === "cover" ? "Layar Penuh (Klik untuk Mode Pas / Fit)" : "Layar Pas (Klik untuk Mode Penuh / Fill)"}
          >
            {fitMode === "cover" ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>

          <button
            onClick={() => setSidebarOpen((p) => !p)}
            className={`btn-tactile-sm w-9 h-9 rounded-full flex items-center justify-center ${
              sidebarOpen ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#18181B] hover:bg-[#F7E9C6]"
            }`}
            title="Pengaturan"
          >
            {sidebarOpen ? <X size={17} /> : <SlidersHorizontal size={16} />}
          </button>
        </div>
      </div>

      {/* ── Right Sidebar ── */}
      <AnimatePresence>
        {sidebarOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-[29] bg-black/45"
              onClick={() => setSidebarOpen(false)}
            />
            <motion.div
              initial={{ x: 288, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 288, opacity: 0 }}
              transition={{ type: "spring", stiffness: 360, damping: 34 }}
              className="absolute top-0 right-0 h-full w-72 max-w-[85vw] z-30 paper-grid flex flex-col gap-4 p-4 sm:p-5 border-l-2 border-[#18181B] overflow-y-auto overflow-x-hidden text-[#18181B]"
            >
              <div className="flex items-center justify-between pt-1 pb-2.5 border-b-2 border-[#18181B] flex-shrink-0">
                <span className="text-xs font-mono-tech font-bold uppercase tracking-wider text-[#18181B] flex items-center gap-2">
                  <SlidersHorizontal size={14} className="text-[#1A75D2]" /> Pengaturan Kamera
                </span>
                <button
                  onClick={() => setSidebarOpen(false)}
                  className="btn-tactile-sm w-8 h-8 rounded-full bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] flex items-center justify-center"
                  title="Tutup sidebar"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Mobile Quick Toggles (Mirror, Rotate, Fit) */}
              <div className="md:hidden">
                <p className="text-[10px] text-[#52525B] font-mono-tech font-bold uppercase tracking-wider mb-1.5">
                  Tampilan Layar
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    onClick={() => setIsMirrored((prev) => !prev)}
                    className={`btn-tactile-sm flex flex-col items-center gap-1 py-2 rounded-xl text-[11px] font-bold ${
                      isMirrored ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#52525B]"
                    }`}
                  >
                    <FlipHorizontal size={15} />
                    <span>Cermin</span>
                  </button>
                  <button
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className={`btn-tactile-sm flex flex-col items-center gap-1 py-2 rounded-xl text-[11px] font-bold ${
                      rotation !== 0 ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#52525B]"
                    }`}
                  >
                    <RotateCw size={15} />
                    <span>Putar {rotation}°</span>
                  </button>
                  <button
                    onClick={() => setFitMode((prev) => (prev === "cover" ? "contain" : "cover"))}
                    className={`btn-tactile-sm flex flex-col items-center gap-1 py-2 rounded-xl text-[11px] font-bold ${
                      fitMode === "cover" ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#52525B]"
                    }`}
                  >
                    {fitMode === "cover" ? <Minimize size={15} /> : <Maximize size={15} />}
                    <span>{fitMode === "cover" ? "Penuh" : "Pas"}</span>
                  </button>
                </div>
              </div>

              {/* ── Camera Connect Section ── */}
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-[11px] text-[#52525B] font-mono-tech font-bold uppercase tracking-wider mb-2">
                  <Video size={13} className="text-[#1A75D2]" /> Koneksi Kamera
                </p>
                <div className="mb-2 px-3 py-1.5 bg-[#FFFDF7] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] rounded-xl flex items-center gap-2 min-w-0 w-full">
                  <span className="text-xs text-[#52525B] font-medium flex-shrink-0">Aktif:</span>
                  <span className="text-xs font-extrabold text-[#18181B] truncate flex-1 min-w-0" title={cameraSourceLabel}>{cameraSourceLabel}</span>
                </div>
                <div className="flex items-center gap-1.5 mb-2 min-w-0 w-full">
                  <select
                    value={phoneConnected ? "phone" : selectedDeviceId}
                    onChange={(e) => { if (e.target.value === "phone") setShowPhoneModal(true); else handleSelectCamera(e.target.value); }}
                    className="flex-1 min-w-0 w-0 truncate bg-[#FFFDF7] text-[#18181B] text-xs font-bold rounded-xl p-2.5 border-2 border-[#18181B] focus:outline-none focus:border-[#1A75D2]"
                  >
                    {phoneConnected && <option value="phone">Kamera HP (Wireless)</option>}
                    {devices.map((device, idx) => (
                      <option key={device.deviceId} value={device.deviceId}>
                        {device.label || `Kamera ${idx + 1}`}
                      </option>
                    ))}
                    {devices.length === 0 && <option disabled>Tidak ada kamera terdeteksi</option>}
                  </select>
                  <button onClick={refreshDevices} className="btn-tactile-sm w-10 h-10 flex items-center justify-center bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] rounded-xl flex-shrink-0" title="Refresh">
                    <RefreshCw size={14} />
                  </button>
                </div>
                <button
                  onClick={() => setShowPhoneModal(true)}
                  className={`btn-tactile-sm w-full py-2 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 mb-2 ${
                    phoneConnected ? "bg-[#169C5B] text-white" : "bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B]"
                  }`}
                >
                  <Smartphone size={14} />
                  {phoneConnected ? "✓ HP Terhubung (Klik info)" : "Sambungkan HP (WiFi)"}
                </button>
                <div className="bg-[#FFFDF7] border-2 border-[#18181B] rounded-xl p-2.5">
                  <p className="flex items-center gap-1.5 text-xs text-[#18181B] font-bold mb-1"><Usb size={12} className="text-[#1A75D2]" /> USB / Capture Card</p>
                  <p className="text-xs text-[#52525B] leading-relaxed">Pasang <strong className="text-[#18181B]">DroidCam</strong> atau <strong className="text-[#18181B]">Iriun Webcam</strong> di HP + PC, lalu hubungkan via USB.</p>
                </div>
              </div>

              {/* ── Frame Theme Section in Sidebar ── */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="flex items-center gap-1.5 text-[11px] text-[#52525B] font-mono-tech font-bold uppercase tracking-wider">
                    <Frame size={13} className="text-[#1A75D2]" /> Bingkai Photostrip
                  </p>
                  <button
                    onClick={() => { setSidebarOpen(false); setShowFrameDrawer(true); }}
                    className="text-[11px] text-[#1A75D2] font-extrabold hover:underline"
                  >
                    Semua ({allFrameThemes.length})
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 mb-2">
                  {allFrameThemes.slice(0, 6).map((theme) => (
                    <button
                      key={theme.id}
                      onClick={() => {
                        setSelectedFrameTheme(theme);
                        dispatch({ type: "SET_FRAME", payload: { color: theme.color, themeId: theme.id } });
                      }}
                      className={`btn-tactile-sm flex items-center gap-2 p-2 rounded-xl text-xs text-left ${
                        selectedFrameTheme.id === theme.id
                          ? "bg-[#F7E9C6] text-[#18181B] font-extrabold"
                          : "bg-[#FFFDF7] text-[#52525B] font-semibold hover:text-[#18181B]"
                      }`}
                    >
                      <span className="w-3.5 h-3.5 rounded border border-[#18181B] flex-shrink-0" style={{ background: theme.color }} />
                      <span className="truncate">{theme.name}</span>
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => navigate("/photostrip")}
                  className="btn-tactile-sm w-full py-2 bg-[#1A75D2] hover:bg-[#155EB0] rounded-full text-xs font-bold text-white flex items-center justify-center gap-1.5"
                >
                  <Sparkles size={13} /> Buka Studio Bingkai &amp; Stiker
                </button>
              </div>

              {/* ── Filter Section ── */}
              <div>
                <p className="flex items-center gap-1.5 text-[11px] text-[#52525B] font-mono-tech font-bold uppercase tracking-wider mb-2">
                  <SlidersHorizontal size={13} className="text-[#1A75D2]" /> Filter Kamera
                </p>

                <p className="text-[10px] text-[#52525B] font-bold uppercase tracking-wider mb-1.5 font-mono-tech">Warna &amp; Efek Layar</p>
                <div className="grid grid-cols-2 gap-1.5 mb-3">
                  {([
                    { id: "normal",    label: "Normal",      emoji: "○" },
                    { id: "bw",        label: "B&W",         emoji: "◑" },
                    { id: "vintage",   label: "Vintage",     emoji: "🎞" },
                    { id: "dreamy",    label: "Dreamy",      emoji: "◎" },
                    { id: "vignette",  label: "Vignette",    emoji: "◉" },
                    { id: "negative",  label: "Negatif",     emoji: "◐" },
                    { id: "pixel8bit", label: "Pixel 8-Bit", emoji: "▦" },
                    { id: "poster",    label: "Poster",      emoji: "◈" },
                  ] as { id: ColorFilter; label: string; emoji: string }[]).map((f) => (
                    <button key={f.id} onClick={() => setColorFilter(f.id)}
                      className={`btn-tactile-sm flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold ${
                        colorFilter === f.id
                          ? "bg-[#F59E0B] text-[#18181B]"
                          : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
                      }`}>
                      <span className="text-sm">{f.emoji}</span><span>{f.label}</span>
                    </button>
                  ))}
                </div>

                <p className="text-[10px] text-[#52525B] font-bold uppercase tracking-wider mb-1.5 font-mono-tech">Efek Wajah</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    { id: "none",           label: "Nonaktif",  emoji: "✕" },
                    { id: "face_spotlight", label: "Spotlight", emoji: "◉" },
                    { id: "face_blur_bg",   label: "Blur BG",   emoji: "◐" },
                    { id: "face_beauty",    label: "Beauty",    emoji: "✦" },
                    { id: "face_soft_blur", label: "Soft Blur", emoji: "◌" },
                    { id: "face_funny",     label: "Funny",     emoji: "☻" },
                  ] as { id: FaceFilter; label: string; emoji: string }[]).map((f) => (
                    <button key={f.id} onClick={() => setFaceFilter(f.id)}
                      className={`btn-tactile-sm flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold ${
                        faceFilter === f.id
                          ? f.id === "none" ? "bg-[#F7E9C6] text-[#18181B]" : "bg-[#F59E0B] text-[#18181B]"
                          : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
                      }`}>
                      <span className="text-xs font-mono">{f.emoji}</span><span>{f.label}</span>
                    </button>
                  ))}
                </div>
                {faceFilter !== "none" && colorFilter !== "normal" && (
                  <p className="text-[10px] text-[#169C5B] mt-2 font-mono-tech font-bold">✓ Face + {colorFilter} aktif</p>
                )}

                {(faceFilter === "face_blur_bg" || faceFilter === "face_soft_blur") && (
                  <div className="mt-3 bg-[#FFFDF7] border-2 border-[#18181B] rounded-xl p-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs text-[#18181B] font-bold">Kekuatan Blur</span>
                      <span className="text-xs font-mono-tech font-bold text-[#1A75D2] w-6 text-right">{blurStrength}</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      step={1}
                      value={blurStrength}
                      onChange={(e) => setBlurStrength(Number(e.target.value))}
                      className="w-full h-2 rounded-full accent-[#F59E0B] cursor-pointer"
                    />
                  </div>
                )}
              </div>

              {/* ── Face Tracker Section ── */}
              <div>
                <p className="flex items-center gap-1.5 text-[11px] text-[#52525B] font-mono-tech font-bold uppercase tracking-wider mb-2">
                  <Scan size={13} className="text-[#1A75D2]" /> Face Tracker
                </p>
                <div className="bg-[#FFFDF7] border-2 border-[#18181B] rounded-xl p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#18181B]">Overlay Deteksi Wajah</span>
                    <button onClick={() => setShowFaceOverlay((p) => !p)}
                      className={`btn-tactile-sm px-3 py-1 rounded-full text-xs font-mono-tech font-bold ${showFaceOverlay ? "bg-[#169C5B] text-white" : "bg-[#FBF5E6] text-[#52525B]"}`}>
                      {showFaceOverlay ? "ON" : "OFF"}
                    </button>
                  </div>
                  {faceTrackerLoading && <p className="text-xs text-[#F59E0B] font-mono-tech font-bold">Memuat detektor wajah...</p>}
                  {faceTrackerReady && faceBoxes.length > 0 && <p className="text-xs text-[#169C5B] font-mono-tech font-bold">✓ {faceBoxes.length} wajah terdeteksi</p>}
                  {faceTrackerReady && faceBoxes.length === 0 && showFaceOverlay && <p className="text-xs text-[#52525B]">Tidak ada wajah di frame</p>}
                </div>
              </div>

              {/* ── Mode Selector ── */}
              <div>
                <p className="flex items-center gap-1.5 text-[11px] text-[#52525B] font-mono-tech font-bold uppercase tracking-wider mb-2">
                  <Layers size={13} className="text-[#1A75D2]" /> Mode Foto
                </p>
                <div className="flex flex-col gap-1.5">
                  {[
                    { id: "single", label: "1 Foto (Single)" },
                    { id: "burst3", label: "3 Foto (Burst)" },
                    { id: "burst4", label: "4 Foto (Photostrip)" },
                    { id: "quick", label: "Quick Mode (4× Otomatis)" },
                  ].map((m) => (
                    <button key={m.id} onClick={() => { setMode(m.id as Mode); setCapturedPhotos([]); }}
                      className={`btn-tactile-sm py-2 px-3 rounded-xl text-xs font-bold text-left ${
                        mode === m.id ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
                      }`}>
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* ── Timer ── */}
              {mode !== "quick" && (
                <div>
                  <p className="flex items-center gap-1.5 text-[11px] text-[#52525B] font-mono-tech font-bold uppercase tracking-wider mb-2">
                    <Clock size={13} className="text-[#1A75D2]" /> Timer Hitung Mundur
                  </p>
                  <div className="flex gap-2">
                    {COUNTDOWN_OPTIONS.map((s) => (
                      <button key={s} onClick={() => setCountdownSecs(s)}
                        className={`btn-tactile-sm flex-1 py-2 rounded-xl text-xs font-mono-tech font-bold ${
                          countdownSecs === s ? "bg-[#F59E0B] text-[#18181B]" : "bg-[#FFFDF7] text-[#52525B] hover:text-[#18181B]"
                        }`}>
                        {s}s
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* ── Upload ── */}
              <div className="mt-auto pt-4 border-t-2 border-[#18181B]">
                <label className="btn-tactile-sm flex items-center justify-center gap-2 py-2.5 w-full rounded-full bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] text-xs font-bold cursor-pointer">
                  <Upload size={15} /> Unggah Berkas Foto
                  <input type="file" accept="image/*" multiple className="hidden" onChange={handleFileUpload} />
                </label>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ── Countdown Overlay ── */}
      <AnimatePresence>
        {countdown !== null && (
          <motion.div
            key={countdown}
            initial={{ scale: 1.35, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.8, opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0 flex items-center justify-center z-30 pointer-events-none"
          >
            <div className="w-40 h-40 sm:w-48 sm:h-48 rounded-full border-4 border-[#18181B] bg-[#F59E0B] shadow-[6px_6px_0_#18181B] flex items-center justify-center">
              <span className="text-7xl sm:text-8xl font-black text-[#18181B] tabular-nums leading-none select-none">
                {countdown}
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Frame & Quick Nav Bar (Above Shutter) ── */}
      {capturedPhotos.length === 0 && (
        <div className="absolute bottom-24 sm:bottom-28 left-0 right-0 z-20 flex justify-center items-center flex-wrap gap-2 px-3 pointer-events-auto">
          <button
            onClick={() => setShowFrameDrawer(true)}
            className="btn-tactile-sm flex items-center gap-1.5 px-3.5 py-2 bg-[#FFFDF7] hover:bg-[#F7E9C6] rounded-full text-[11px] sm:text-xs font-bold text-[#18181B]"
          >
            <Frame size={13} className="text-[#1A75D2]" />
            <span className="max-w-[140px] sm:max-w-none truncate">Bingkai: {selectedFrameTheme.name}</span>
          </button>
          <button
            onClick={() => navigate("/photostrip")}
            className="btn-tactile-sm flex items-center gap-1.5 px-3.5 py-2 bg-[#FFFDF7] hover:bg-[#F7E9C6] rounded-full text-[11px] sm:text-xs font-bold text-[#18181B]"
          >
            <Sparkles size={13} className="text-[#F59E0B]" />
            <span>Studio &amp; Stiker</span>
          </button>
        </div>
      )}

      {/* ── Double-Ring Shutter Button ── */}
      <div className="absolute bottom-5 sm:bottom-6 left-0 right-0 z-20 flex justify-center pointer-events-none">
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.9, y: 2 }}
          transition={{ type: "spring", stiffness: 500, damping: 28 }}
          onClick={handleShutter}
          disabled={countdown !== null || (mode !== "quick" && capturedPhotos.length >= targetCount && retakeIndex === null)}
          className="pointer-events-auto w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#FFFDF7] border-2 border-[#18181B] shadow-[3px_3px_0_#18181B] p-1.5 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          title={retakeIndex !== null ? `Ambil ulang foto #${retakeIndex + 1}` : "Ambil Foto"}
        >
          <span className="w-full h-full rounded-full bg-[#F59E0B] hover:bg-[#EA8C00] border-2 border-[#18181B] transition-colors flex items-center justify-center">
            {mode === "quick" ? (
              <Zap size={24} className="text-[#18181B] sm:w-[28px] sm:h-[28px]" />
            ) : (
              <Camera size={24} className="text-[#18181B] sm:w-[28px] sm:h-[28px]" />
            )}
          </span>
        </motion.button>
      </div>

      {/* ── Thumbnail Previews — left side ONLY (pure preview boxes, never covering shutter) ── */}
      <AnimatePresence>
        {capturedPhotos.length > 0 && mode !== "quick" && (
          <motion.div
            initial={{ x: -100, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -100, opacity: 0 }}
            transition={{ type: "spring", stiffness: 360, damping: 32 }}
            className="absolute left-3 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2 items-center max-h-[calc(100dvh-140px)] overflow-y-auto py-1 px-1"
          >
            <AnimatePresence>
              {retakeIndex !== null && (
                <motion.div
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  className="flex flex-col gap-1 p-1.5 bg-[#FFFDF7] border-2 border-[#18181B] shadow-[2px_2px_0_#18181B] rounded-xl max-w-[70px]"
                >
                  <span className="text-[#1A75D2] text-[9px] font-mono-tech font-bold flex items-center gap-1 leading-tight">
                    <RotateCcw size={9} className="animate-spin flex-shrink-0" />
                    #{retakeIndex + 1}
                  </span>
                  <button
                    onClick={handleCancelRetake}
                    className="text-[#DF2B23] text-[9px] font-extrabold flex items-center gap-0.5"
                  >
                    <X size={9} /> Batal
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex flex-col gap-2">
              {capturedPhotos.map((photo, i) => (
                <motion.div
                  key={i}
                  initial={{ scale: 0.85, rotate: -3, opacity: 0 }}
                  animate={{ scale: 1, rotate: 0, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 420, damping: 24 }}
                  className="relative flex-shrink-0 group"
                >
                  <img
                    src={`data:image/png;base64,${photo}`}
                    alt={`Foto ${i + 1}`}
                    className={`h-12 w-12 sm:h-14 sm:w-14 object-cover rounded-xl border-2 transition-all cursor-pointer shadow-[2px_2px_0_#18181B] ${
                      retakeIndex === i
                        ? "border-[#DF2B23] scale-105"
                        : "border-[#18181B] group-hover:-translate-y-0.5"
                    }`}
                    onClick={() =>
                      retakeIndex === i ? handleCancelRetake() : handleRetakePhoto(i)
                    }
                    title={retakeIndex === i ? "Klik untuk batalkan" : `Klik untuk ulang foto #${i + 1}`}
                  />
                  <div
                    className={`absolute inset-0 rounded-xl flex items-center justify-center transition-opacity pointer-events-none ${
                      retakeIndex === i
                        ? "bg-[#DF2B23]/25 opacity-100"
                        : "bg-black/45 opacity-0 group-hover:opacity-100"
                    }`}
                  >
                    <RotateCcw size={14} className="text-white" />
                  </div>
                  <span className="absolute -top-1.5 -left-1.5 px-1.5 h-4 bg-[#F59E0B] border border-[#18181B] rounded text-[#18181B] text-[9px] font-mono-tech font-extrabold flex items-center justify-center">
                    0{i + 1}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowQrModal(true);
                    }}
                    className="absolute -bottom-1.5 -right-1.5 w-5 h-5 bg-[#1A75D2] border border-[#18181B] rounded-md text-white flex items-center justify-center shadow opacity-95 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                    title="Scan QR unduh semua foto ke HP"
                  >
                    <QrCode size={10} />
                  </button>
                </motion.div>
              ))}
              {Array.from({ length: Math.max(0, targetCount - capturedPhotos.length) }).map((_, i) => (
                <div
                  key={`empty-${i}`}
                  className="h-12 w-12 sm:h-14 sm:w-14 rounded-xl border-2 border-dashed border-[#18181B] bg-[#FFFDF7]/85 flex-shrink-0 flex items-center justify-center"
                >
                  <Camera size={14} className="text-[#52525B]" />
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Floating Session Action Pills (bottom-right, never covers center shutter!) ── */}
      <AnimatePresence>
        {capturedPhotos.length > 0 && mode !== "quick" && (
          <motion.div
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            className="absolute bottom-6 right-3 sm:right-6 z-20 flex flex-col sm:flex-row items-end sm:items-center gap-2"
          >
            <button
              onClick={handleRetake}
              className="btn-tactile-sm flex items-center gap-1.5 px-3 py-2 bg-[#FFFDF7] hover:bg-[#F7E9C6] rounded-full text-xs font-bold text-[#18181B]"
              title="Ulang semua foto dari awal"
            >
              <RotateCcw size={13} />
              <span>Ulang</span>
            </button>

            <button
              onClick={() => {
                setShowQrModal(true);
              }}
              className="btn-tactile-sm flex items-center gap-1.5 px-3.5 py-2 bg-[#1A75D2] hover:bg-[#155EB0] rounded-full text-xs font-bold text-white"
              title="Unduh semua foto yang sudah dijepret ke HP lewat QR Code"
            >
              <QrCode size={14} />
              <span>QR HP</span>
            </button>

            {capturedPhotos.length >= targetCount && retakeIndex === null && (
              <>
                <button
                  onClick={handleProceedStudio}
                  className="btn-tactile-sm hidden sm:flex items-center gap-1.5 px-3.5 py-2 bg-[#FFFDF7] hover:bg-[#F7E9C6] rounded-full text-xs font-bold text-[#18181B]"
                  title="Edit filter foto terlebih dahulu"
                >
                  <SlidersHorizontal size={13} />
                  <span>Filter Studio</span>
                </button>
                <button
                  onClick={handleProceed}
                  className="btn-tactile-sm flex items-center gap-1.5 px-4 py-2 bg-[#F59E0B] hover:bg-[#EA8C00] rounded-full text-xs font-extrabold text-[#18181B]"
                >
                  <span>Lanjut</span>
                  <ArrowRight size={14} />
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Phone Modal ── */}
      <AnimatePresence>
        {showPhoneModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              className="studio-card rounded-2xl max-w-md w-full p-6 relative text-[#18181B]"
            >
              <button onClick={() => setShowPhoneModal(false)} className="btn-tactile-sm absolute top-4 right-4 bg-[#F7E9C6] text-[#18181B] p-1.5 rounded-full">
                <X size={16} />
              </button>
              <div className="flex items-center gap-2 mb-2 text-[#1A75D2] font-mono-tech font-bold text-xs uppercase tracking-wider">
                <Smartphone size={15} /> Sambungkan Kamera HP
              </div>
              <h3 className="text-lg font-extrabold mb-4">Gunakan HP Sebagai Kamera</h3>

              {phoneConnected ? (
                <div className="text-center py-6 bg-[#169C5B]/15 rounded-xl border-2 border-[#18181B] mb-4">
                  <CheckCircle2 size={44} className="text-[#169C5B] mx-auto mb-2" />
                  <p className="font-extrabold text-[#18181B]">HP Anda Sudah Terhubung</p>
                  <p className="text-xs text-[#52525B] mt-1">Live video stream dari kamera HP sedang aktif.</p>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center bg-[#FBF5E6] p-4 rounded-xl border-2 border-[#18181B] mb-4">
                  {phoneQrUrl ? (
                    <img src={phoneQrUrl} alt="QR Code Kamera HP" className="w-48 h-48 rounded-xl bg-white p-2 border-2 border-[#18181B]" />
                  ) : (
                    <div className="w-48 h-48 flex items-center justify-center text-xs text-[#52525B]">Membuat QR Code...</div>
                  )}
                  <p className="text-xs text-[#52525B] font-medium text-center mt-3">
                    Scan QR Code ini menggunakan kamera smartphone Anda untuk streaming kamera HP.
                  </p>
                </div>
              )}

              <div className="bg-[#FBF5E6] border-2 border-[#18181B] p-3 rounded-xl text-xs text-[#52525B] space-y-1 mb-4">
                <p className="font-bold text-[#18181B]">Alternatif Kabel USB (0-Latency HD):</p>
                <p>1. Pasang aplikasi <strong className="text-[#18181B]">DroidCam</strong> atau <strong className="text-[#18181B]">Iriun Webcam</strong> di HP dan PC.</p>
                <p>2. Hubungkan HP via USB, kamera akan langsung muncul di dropdown kamera.</p>
              </div>

              <button
                onClick={() => setShowPhoneModal(false)}
                className="btn-tactile w-full py-3 bg-[#F59E0B] hover:bg-[#EA8C00] rounded-full text-sm font-extrabold text-[#18181B]"
              >
                {phoneConnected ? "Gunakan Kamera HP Ini" : "Tutup"}
              </button>
            </motion.div>
          </div>
        )}

        {/* ── Frame Selection Drawer / Modal ── */}
        {showFrameDrawer && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              className="studio-card rounded-2xl max-w-2xl w-full p-5 sm:p-6 relative max-h-[85vh] flex flex-col text-[#18181B]"
            >
              <button
                onClick={() => setShowFrameDrawer(false)}
                className="btn-tactile-sm absolute top-4 right-4 bg-[#F7E9C6] text-[#18181B] p-1.5 rounded-full"
                title="Tutup"
              >
                <X size={16} />
              </button>
              <div className="flex items-center gap-2 mb-1 text-[#1A75D2] font-mono-tech font-bold text-xs uppercase tracking-wider">
                <Frame size={15} /> Tema Bingkai Photostrip
              </div>
              <h3 className="text-xl font-black mb-1">Pilih Desain Bingkai</h3>
              <p className="text-xs text-[#52525B] font-medium mb-4">
                Pilih tema bingkai photostrip ({allFrameThemes.length} pilihan).
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 overflow-y-auto pr-1 flex-1 py-1">
                {allFrameThemes.map((theme) => (
                  <button
                    key={theme.id}
                    onClick={() => {
                      setSelectedFrameTheme(theme);
                      dispatch({ type: "SET_FRAME", payload: { color: theme.color, themeId: theme.id } });
                      setShowFrameDrawer(false);
                    }}
                    className={`btn-tactile-sm flex items-center gap-2.5 p-3 rounded-xl text-left ${
                      selectedFrameTheme.id === theme.id
                        ? "bg-[#F7E9C6]"
                        : "bg-[#FBF5E6] hover:bg-[#FFFDF7]"
                    }`}
                  >
                    <span
                      className="w-8 h-8 rounded-lg border-2 border-[#18181B] flex-shrink-0 overflow-hidden"
                      style={
                        theme.type === "image" && theme.imageUrl
                          ? {
                              backgroundImage: `url(${resolveThemeImageUrl(theme.imageUrl)})`,
                              backgroundSize: "cover",
                              backgroundPosition: "center",
                              backgroundColor: theme.color,
                            }
                          : theme.type === "gradient" && theme.gradient
                          ? { background: `linear-gradient(135deg, ${theme.gradient[0]}, ${theme.gradient[1]})` }
                          : { background: theme.color }
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs font-extrabold text-[#18181B] truncate">{theme.name}</p>
                        {theme.badge && (
                          <span className={`text-[9px] px-1.5 py-0.5 rounded-full border border-[#18181B] font-bold flex-shrink-0 ${theme.isCustom ? "bg-[#169C5B] text-white" : "bg-[#F59E0B] text-[#18181B]"}`}>
                            {theme.isCustom ? "Kustom" : "Ilustrasi"}
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-[#52525B] font-semibold capitalize">
                        {theme.category === "ai_art"
                          ? "Ilustrasi"
                          : theme.category === "custom"
                          ? "Desain Saya"
                          : theme.category}
                      </p>
                    </div>
                  </button>
                ))}
              </div>

              <div className="pt-4 border-t-2 border-[#18181B] mt-3 flex items-center justify-between gap-3 flex-wrap">
                <span className="text-xs text-[#52525B] font-medium">
                  Aktif: <strong className="text-[#18181B]">{selectedFrameTheme.name}</strong>
                </span>
                <div className="flex gap-2 flex-wrap">
                  <button
                    onClick={() => {
                      setShowFrameDrawer(false);
                      setShowCustomFrameModal(true);
                    }}
                    className="btn-tactile-sm px-4 py-2 bg-[#1A75D2] hover:bg-[#155EB0] text-white rounded-full text-xs font-bold flex items-center gap-1.5"
                  >
                    <Plus size={14} /> Tambah Desain
                  </button>
                  <button
                    onClick={() => {
                      setShowFrameDrawer(false);
                      navigate("/photostrip");
                    }}
                    className="btn-tactile-sm px-4 py-2 bg-[#FFFDF7] hover:bg-[#F7E9C6] text-[#18181B] rounded-full text-xs font-bold flex items-center gap-1.5"
                  >
                    <Sparkles size={14} className="text-[#F59E0B]" /> Buka Studio Lengkap
                  </button>
                  <button
                    onClick={() => setShowFrameDrawer(false)}
                    className="btn-tactile-sm px-5 py-2 bg-[#F59E0B] hover:bg-[#EA8C00] text-[#18181B] rounded-full text-xs font-extrabold"
                  >
                    Gunakan Bingkai Ini
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── QR Download Modal for Captured Photos (All Photos in 1 QR) ── */}
      <QrDownloadModal
        open={showQrModal}
        onClose={() => setShowQrModal(false)}
        initialIndex={0}
        title="Unduh Semua Foto ke HP"
        items={
          capturedPhotos.length > 0
            ? [
                {
                  id: "cam-all-photos",
                  label: `Semua Foto (${capturedPhotos.length})`,
                  images: capturedPhotos,
                  kind: "photos",
                },
              ]
            : []
        }
      />

      {/* ── Custom Frame Builder Modal ── */}
      <CustomFrameModal
        open={showCustomFrameModal}
        onClose={() => setShowCustomFrameModal(false)}
        onCreated={(theme) => {
          dispatch({ type: "ADD_CUSTOM_FRAME", payload: theme });
          setSelectedFrameTheme(theme);
          dispatch({ type: "SET_FRAME", payload: { color: theme.color, themeId: theme.id } });
        }}
      />
    </motion.div>
  );
}
