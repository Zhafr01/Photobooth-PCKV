import type { FilterApiResponse, AnalysisResponse } from "../types";
import { applyClientFilter } from "./clientFilters";

export const DEFAULT_BACKEND_URL = "https://photobooth-pckv-backend.onrender.com";

export function getApiUrl(): string {
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl && envUrl.trim() !== "") {
    return envUrl.replace(/\/$/, "");
  }
  // In production (e.g. GitHub Pages) or any non-localhost host, always use the public Render backend
  if (typeof window !== "undefined" && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
    return DEFAULT_BACKEND_URL;
  }
  return "http://localhost:8000";
}

const API_URL = getApiUrl();

// Render free tier cold-starts in ~15-30s. We use longer timeout for chain (heavy) vs single filter.
const TIMEOUT_SINGLE = 30000;  // 30s
const TIMEOUT_CHAIN  = 60000;  // 60s

export interface FilterItem {
  type: string;
  params: Record<string, number | string>;
}

/** Ping /health — returns true if backend is alive, false if cold/offline */
export const checkBackendHealth = async (): Promise<boolean> => {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${API_URL}/health`, { signal: controller.signal });
    clearTimeout(timeoutId);
    return res.ok;
  } catch {
    return false;
  }
};

// Filters that always run client-side (either no backend route, or faster/offline-capable)
// All frequency-domain filters use the client Cooley-Tukey FFT engine for instant preview.
// Face filters are purely client-side (MediaPipe / pixel ops).
const CLIENT_ONLY_FILTERS = new Set([
  // Frequency-domain filters (Gonzalez & Woods Bab 4) — client FFT is instant, no cold-start wait
  "dreamy_soft",
  "ghost_glitch",
  "butterworth_soft",
  "detail_pop",
  "sketch_edge",
  "fix_backlight",
  "anti_moire",
  // Face / spatial filters
  "face_spotlight",
  "face_smooth",
  "face_brighten",
  "face_vignette",
  "face_cartoon",
  // Live camera filter equivalents (not in backend FILTER_MAP)
  "film_negative",
  "shadow_lift",
  "gamma_transform",
  "contrast_stretch",
  "histogram_equalization",
  "retro_8bit",
  "spotlight",
  "vignette",
  "double_exposure",
  "low_light_denoise",
  "masking_stencil",
  "spatial_median",
  "segment_background",
]);

export const applyFilter = async (
  image: string,
  filterType: string,
  params: Record<string, number | string>,
  returnAnalysis = false
): Promise<FilterApiResponse> => {
  // Face filters are purely client-side; avoid unnecessary backend 400 roundtrip
  if (CLIENT_ONLY_FILTERS.has(filterType)) {
    return applyClientFilter(image, filterType, params, returnAnalysis);
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_SINGLE);

    const response = await fetch(`${API_URL}/api/filter/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image,
        filter_type: filterType,
        params,
        return_analysis: returnAnalysis,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (response.ok) {
      return await response.json();
    }
  } catch {
    // Backend offline / cold-start timeout → fallback to client-side
  }

  // Pure Client-side mathematical filter engine (Gonzalez & Woods)
  return applyClientFilter(image, filterType, params, returnAnalysis);
};

export const applyFilterChain = async (
  image: string,
  filters: FilterItem[],
  returnAnalysis = false
): Promise<FilterApiResponse> => {
  const hasClientOnly = filters.some((f) => CLIENT_ONLY_FILTERS.has(f.type));
  if (!hasClientOnly) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_CHAIN);

      const response = await fetch(`${API_URL}/api/filter/chain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, filters, return_analysis: returnAnalysis }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (response.ok) {
        return await response.json();
      }
    } catch {
      // Backend offline fallback
    }
  }

  // Client-side sequential chain
  let lastResult: FilterApiResponse = {
    status: "ok",
    result_image: image,
    execution_time_ms: 0,
    spectrum_image: null,
    histogram_data: {
      original: [],
      filtered: [],
    },
  };

  let currentImage = image;
  for (const f of filters) {
    lastResult = await applyClientFilter(currentImage, f.type, f.params, returnAnalysis);
    currentImage = lastResult.result_image;
  }

  return lastResult;
};

export const getAnalysis = async (image: string): Promise<AnalysisResponse> => {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_SINGLE);

    const response = await fetch(`${API_URL}/api/analysis`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (response.ok) {
      return await response.json();
    }
  } catch {
    // Backend offline fallback
  }

  const clientRes = await applyClientFilter(image, "film_negative", {}, true);
  return {
    histogram: clientRes.histogram_data.original,
    spectrum_image: clientRes.spectrum_image || "",
  };
};

export const DSLR_BRIDGE_URL = "http://127.0.0.1:8000";

export function getDslrPreviewUrl(): string {
  return `${DSLR_BRIDGE_URL}/api/dslr/preview`;
}

/**
 * Check if a hardware DSLR (e.g. Sony A6000 or Canon EOS) is connected via USB.
 * NOTE: Always points to local machine (127.0.0.1:8000) where USB cable is physically plugged in!
 */
export const checkDslrStatus = async (): Promise<{
  connected: boolean;
  model?: string;
  brand?: string;
  backend?: string;
  preview_supported?: boolean;
}> => {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${DSLR_BRIDGE_URL}/api/dslr/status`, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (res.ok) {
      return await res.json();
    }
    return { connected: false };
  } catch {
    return { connected: false };
  }
};

/**
 * Trigger hardware shutter on the connected DSLR and return high-res base64.
 * NOTE: Always points to local machine (127.0.0.1:8000) where USB cable is physically plugged in!
 */
export const captureDslrPhoto = async (): Promise<{ success: boolean; image?: string; error?: string }> => {
  try {
    const controller = new AbortController();
    // Shutter capture + transfer takes ~2-10s (live view pause + mirror slap + download)
    const timeoutId = setTimeout(() => controller.abort(), 25000);
    const res = await fetch(`${DSLR_BRIDGE_URL}/api/dslr/capture`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (res.ok) {
      return await res.json();
    }
    return { success: false, error: `HTTP ${res.status}` };
  } catch (err: any) {
    return { success: false, error: err?.message || "DSLR capture failed" };
  }
};

export const PUBLIC_APP_URL = "https://zhafr01.github.io/Photobooth-PCKV/";

/**
 * Resize overly large images (e.g. 24MP DSLR JPEG) to <= 1600px PNG before cloud upload
 * so Render free tier stays fast and responsive.
 */
async function prepareImageForUpload(rawBase64OrDataUri: string): Promise<string> {
  const mime = rawBase64OrDataUri.startsWith("/9j/") ? "jpeg" : "png";
  const src = rawBase64OrDataUri.startsWith("data:")
    ? rawBase64OrDataUri
    : `data:image/${mime};base64,${rawBase64OrDataUri}`;

  // Always normalize JPEG / huge images into clean <= 1600px PNG so /api/download serves valid PNG bytes
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      const maxDim = 1600;
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const needsResize = Math.max(w, h) > maxDim;
      const isAlreadyPng = rawBase64OrDataUri.startsWith("data:image/png") || rawBase64OrDataUri.startsWith("iVBOR");

      if (!needsResize && isAlreadyPng) {
        resolve(rawBase64OrDataUri.includes(",") ? rawBase64OrDataUri.split(",", 2)[1] : rawBase64OrDataUri);
        return;
      }

      const scale = needsResize ? maxDim / Math.max(w, h) : 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(rawBase64OrDataUri.includes(",") ? rawBase64OrDataUri.split(",", 2)[1] : rawBase64OrDataUri);
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/png").split(",")[1]);
    };
    img.onerror = () => {
      resolve(rawBase64OrDataUri.includes(",") ? rawBase64OrDataUri.split(",", 2)[1] : rawBase64OrDataUri);
    };
    img.src = src;
  });
}

function getQrBaseAppUrl(): string {
  const isLocalhost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  const apiIsRemote = /^https?:\/\//.test(API_URL) && !/localhost|127\.0\.0\.1/.test(API_URL);

  if (isLocalhost && apiIsRemote) {
    return PUBLIC_APP_URL;
  }
  const cleanPath = window.location.pathname.endsWith("/")
    ? window.location.pathname
    : `${window.location.pathname}/`;
  return `${window.location.origin}${cleanPath}`;
}

/**
 * Build a smartphone-scannable download URL for a cloud-uploaded photo or photostrip.
 * When running on localhost with a remote API (e.g. Render), uses the public GitHub Pages URL
 * so any smartphone can scan & download cleanly without failing on localhost.
 */
export function buildQrDownloadUrl(key: string, kind: "strip" | "photo" = "strip"): string {
  return `${getQrBaseAppUrl()}#/download?key=${encodeURIComponent(key)}&type=${kind}`;
}

/** Build a smartphone-scannable download URL containing all uploaded photo keys. */
export function buildBatchQrDownloadUrl(keys: string[]): string {
  return `${getQrBaseAppUrl()}#/download?keys=${encodeURIComponent(keys.join(","))}&type=photos`;
}

/** Upload an image (and optional GIF) to the backend /api/upload endpoint and return its download key & URL. */
export async function uploadForQrDownload(
  imageBase64OrDataUri: string,
  kind: "strip" | "photo" = "photo",
  gifDataUri?: string | null
): Promise<{ key: string; downloadUrl: string }> {
  const cleanImage = await prepareImageForUpload(imageBase64OrDataUri);
  const body: { image: string; gif?: string } = { image: cleanImage };
  if (gifDataUri) body.gif = gifDataUri;

  const res = await fetch(`${API_URL}/api/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });

  if (!res.ok) {
    throw new Error(`Upload gagal (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { key: string };
  return {
    key: data.key,
    downloadUrl: buildQrDownloadUrl(data.key, kind),
  };
}

/** Upload multiple captured/filtered photos in parallel and return a single batch QR download URL. */
export async function uploadPhotosBatchForQrDownload(
  images: string[]
): Promise<{ keys: string[]; downloadUrl: string }> {
  if (images.length === 0) {
    throw new Error("Tidak ada foto untuk diunggah");
  }
  const results = await Promise.all(
    images.map(async (img) => {
      const cleanImage = await prepareImageForUpload(img);
      const res = await fetch(`${API_URL}/api/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: cleanImage }),
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) {
        throw new Error(`Upload gagal (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { key: string };
      return data.key;
    })
  );
  return {
    keys: results,
    downloadUrl: buildBatchQrDownloadUrl(results),
  };
}
