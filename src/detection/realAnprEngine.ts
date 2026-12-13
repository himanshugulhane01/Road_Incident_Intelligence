import * as tf from '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import { createWorker, PSM, type Worker } from 'tesseract.js';
import { BoundingBox, DetectionEvent, DetectionType, Severity } from '../types';
import { formatTime } from '../utils/helpers';

export interface ScanProgress {
  status: 'IDLE' | 'LOADING_MODELS' | 'SCANNING' | 'COMPLETED' | 'ERROR';
  processedFrames: number;
  totalFrames: number;
  platesFound: number;
  vehiclesFound: number;
  message: string;
}

interface PlateCandidate {
  cx: number; // center x in frameCanvas pixels
  cy: number; // center y in frameCanvas pixels
  w: number;  // oriented plate width in frameCanvas pixels
  h: number;  // oriented plate height in frameCanvas pixels
  angle: number; // radians, tilt of plate major axis
  score: number;
  // axis-aligned bounding box in frameCanvas pixels
  ax: number;
  ay: number;
  aw: number;
  ah: number;
}

interface NormalizedPlateResult {
  plate: string;
  isStandardIndian: boolean;
  isKnownStateCode: boolean;
  confidenceBoost: number;
}

interface PlateVote {
  plate: string;
  count: number;
  totalScore: number;
  bestConfidence: number;
  bestSharpness: number;
  bestCropUrl: string;
  bestTimestamp: number;
  bestBbox: BoundingBox;
  isStandardIndian: boolean;
}

interface TrackState {
  trackingId: string;
  vehicleId: string;
  bbox: BoundingBox;
  lastSeenSec: number;
  vehicleType: string;
  votes: Map<string, PlateVote>;
  consensusPlate?: string;
  consensusConfidence?: number;
  consensusCropUrl?: string;
  consensusBbox?: BoundingBox;
  consensusTimestamp?: number;
}

const VEHICLE_COCO_CLASSES = new Set(['car', 'motorcycle', 'bus', 'truck', 'bicycle']);

const INDIAN_RTO_CODES = new Set([
  'AN', 'AP', 'AR', 'AS', 'BR', 'CG', 'CH', 'DD', 'DL', 'DN',
  'GA', 'GJ', 'HP', 'HR', 'JH', 'JK', 'KA', 'KL', 'LA', 'LD',
  'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'OR', 'PB', 'PY',
  'RJ', 'SK', 'TG', 'TN', 'TR', 'TS', 'UK', 'UP', 'WB',
]);

let cocoModelPromise: Promise<cocoSsd.ObjectDetection> | null = null;
let ocrWorkerPromise: Promise<Worker> | null = null;
let geminiServerStatusChecked = false;
let geminiServerAvailable = false;

async function checkServerGeminiAvailable(): Promise<boolean> {
  if (geminiServerStatusChecked) return geminiServerAvailable;
  try {
    const res = await fetch('/api/anpr/status');
    if (res.ok) {
      const data = await res.json();
      geminiServerAvailable = Boolean(data?.geminiAvailable);
    }
  } catch {
    geminiServerAvailable = false;
  }
  geminiServerStatusChecked = true;
  return geminiServerAvailable;
}

async function getCocoModel(): Promise<cocoSsd.ObjectDetection> {
  if (!cocoModelPromise) {
    cocoModelPromise = (async () => {
      await tf.ready();
      try {
        return await cocoSsd.load({ base: 'mobilenet_v2' });
      } catch {
        return await cocoSsd.load({ base: 'lite_mobilenet_v2' });
      }
    })();
  }
  return cocoModelPromise;
}

async function getOcrWorker(): Promise<Worker> {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const worker = await createWorker('eng', 1, undefined, {
        load_system_dawg: '0',
        load_freq_dawg: '0',
        load_unambig_dawg: '0',
        load_punc_dawg: '0',
        load_number_dawg: '0',
        load_bigram_dawg: '0',
      });
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        preserve_interword_spaces: '0',
        user_defined_dpi: '300',
      });
      return worker;
    })();
  }
  return ocrWorkerPromise;
}

export async function preloadAnprModels(): Promise<void> {
  await Promise.all([getCocoModel(), getOcrWorker(), checkServerGeminiAvailable()]);
}

function mapCocoClassToVehicleType(cls: string): string {
  switch (cls) {
    case 'car':
      return 'Car';
    case 'motorcycle':
      return 'Motorcycle';
    case 'bus':
      return 'Bus';
    case 'truck':
      return 'Truck';
    case 'bicycle':
      return 'Bicycle';
    default:
      return 'Vehicle';
  }
}

function toDigit(ch: string): string {
  switch (ch) {
    case 'O':
    case 'Q':
    case 'D':
      return '0';
    case 'I':
    case 'L':
      return '1';
    case 'Z':
      return '2';
    case 'A':
      return '4';
    case 'S':
      return '5';
    case 'G':
      return '6';
    case 'T':
      return '7';
    case 'B':
      return '8';
    default:
      return ch;
  }
}

function toLetter(ch: string): string {
  switch (ch) {
    case '0':
      return 'O';
    case '1':
      return 'I';
    case '2':
      return 'Z';
    case '4':
      return 'A';
    case '5':
      return 'S';
    case '6':
      return 'G';
    case '8':
      return 'B';
    default:
      return ch;
  }
}

function repairIndianPlateFormat(s: string): string | null {
  if (s.length < 8 || s.length > 10) return null;
  const chars = s.split('');
  chars[0] = toLetter(chars[0]);
  chars[1] = toLetter(chars[1]);
  chars[2] = toDigit(chars[2]);
  chars[3] = toDigit(chars[3]);
  for (let i = chars.length - 4; i < chars.length; i++) {
    chars[i] = toDigit(chars[i]);
  }
  const out = chars.join('');
  return /^[A-Z]{2}\d{2}[A-Z]{0,2}\d{4}$/.test(out) ? out : null;
}

export function normalizePlateCandidate(rawText: string, rawConfidence: number): NormalizedPlateResult | null {
  if (!rawText) return null;

  const lines = rawText
    .toUpperCase()
    .split(/[\r\n]+/)
    .map((l) => l.replace(/[^A-Z0-9]/g, ''))
    .filter((l) => l.length >= 2);

  const candidatesToTest: string[] = [];
  const joined = rawText.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (joined.length >= 5) candidatesToTest.push(joined);

  for (let i = 0; i < lines.length - 1; i++) {
    const pair = lines[i] + lines[i + 1];
    if (pair.length >= 6 && pair.length <= 12) candidatesToTest.push(pair);
  }
  for (const line of lines) {
    if (line.length >= 5 && line.length <= 11) candidatesToTest.push(line);
  }

  const indianRtoRegex = /^[A-Z]{2}(?:[1-9][A-Z]{1,2}|\d{2}[A-Z]{1,3})\d{4}$/;
  const indianLegacyRegex = /^[A-Z]{2}(?:[1-9]|\d{2})[A-Z]{0,2}\d{3,4}$/;
  const bhSeriesRegex = /^\d{2}BH\d{4}[A-Z]{1,2}$/;
  const embeddedIndianRegex = /[A-Z]{2}(?:[1-9][A-Z]{1,2}|\d{2}[A-Z]{1,3})\d{4}/;

  const expandedCandidates: string[] = [];
  for (const c of candidatesToTest) {
    if (c.startsWith('IND') && c.length >= 10) {
      expandedCandidates.push(c.slice(3));
    }
    if (c.startsWith('IN') && c.length >= 11 && INDIAN_RTO_CODES.has(c.slice(2, 4))) {
      expandedCandidates.push(c.slice(2));
    }
    const embedded = c.match(embeddedIndianRegex);
    if (embedded) {
      expandedCandidates.push(embedded[0]);
    }
    expandedCandidates.push(c);
  }

  for (const token of expandedCandidates) {
    const slice = token.length > 10 ? token.slice(0, 10) : token;
    if (slice.length < 6 || slice.length > 10) continue;

    const letterCount = (slice.match(/[A-Z]/g) || []).length;
    const digitCount = (slice.match(/\d/g) || []).length;
    if (letterCount < 2 || digitCount < 2) continue;

    if (/(.)\1{3,}/.test(slice)) continue;
    const barChars = (slice.match(/[IL1]/g) || []).length;
    if (barChars >= slice.length * 0.6) continue;

    const prefix = slice.slice(0, 2);
    const knownState = INDIAN_RTO_CODES.has(prefix);

    if (indianRtoRegex.test(slice) || bhSeriesRegex.test(slice)) {
      // Exact 9-10 char Indian RTO format with valid state code has very low false-positive rate even when Tesseract reports low page confidence
      if (knownState && rawConfidence >= 0) {
        return { plate: slice, isStandardIndian: true, isKnownStateCode: true, confidenceBoost: 28 };
      }
      if (!knownState && rawConfidence >= 65) {
        return { plate: slice, isStandardIndian: true, isKnownStateCode: false, confidenceBoost: 14 };
      }
    }

    if (indianLegacyRegex.test(slice) && knownState && rawConfidence >= 55) {
      return { plate: slice, isStandardIndian: true, isKnownStateCode: true, confidenceBoost: 16 };
    }

    if (slice.length >= 9 && slice.length <= 10 && rawConfidence >= 0) {
      const repaired = repairIndianPlateFormat(slice);
      if (repaired && INDIAN_RTO_CODES.has(repaired.slice(0, 2))) {
        let diffs = 0;
        for (let k = 0; k < slice.length; k++) if (slice[k] !== repaired[k]) diffs++;
        if (diffs <= 2 && (diffs <= 1 || rawConfidence >= 40)) {
          return { plate: repaired, isStandardIndian: true, isKnownStateCode: true, confidenceBoost: 16 };
        }
      }
    }

    if (rawConfidence >= 74 && slice.length >= 6 && slice.length <= 8 && letterCount >= 2 && digitCount >= 2) {
      return { plate: slice, isStandardIndian: false, isKnownStateCode: false, confidenceBoost: 6 };
    }
  }

  return null;
}

function measureSharpness(gray: Float32Array, w: number, h: number): number {
  if (w < 4 || h < 4) return 0;
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const lap =
        4 * gray[row + x] -
        gray[row + x - 1] -
        gray[row + x + 1] -
        gray[row - w + x] -
        gray[row + w + x];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return sumSq / count - mean * mean;
}

/**
 * Connected-component rotated plate detector.
 * Finds bright white/yellow plate regions (even tilted 20-45 degrees!) filled with
 * high-contrast dark character strokes, and computes exact PCA orientation & oriented bounds.
 */
function findPlateBlobsInRegion(
  frameCanvas: HTMLCanvasElement,
  regionX: number,
  regionY: number,
  regionW: number,
  regionH: number,
  maxCandidates = 4,
  isFullFrame = false
): PlateCandidate[] {
  if (regionW < 40 || regionH < 24) return [];

  const maxDim = isFullFrame ? 640 : 420;
  const scale = regionW > maxDim ? maxDim / regionW : 1;
  const w = Math.max(48, Math.round(regionW * scale));
  const h = Math.max(36, Math.round(regionH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = w;
  workCanvas.height = h;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  ctx.drawImage(frameCanvas, regionX, regionY, regionW, regionH, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const n = w * h;
  const gray = new Float32Array(n);
  const plateMask = new Uint8Array(n);
  const edgeMap = new Float32Array(n);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[p] = lum;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const isWhitePlate = lum > 118 && maxC - minC < 48;
    const isYellowPlate = r > 130 && g > 105 && b < 115 && r - b > 35;
    plateMask[p] = isWhitePlate || isYellowPlate ? 1 : 0;
  }

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx = Math.abs(gray[idx + 1] - gray[idx - 1]);
      const gy = Math.abs(gray[idx + w] - gray[idx - w]);
      const g = gx + gy * 0.6;
      edgeMap[idx] = g > 24 ? g : 0;
    }
  }

  // Dilate bright plate mask (5x3) to bridge dark character strokes inside the plate
  const closed = new Uint8Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 2; x < w - 2; x++) {
      const idx = y * w + x;
      if (
        plateMask[idx] ||
        plateMask[idx - 1] ||
        plateMask[idx + 1] ||
        plateMask[idx - 2] ||
        plateMask[idx + 2] ||
        plateMask[idx - w] ||
        plateMask[idx + w]
      ) {
        closed[idx] = 1;
      }
    }
  }

  // Connected components BFS
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const candidates: PlateCandidate[] = [];
  const minArea = isFullFrame ? Math.max(120, n * 0.0008) : Math.max(90, n * 0.003);
  const maxArea = isFullFrame ? n * 0.08 : n * 0.22;

  for (let start = 0; start < n; start++) {
    if (!closed[start] || visited[start]) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    const pixels: number[] = [];
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;
    let edgeSum = 0;
    let darkInkCount = 0;
    let brightPlateCount = 0;

    while (head < tail) {
      const cur = queue[head++];
      pixels.push(cur);
      const px = cur % w;
      const py = (cur - px) / w;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      sumX += px;
      sumY += py;
      edgeSum += edgeMap[cur];
      if (plateMask[cur]) brightPlateCount++;
      else darkInkCount++;

      // 4-connected neighbors
      if (px > 0 && closed[cur - 1] && !visited[cur - 1]) {
        visited[cur - 1] = 1;
        queue[tail++] = cur - 1;
      }
      if (px < w - 1 && closed[cur + 1] && !visited[cur + 1]) {
        visited[cur + 1] = 1;
        queue[tail++] = cur + 1;
      }
      if (py > 0 && closed[cur - w] && !visited[cur - w]) {
        visited[cur - w] = 1;
        queue[tail++] = cur - w;
      }
      if (py < h - 1 && closed[cur + w] && !visited[cur + w]) {
        visited[cur + w] = 1;
        queue[tail++] = cur + w;
      }
    }

    const area = pixels.length;
    if (area < minArea || area > maxArea) continue;

    const meanEdge = edgeSum / area;
    const inkRatio = darkInkCount / area;
    // Plates must have character edges and dark strokes inside bright surface
    if (meanEdge < 7 || inkRatio < 0.08 || inkRatio > 0.62) continue;

    const meanX = sumX / area;
    const meanY = sumY / area;
    let mu20 = 0;
    let mu02 = 0;
    let mu11 = 0;

    for (let i = 0; i < area; i++) {
      const idx = pixels[i];
      const dx = (idx % w) - meanX;
      const dy = Math.floor(idx / w) - meanY;
      mu20 += dx * dx;
      mu02 += dy * dy;
      mu11 += dx * dy;
    }

    // Principal axis angle in [-pi/2, pi/2]
    let angle = 0.5 * Math.atan2(2 * mu11, mu20 - mu02);
    // Keep plate nearly horizontal-ish within [-60 deg, +60 deg]
    if (angle > Math.PI / 3) angle -= Math.PI / 2;
    if (angle < -Math.PI / 3) angle += Math.PI / 2;

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (let i = 0; i < area; i++) {
      const idx = pixels[i];
      const dx = (idx % w) - meanX;
      const dy = Math.floor(idx / w) - meanY;
      const u = dx * cosA + dy * sinA;
      const v = -dx * sinA + dy * cosA;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const lenU = maxU - minU + 1;
    const lenV = maxV - minV + 1;
    const plateW = Math.max(lenU, lenV);
    const plateH = Math.min(lenU, lenV);
    if (lenV > lenU) {
      angle += angle >= 0 ? -Math.PI / 2 : Math.PI / 2;
    }

    const ar = plateW / Math.max(1, plateH);
    if (plateW < 28 || plateH < 7 || ar < 1.45 || ar > 6.5) continue;

    // Rectangularity: real plates fill most of their oriented bounding box
    const rectFill = area / (plateW * plateH);
    if (rectFill < 0.42) continue;

    const midU = (minU + maxU) / 2;
    const midV = (minV + maxV) / 2;
    const centerX = meanX + midU * Math.cos(angle) - midV * Math.sin(angle);
    const centerY = meanY + midU * Math.sin(angle) + midV * Math.cos(angle);

    // Aspect ratio preference around 3.5-4.5 (1-line) or 1.8-2.4 (2-line)
    const arBonus = ar >= 2.2 && ar <= 5.2 ? 1.35 : 1.0;
    const inkBonus = inkRatio >= 0.14 && inkRatio <= 0.45 ? 1.3 : 0.9;
    const score = meanEdge * rectFill * arBonus * inkBonus * Math.sqrt(plateW);

    candidates.push({
      cx: regionX + centerX / scale,
      cy: regionY + centerY / scale,
      w: plateW / scale,
      h: plateH / scale,
      angle,
      score,
      ax: regionX + minX / scale,
      ay: regionY + minY / scale,
      aw: (maxX - minX + 1) / scale,
      ah: (maxY - minY + 1) / scale,
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  const selected: PlateCandidate[] = [];
  for (const cand of candidates) {
    const overlaps = selected.some((s) => computeIoUAxis(s, cand) > 0.28);
    if (!overlaps) {
      selected.push(cand);
      if (selected.length >= maxCandidates) break;
    }
  }

  return selected;
}

/**
 * Integral-image sliding-window horizontal plate detector as a complementary
 * fallback when a plate is low-contrast or partially shadowed.
 */
function findSlidingPlateCandidates(
  frameCanvas: HTMLCanvasElement,
  regionX: number,
  regionY: number,
  regionW: number,
  regionH: number,
  maxCandidates = 2
): PlateCandidate[] {
  if (regionW < 36 || regionH < 22) return [];

  const targetW = Math.min(340, Math.max(96, Math.round(regionW)));
  const scale = targetW / regionW;
  const targetH = Math.max(48, Math.round(regionH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = targetW;
  workCanvas.height = targetH;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  ctx.drawImage(frameCanvas, regionX, regionY, regionW, regionH, 0, 0, targetW, targetH);
  const { data } = ctx.getImageData(0, 0, targetW, targetH);

  const gray = new Float32Array(targetW * targetH);
  const plateColor = new Float32Array(targetW * targetH);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[p] = lum;
    const isWhitePlate = lum > 125 && Math.max(r, g, b) - Math.min(r, g, b) < 44;
    const isYellowPlate = r > 135 && g > 110 && b < 115 && r - b > 35;
    plateColor[p] = isWhitePlate || isYellowPlate ? 1 : 0;
  }

  const stride = targetW + 1;
  const edgeInt = new Float32Array(stride * (targetH + 1));
  const colorInt = new Float32Array(stride * (targetH + 1));

  for (let y = 0; y < targetH; y++) {
    let rowEdgeSum = 0;
    let rowColorSum = 0;
    const rowOff = y * targetW;
    const intRow = (y + 1) * stride;
    const prevIntRow = y * stride;

    for (let x = 0; x < targetW; x++) {
      let edge = 0;
      if (x > 0 && x < targetW - 1) {
        const dx = Math.abs(gray[rowOff + x + 1] - gray[rowOff + x - 1]);
        edge = dx > 20 ? dx : 0;
      }
      rowEdgeSum += edge;
      rowColorSum += plateColor[rowOff + x];

      edgeInt[intRow + x + 1] = edgeInt[prevIntRow + x + 1] + rowEdgeSum;
      colorInt[intRow + x + 1] = colorInt[prevIntRow + x + 1] + rowColorSum;
    }
  }

  const rectSum = (intArr: Float32Array, x0: number, y0: number, x1: number, y1: number) =>
    intArr[y1 * stride + x1] - intArr[y0 * stride + x1] - intArr[y1 * stride + x0] + intArr[y0 * stride + x0];

  const scored: PlateCandidate[] = [];
  const widthFractions = [0.2, 0.28, 0.36, 0.46];
  const aspectRatios = [4.0, 3.0, 2.0];

  for (const wf of widthFractions) {
    const bw = Math.round(targetW * wf);
    if (bw < 28 || bw >= targetW) continue;

    for (const ar of aspectRatios) {
      const bh = Math.round(bw / ar);
      if (bh < 10 || bh >= targetH * 0.6) continue;

      const stepX = Math.max(4, Math.round(bw * 0.16));
      const stepY = Math.max(3, Math.round(bh * 0.2));

      for (let y = Math.round(targetH * 0.1); y <= targetH - bh; y += stepY) {
        for (let x = 0; x <= targetW - bw; x += stepX) {
          const area = bw * bh;
          const meanEdge = rectSum(edgeInt, x, y, x + bw, y + bh) / area;
          const meanColor = rectSum(colorInt, x, y, x + bw, y + bh) / area;
          if (meanEdge < 8 || meanColor < 0.18) continue;

          const cxNorm = (x + bw / 2) / targetW;
          const cyNorm = (y + bh / 2) / targetH;
          const hPrior = 1 - Math.abs(cxNorm - 0.5) * 0.6;
          const vPrior = cyNorm >= 0.3 && cyNorm <= 0.9 ? 1.2 : 0.75;

          const score = meanEdge * (0.6 + meanColor * 1.5) * hPrior * vPrior;
          const ax = regionX + x / scale;
          const ay = regionY + y / scale;
          const aw = bw / scale;
          const ah = bh / scale;
          scored.push({
            cx: ax + aw / 2,
            cy: ay + ah / 2,
            w: aw,
            h: ah,
            angle: 0,
            score,
            ax,
            ay,
            aw,
            ah,
          });
        }
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const selected: PlateCandidate[] = [];
  for (const cand of scored) {
    if (!selected.some((s) => computeIoUAxis(s, cand) > 0.3)) {
      selected.push(cand);
      if (selected.length >= maxCandidates) break;
    }
  }
  return selected;
}

function computeIoUAxis(
  a: { ax: number; ay: number; aw: number; ah: number },
  b: { ax: number; ay: number; aw: number; ah: number }
): number {
  const x1 = Math.max(a.ax, b.ax);
  const y1 = Math.max(a.ay, b.ay);
  const x2 = Math.min(a.ax + a.aw, b.ax + b.aw);
  const y2 = Math.min(a.ay + a.ah, b.ay + b.ah);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  return inter / (a.aw * a.ah + b.aw * b.ah - inter);
}

/**
 * Extracts a deskewed (straightened horizontal) upscaled plate crop with generous padding
 * so edge characters like 'JK' and '8' are never clipped, then produces:
 * - enhanced: contrast-stretched + sharpened grayscale with 22px white quiet-zone border
 * - adaptive: local adaptive thresholded binary image with quiet-zone border
 * - inverted: optional dark-plate inverted threshold
 */
function prepareDeskewedPlateVariants(
  frameCanvas: HTMLCanvasElement,
  cand: PlateCandidate,
  angleOverride?: number
): {
  enhanced: HTMLCanvasElement;
  adaptive: HTMLCanvasElement;
  inverted: HTMLCanvasElement | null;
  previewUrl: string;
  sharpness: number;
  aspectRatio: number;
  charCount: number;
} {
  const angle = angleOverride !== undefined ? angleOverride : cand.angle;
  // Balanced padding (12% width, 16% height) preserves outer characters while limiting dark bumper bleed
  const paddedW = cand.w * 1.12;
  const paddedH = cand.h * 1.16;

  const scale = Math.max(2.6, Math.min(5.5, 115 / Math.max(1, cand.h)));
  const innerW = Math.max(200, Math.min(640, Math.round(paddedW * scale)));
  const innerH = Math.max(68, Math.min(280, Math.round(paddedH * scale)));
  const border = 22;
  const outW = innerW + border * 2;
  const outH = innerH + border * 2;

  // Render deskewed inner crop
  const innerCanvas = document.createElement('canvas');
  innerCanvas.width = innerW;
  innerCanvas.height = innerH;
  const iCtx = innerCanvas.getContext('2d', { willReadFrequently: true })!;
  iCtx.fillStyle = '#FFFFFF';
  iCtx.fillRect(0, 0, innerW, innerH);
  iCtx.imageSmoothingEnabled = true;
  iCtx.imageSmoothingQuality = 'high';

  iCtx.save();
  iCtx.translate(innerW / 2, innerH / 2);
  iCtx.rotate(-angle);
  iCtx.scale(innerW / paddedW, innerH / paddedH);
  iCtx.drawImage(frameCanvas, -cand.cx, -cand.cy);
  iCtx.restore();

  // Preview crop snapshot for UI display
  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = Math.max(180, Math.min(340, Math.round(innerW * 0.55)));
  previewCanvas.height = Math.max(54, Math.min(140, Math.round(innerH * 0.55)));
  const pCtx = previewCanvas.getContext('2d');
  if (pCtx) {
    pCtx.imageSmoothingEnabled = true;
    pCtx.imageSmoothingQuality = 'high';
    pCtx.drawImage(innerCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
  }

  const innerImg = iCtx.getImageData(0, 0, innerW, innerH);
  const id = innerImg.data;
  const totalPx = innerW * innerH;
  const grays = new Float32Array(totalPx);
  const hist = new Uint32Array(256);

  let lumSum = 0;
  for (let i = 0, p = 0; i < id.length; i += 4, p++) {
    const r = id[i];
    const g = id[i + 1];
    const b = id[i + 2];
    // Suppress bright red decorative/dealer strips on plates so they don't turn black & merge with characters
    const isRedStrip = r > 105 && r > g * 1.38 && r > b * 1.38;
    const gVal = isRedStrip ? Math.min(255, Math.max(r + 45, 200)) : 0.299 * r + 0.587 * g + 0.114 * b;
    grays[p] = gVal;
    lumSum += gVal;
    hist[Math.min(255, Math.max(0, Math.round(gVal)))]++;
  }
  const meanLum = lumSum / Math.max(1, totalPx);
  const sharpness = measureSharpness(grays, innerW, innerH);

  let low = 0;
  let high = 255;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= totalPx * 0.02) {
      low = i;
      break;
    }
  }
  acc = 0;
  for (let i = 255; i >= 0; i--) {
    acc += hist[i];
    if (acc >= totalPx * 0.02) {
      high = i;
      break;
    }
  }
  const span = Math.max(24, high - low);

  const stretched = new Float32Array(totalPx);
  for (let p = 0; p < totalPx; p++) {
    stretched[p] = Math.max(0, Math.min(255, ((grays[p] - low) * 255) / span));
  }

  // 1) Enhanced contrast-stretched + unsharp-masked grayscale with quiet-zone border
  const enhanced = document.createElement('canvas');
  enhanced.width = outW;
  enhanced.height = outH;
  const eCtx = enhanced.getContext('2d', { willReadFrequently: true })!;
  eCtx.fillStyle = '#FFFFFF';
  eCtx.fillRect(0, 0, outW, outH);
  const eImg = eCtx.getImageData(0, 0, outW, outH);
  const ed = eImg.data;

  for (let y = 1; y < innerH - 1; y++) {
    for (let x = 1; x < innerW - 1; x++) {
      const idx = y * innerW + x;
      const sharp =
        5 * stretched[idx] -
        stretched[idx - 1] -
        stretched[idx + 1] -
        stretched[idx - innerW] -
        stretched[idx + innerW];
      const val = Math.max(0, Math.min(255, Math.round(stretched[idx] * 0.6 + sharp * 0.4)));
      const di = ((y + border) * outW + (x + border)) * 4;
      ed[di] = val;
      ed[di + 1] = val;
      ed[di + 2] = val;
      ed[di + 3] = 255;
    }
  }
  eCtx.putImageData(eImg, 0, 0);

  // 2) Local adaptive threshold via integral image
  const sStride = innerW + 1;
  const sInt = new Float32Array(sStride * (innerH + 1));
  for (let y = 0; y < innerH; y++) {
    let rowSum = 0;
    const rOff = y * innerW;
    const iOff = (y + 1) * sStride;
    const pOff = y * sStride;
    for (let x = 0; x < innerW; x++) {
      rowSum += stretched[rOff + x];
      sInt[iOff + x + 1] = sInt[pOff + x + 1] + rowSum;
    }
  }

  const winR = Math.max(12, Math.round(innerH * 0.26));
  const binaryMask = new Uint8Array(totalPx); // 1 = ink (black), 0 = background (white)
  const invBinaryMask = meanLum < 105 ? new Uint8Array(totalPx) : null;

  for (let y = 0; y < innerH; y++) {
    const y0 = Math.max(0, y - winR);
    const y1 = Math.min(innerH, y + winR + 1);
    for (let x = 0; x < innerW; x++) {
      const x0 = Math.max(0, x - winR);
      const x1 = Math.min(innerW, x + winR + 1);
      const count = (x1 - x0) * (y1 - y0);
      const localMean =
        (sInt[y1 * sStride + x1] - sInt[y0 * sStride + x1] - sInt[y1 * sStride + x0] + sInt[y0 * sStride + x0]) /
        count;

      const px = stretched[y * innerW + x];
      const pIdx = y * innerW + x;
      binaryMask[pIdx] = px < localMean - 11 ? 1 : 0;
      if (invBinaryMask) {
        invBinaryMask[pIdx] = px > localMean + 11 ? 1 : 0;
      }
    }
  }

  // Clean dark outer bumper/frame bars & tiny dealer text/noise speckles WITHOUT erasing edge characters
  const cleanBinaryPlateMask = (mask: Uint8Array): number => {
    const queue = new Int32Array(totalPx);
    const vis = new Uint8Array(totalPx);
    const minCompArea = Math.max(12, Math.round(innerH * 0.22));
    let validCharCount = 0;

    for (let i = 0; i < totalPx; i++) {
      if (mask[i] !== 1 || vis[i]) continue;
      let hPtr = 0;
      let tPtr = 0;
      queue[tPtr++] = i;
      vis[i] = 1;
      let minX = innerW, maxX = 0, minY = innerH, maxY = 0;
      let touchesBorder = false;
      const compPixels: number[] = [];

      while (hPtr < tPtr) {
        const cur = queue[hPtr++];
        compPixels.push(cur);
        const cx = cur % innerW;
        const cy = (cur - cx) / innerW;
        if (cx <= 1 || cx >= innerW - 2 || cy <= 1 || cy >= innerH - 2) {
          touchesBorder = true;
        }
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0 && mask[cur - 1] === 1 && !vis[cur - 1]) { vis[cur - 1] = 1; queue[tPtr++] = cur - 1; }
        if (cx < innerW - 1 && mask[cur + 1] === 1 && !vis[cur + 1]) { vis[cur + 1] = 1; queue[tPtr++] = cur + 1; }
        if (cy > 0 && mask[cur - innerW] === 1 && !vis[cur - innerW]) { vis[cur - innerW] = 1; queue[tPtr++] = cur - innerW; }
        if (cy < innerH - 1 && mask[cur + innerW] === 1 && !vis[cur + innerW]) { vis[cur + innerW] = 1; queue[tPtr++] = cur + innerW; }
      }

      const ch = maxY - minY + 1;
      const cw = maxX - minX + 1;
      const isBorderBumper =
        touchesBorder && (cw > innerW * 0.34 || ch > innerH * 0.85 || compPixels.length > totalPx * 0.11);
      const isSpeckle = compPixels.length < minCompArea || ch < innerH * 0.15;
      const isWideBar = cw > innerW * 0.45 && ch < innerH * 0.2;
      const isHugeBlob = cw > innerW * 0.4 && ch > innerH * 0.88;
      if (isBorderBumper || isSpeckle || isWideBar || isHugeBlob) {
        for (const p of compPixels) mask[p] = 0;
      } else if (ch >= innerH * 0.22 && cw <= innerW * 0.22) {
        validCharCount++;
      }
    }
    return validCharCount;
  };

  const charCount = cleanBinaryPlateMask(binaryMask);
  const invCharCount = invBinaryMask ? cleanBinaryPlateMask(invBinaryMask) : 0;

  const adaptive = document.createElement('canvas');
  adaptive.width = outW;
  adaptive.height = outH;
  const aCtx = adaptive.getContext('2d', { willReadFrequently: true })!;
  aCtx.fillStyle = '#FFFFFF';
  aCtx.fillRect(0, 0, outW, outH);
  const aImg = aCtx.getImageData(0, 0, outW, outH);
  const ad = aImg.data;

  let inverted: HTMLCanvasElement | null = null;
  let invCtx: CanvasRenderingContext2D | null = null;
  let invImg: ImageData | null = null;
  if (invBinaryMask) {
    inverted = document.createElement('canvas');
    inverted.width = outW;
    inverted.height = outH;
    invCtx = inverted.getContext('2d', { willReadFrequently: true })!;
    invCtx.fillStyle = '#FFFFFF';
    invCtx.fillRect(0, 0, outW, outH);
    invImg = invCtx.getImageData(0, 0, outW, outH);
  }

  for (let y = 0; y < innerH; y++) {
    for (let x = 0; x < innerW; x++) {
      const pIdx = y * innerW + x;
      const val = binaryMask[pIdx] === 1 ? 0 : 255;
      const di = ((y + border) * outW + (x + border)) * 4;
      ad[di] = val;
      ad[di + 1] = val;
      ad[di + 2] = val;
      ad[di + 3] = 255;

      if (invImg && invBinaryMask) {
        const invVal = invBinaryMask[pIdx] === 1 ? 0 : 255;
        invImg.data[di] = invVal;
        invImg.data[di + 1] = invVal;
        invImg.data[di + 2] = invVal;
        invImg.data[di + 3] = 255;
      }
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  if (invCtx && invImg) {
    invCtx.putImageData(invImg, 0, 0);
  }

  return {
    enhanced,
    adaptive,
    inverted,
    previewUrl: previewCanvas.toDataURL('image/jpeg', 0.9),
    sharpness,
    aspectRatio: cand.w / Math.max(1, cand.h),
    charCount: Math.max(charCount, invCharCount),
  };
}

async function recognizePlateCandidate(
  worker: Worker,
  frameCanvas: HTMLCanvasElement,
  cand: PlateCandidate
): Promise<{
  plate: string;
  confidence: number;
  previewUrl: string;
  isStandardIndian: boolean;
  isKnownStateCode: boolean;
  sharpness: number;
} | null> {
  if (cand.w < 34 || cand.h < 10) return null;

  const tryAtAngle = async (angleVal?: number) => {
    const { enhanced, adaptive, inverted, previewUrl, sharpness, aspectRatio, charCount } =
      prepareDeskewedPlateVariants(frameCanvas, cand, angleOverrideOrUndefined(angleVal));

    // Fast pre-OCR filter: real license plates contain >= 4 character-sized components
    if (charCount < 3) return { result: null, charCount };

    const targetPsm = aspectRatio < 2.2 ? PSM.SINGLE_BLOCK : PSM.SINGLE_LINE;
    await worker.setParameters({ tessedit_pageseg_mode: targetPsm });

    const runOne = async (canvas: HTMLCanvasElement) => {
      const res = await worker.recognize(canvas);
      const norm = normalizePlateCandidate(res.data.text || '', res.data.confidence || 0);
      if (!norm) return null;
      const conf = Math.min(99.2, Math.max(58, (res.data.confidence || 65) + norm.confidenceBoost));
      return {
        plate: norm.plate,
        confidence: Math.round(conf * 10) / 10,
        previewUrl,
        isStandardIndian: norm.isStandardIndian,
        isKnownStateCode: norm.isKnownStateCode,
        sharpness,
      };
    };

    const first = await runOne(adaptive);
    if (first && first.isKnownStateCode) return { result: first, charCount };

    const second = await runOne(enhanced);
    let best = pickBetterOcr(first, second);
    if (best && best.isKnownStateCode) return { result: best, charCount };

    if (inverted && !best) {
      const third = await runOne(inverted);
      best = pickBetterOcr(best, third);
    }

    if (!best && targetPsm === PSM.SINGLE_LINE && charCount >= 5) {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      best = pickBetterOcr(best, await runOne(adaptive));
    }

    return { result: best, charCount };
  };

  const primary = await tryAtAngle(cand.angle);
  let best = primary.result;

  // Only retry tilt refinements if crop actually looks character-rich (>= 4 char components)
  if ((!best || !best.isKnownStateCode) && primary.charCount >= 4 && cand.w >= 50) {
    for (const delta of [-0.11, 0.11]) {
      const alt = await tryAtAngle(cand.angle + delta);
      best = pickBetterOcr(best, alt.result);
      if (best && best.isKnownStateCode) break;
    }
  }

  return best;
}

function angleOverrideOrUndefined(v?: number): number | undefined {
  return v;
}

function pickBetterOcr<
  T extends { confidence: number; isStandardIndian: boolean; isKnownStateCode: boolean }
>(a: T | null, b: T | null): T | null {
  if (!a) return b;
  if (!b) return a;
  if (a.isKnownStateCode !== b.isKnownStateCode) return a.isKnownStateCode ? a : b;
  if (a.isStandardIndian !== b.isStandardIndian) return a.isStandardIndian ? a : b;
  return b.confidence > a.confidence ? b : a;
}

function toPercentBbox(
  x: number,
  y: number,
  w: number,
  h: number,
  frameW: number,
  frameH: number
): BoundingBox {
  return {
    x: Math.max(0, Math.min(98, (x / frameW) * 100)),
    y: Math.max(0, Math.min(98, (y / frameH) * 100)),
    width: Math.max(2, Math.min(100, (w / frameW) * 100)),
    height: Math.max(2, Math.min(100, (h / frameH) * 100)),
  };
}

function bboxIoU(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  return inter / (a.width * a.height + b.width * b.height - inter);
}

function matchOrCreateTrack(
  tracks: TrackState[],
  bbox: BoundingBox,
  vehicleType: string,
  timestampSec: number
): TrackState {
  let bestTrack: TrackState | null = null;
  let bestScore = 0;

  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;

  for (const tr of tracks) {
    if (Math.abs(timestampSec - tr.lastSeenSec) > 4.5) continue;
    const iou = bboxIoU(tr.bbox, bbox);
    const tcx = tr.bbox.x + tr.bbox.width / 2;
    const tcy = tr.bbox.y + tr.bbox.height / 2;
    const dist = Math.hypot(cx - tcx, cy - tcy);
    const score = iou > 0.16 ? iou + 0.5 : dist < 20 ? (20 - dist) / 40 : 0;
    if (score > bestScore) {
      bestScore = score;
      bestTrack = tr;
    }
  }

  if (bestTrack && bestScore > 0.22) {
    bestTrack.bbox = bbox;
    bestTrack.lastSeenSec = timestampSec;
    return bestTrack;
  }

  const index = tracks.length + 1;
  const created: TrackState = {
    trackingId: `TRK-${String(index).padStart(5, '0')}`,
    vehicleId: `VH-REAL-${String(index).padStart(4, '0')}`,
    bbox,
    lastSeenSec: timestampSec,
    vehicleType,
    votes: new Map(),
  };
  tracks.push(created);
  return created;
}

function recordTrackPlateVote(
  track: TrackState,
  plate: string,
  confidence: number,
  sharpness: number,
  cropUrl: string,
  timestampSec: number,
  bbox: BoundingBox,
  isStandardIndian: boolean,
  isKnownStateCode: boolean
): {
  plate: string;
  confidence: number;
  cropUrl: string;
  timestamp: number;
  bbox: BoundingBox;
} {
  const weight =
    confidence *
    (isKnownStateCode ? 1.35 : isStandardIndian ? 1.15 : 0.85) *
    (1 + Math.min(0.4, sharpness / 2500));

  const existing = track.votes.get(plate);
  if (!existing) {
    track.votes.set(plate, {
      plate,
      count: 1,
      totalScore: weight,
      bestConfidence: confidence,
      bestSharpness: sharpness,
      bestCropUrl: cropUrl,
      bestTimestamp: timestampSec,
      bestBbox: bbox,
      isStandardIndian,
    });
  } else {
    existing.count += 1;
    existing.totalScore += weight;
    if (confidence > existing.bestConfidence || sharpness > existing.bestSharpness * 1.2) {
      existing.bestConfidence = Math.max(existing.bestConfidence, confidence);
      existing.bestSharpness = Math.max(existing.bestSharpness, sharpness);
      existing.bestCropUrl = cropUrl;
      existing.bestTimestamp = timestampSec;
      existing.bestBbox = bbox;
    }
  }

  const allVotes = Array.from(track.votes.values()).sort((a, b) => b.totalScore - a.totalScore);
  const topVote = allVotes[0];
  const sameLen = allVotes.filter((v) => v.plate.length === topVote.plate.length);
  let finalPlate = topVote.plate;

  if (sameLen.length >= 2) {
    const chars: string[] = [];
    for (let pos = 0; pos < topVote.plate.length; pos++) {
      const charScores = new Map<string, number>();
      for (const v of sameLen) {
        const ch = v.plate[pos];
        charScores.set(ch, (charScores.get(ch) || 0) + v.totalScore);
      }
      let bestCh = topVote.plate[pos];
      let bestScore = -1;
      for (const [ch, sc] of charScores.entries()) {
        if (sc > bestScore) {
          bestScore = sc;
          bestCh = ch;
        }
      }
      chars.push(bestCh);
    }
    const merged = chars.join('');
    const verified = normalizePlateCandidate(merged, topVote.bestConfidence);
    if (verified) {
      finalPlate = verified.plate;
    }
  }

  const boostedConf = Math.min(
    99.5,
    Math.round((topVote.bestConfidence + Math.min(6, (topVote.count - 1) * 1.8)) * 10) / 10
  );

  track.consensusPlate = finalPlate;
  track.consensusConfidence = boostedConf;
  track.consensusCropUrl = topVote.bestCropUrl;
  track.consensusBbox = topVote.bestBbox;
  track.consensusTimestamp = topVote.bestTimestamp;

  return {
    plate: finalPlate,
    confidence: boostedConf,
    cropUrl: topVote.bestCropUrl,
    timestamp: topVote.bestTimestamp,
    bbox: topVote.bestBbox,
  };
}

export function captureVideoFrameCanvas(videoEl: HTMLVideoElement): HTMLCanvasElement | null {
  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  if (!vw || !vh) return null;

  const maxWidth = 1920;
  const scale = vw > maxWidth ? maxWidth / vw : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vw * scale);
  canvas.height = Math.round(vh * scale);

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function analyzeFrameCanvas(
  frameCanvas: HTMLCanvasElement,
  timestampSec: number,
  cameraId: string,
  cameraName: string,
  tracks: TrackState[] = [],
  idPrefix = 'REAL'
): Promise<DetectionEvent[]> {
  const events: DetectionEvent[] = [];
  const roundedSec = Math.round(timestampSec * 10) / 10;
  const timeFormatted = formatTime(roundedSec);
  const fw = frameCanvas.width;
  const fh = frameCanvas.height;

  // 1) Optional Gemini Vision backend if GEMINI_API_KEY is configured
  const hasGemini = await checkServerGeminiAvailable();
  if (hasGemini) {
    try {
      const jpegDataUrl = frameCanvas.toDataURL('image/jpeg', 0.88);
      const res = await fetch('/api/anpr/analyze-frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: jpegDataUrl, mimeType: 'image/jpeg' }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data?.available && Array.isArray(data.detections) && data.detections.length > 0) {
          data.detections.forEach((d: any, idx: number) => {
            const bbox: BoundingBox = d.bbox
              ? {
                  x: Math.max(0, Math.min(95, Number(d.bbox.x) || 20)),
                  y: Math.max(0, Math.min(95, Number(d.bbox.y) || 20)),
                  width: Math.max(3, Math.min(100, Number(d.bbox.width) || 20)),
                  height: Math.max(3, Math.min(100, Number(d.bbox.height) || 20)),
                }
              : { x: 25, y: 25, width: 35, height: 35 };

            const rawPlate = typeof d.numberPlate === 'string'
              ? d.numberPlate.toUpperCase().replace(/[^A-Z0-9]/g, '')
              : '';
            const hasPlate = rawPlate.length >= 5 && /\d/.test(rawPlate) && /[A-Z]/.test(rawPlate);
            const vType = d.vehicleType || 'Vehicle';
            const track = matchOrCreateTrack(tracks, bbox, vType, roundedSec);
            const conf = Math.min(99.5, Math.max(60, Number(d.confidence) || 92));

            let cropUrl: string | undefined;
            let finalPlate = rawPlate;
            let finalConf = conf;

            if (hasPlate) {
              const pxBox: PlateCandidate = {
                cx: ((bbox.x + bbox.width / 2) / 100) * fw,
                cy: ((bbox.y + bbox.height / 2) / 100) * fh,
                w: (bbox.width / 100) * fw,
                h: (bbox.height / 100) * fh,
                angle: 0,
                score: 100,
                ax: (bbox.x / 100) * fw,
                ay: (bbox.y / 100) * fh,
                aw: (bbox.width / 100) * fw,
                ah: (bbox.height / 100) * fh,
              };
              const prep = prepareDeskewedPlateVariants(frameCanvas, pxBox, 0);
              cropUrl = prep.previewUrl;
              const voted = recordTrackPlateVote(
                track,
                rawPlate,
                conf,
                prep.sharpness,
                cropUrl,
                roundedSec,
                bbox,
                true,
                INDIAN_RTO_CODES.has(rawPlate.slice(0, 2))
              );
              finalPlate = voted.plate;
              finalConf = voted.confidence;
            }

            const evtType: DetectionType = hasPlate
              ? 'NUMBER_PLATE'
              : (d.category as DetectionType) || 'VEHICLE';
            const severity: Severity =
              evtType === 'NO_HELMET' || evtType === 'TRIPLE_RIDING' || evtType === 'WRONG_SIDE'
                ? 'HIGH'
                : 'LOW';

            events.push({
              id: `${idPrefix}-${Math.round(roundedSec * 10)}-${idx + 1}`,
              timestamp: roundedSec,
              timeFormatted,
              type: evtType,
              label: hasPlate
                ? `NUMBER_PLATE: ${finalPlate}`
                : `${evtType}: ${vType.toUpperCase()}`,
              confidence: finalConf,
              ocrConfidence: hasPlate ? finalConf : undefined,
              trackingId: track.trackingId,
              vehicleId: track.vehicleId,
              numberPlate: hasPlate ? finalPlate : undefined,
              vehicleType: vType,
              cameraId,
              cameraName,
              severity,
              bbox,
              details: d.details || (hasPlate ? `Detected ${vType} plate ${finalPlate} via Vision ANPR.` : `Detected ${vType} in frame.`),
              plateCropDataUrl: cropUrl,
              isSimulated: false,
              source: 'GEMINI_VISION',
            });
          });
          return events;
        }
      }
    } catch {
      // Fall through to local neural ANPR
    }
  }

  // 2) Local Neural Detection (COCO-SSD) + Rotated Plate Blobs + Deskewed Adaptive OCR
  const [model, worker] = await Promise.all([getCocoModel(), getOcrWorker()]);
  const predictions = await model.detect(frameCanvas, 20, 0.25);

  const vehiclePreds = predictions.filter((p) => VEHICLE_COCO_CLASSES.has(p.class));
  const personPreds = predictions.filter((p) => p.class === 'person' && p.score >= 0.4);

  let eventIdx = 1;
  const recognizedPlateBoxes: Array<{ ax: number; ay: number; aw: number; ah: number }> = [];

  for (const pred of vehiclePreds) {
    const [vx, vy, vw, vh] = pred.bbox;
    const vType = mapCocoClassToVehicleType(pred.class);
    const vBbox = toPercentBbox(vx, vy, vw, vh, fw, fh);
    const vConf = Math.round(pred.score * 1000) / 10;
    const track = matchOrCreateTrack(tracks, vBbox, vType, roundedSec);

    events.push({
      id: `${idPrefix}-${Math.round(roundedSec * 10)}-V${eventIdx++}`,
      timestamp: roundedSec,
      timeFormatted,
      type: 'VEHICLE',
      label: `VEHICLE: ${vType.toUpperCase()}`,
      confidence: vConf,
      trackingId: track.trackingId,
      vehicleId: track.vehicleId,
      numberPlate: track.consensusPlate,
      vehicleType: vType,
      cameraId,
      cameraName,
      severity: 'LOW',
      bbox: vBbox,
      details: `${vType} detected passing camera frame (${vConf.toFixed(1)}% confidence).`,
      isSimulated: false,
      source: 'LOCAL_ANPR',
    });

    if ((pred.class === 'bicycle' && vw < 140) || vw < 65 || vh < 50) continue;

    const roiX = Math.max(0, vx);
    const roiY = Math.max(0, vy + vh * 0.3);
    const roiW = Math.min(fw - roiX, vw);
    const roiH = Math.min(fh - roiY, vh * 0.7);

    // Fast path: if this tracked vehicle already has 2+ high-confidence votes for a plate, reuse it without heavy re-OCR
    const lockedVote = track.consensusPlate ? track.votes.get(track.consensusPlate) : undefined;
    if (lockedVote && lockedVote.count >= 2 && (track.consensusConfidence || 0) >= 92) {
      continue;
    }

    // Check top 2 rotated blob candidates first; only run sliding-window fallback if blobs fail
    const blobCands = findPlateBlobsInRegion(frameCanvas, roiX, roiY, roiW, roiH, 2, false);

    let bestPlateMatch: {
      plate: string;
      confidence: number;
      previewUrl: string;
      isStandardIndian: boolean;
      isKnownStateCode: boolean;
      sharpness: number;
      cand: PlateCandidate;
    } | null = null;

    for (const cand of blobCands) {
      const ocr = await recognizePlateCandidate(worker, frameCanvas, cand);
      if (ocr) {
        if (!bestPlateMatch || pickBetterOcr(bestPlateMatch, ocr) === ocr) {
          bestPlateMatch = { ...ocr, cand };
        }
        if (ocr.isKnownStateCode) break;
      }
    }

    if (!bestPlateMatch || !bestPlateMatch.isKnownStateCode) {
      const slideCands = findSlidingPlateCandidates(frameCanvas, roiX, roiY, roiW, roiH, 1);
      for (const sc of slideCands) {
        if (blobCands.some((bc) => computeIoUAxis(bc, sc) > 0.45)) continue;
        const ocr = await recognizePlateCandidate(worker, frameCanvas, sc);
        if (ocr && (!bestPlateMatch || pickBetterOcr(bestPlateMatch, ocr) === ocr)) {
          bestPlateMatch = { ...ocr, cand: sc };
        }
      }
    }

    if (bestPlateMatch) {
      recognizedPlateBoxes.push(bestPlateMatch.cand);
      const pBbox = toPercentBbox(
        bestPlateMatch.cand.ax,
        bestPlateMatch.cand.ay,
        bestPlateMatch.cand.aw,
        bestPlateMatch.cand.ah,
        fw,
        fh
      );

      const voted = recordTrackPlateVote(
        track,
        bestPlateMatch.plate,
        bestPlateMatch.confidence,
        bestPlateMatch.sharpness,
        bestPlateMatch.previewUrl,
        roundedSec,
        pBbox,
        bestPlateMatch.isStandardIndian,
        bestPlateMatch.isKnownStateCode
      );

      const parentEvt = events[events.length - 1];
      if (parentEvt) {
        parentEvt.numberPlate = voted.plate;
      }

      events.push({
        id: `${idPrefix}-${Math.round(roundedSec * 10)}-P${eventIdx++}`,
        timestamp: roundedSec,
        timeFormatted,
        type: 'NUMBER_PLATE',
        label: `NUMBER_PLATE: ${voted.plate}`,
        confidence: voted.confidence,
        ocrConfidence: voted.confidence,
        trackingId: track.trackingId,
        vehicleId: track.vehicleId,
        numberPlate: voted.plate,
        vehicleType: vType,
        cameraId,
        cameraName,
        severity: 'LOW',
        bbox: pBbox,
        details: `ANPR locked ${voted.plate} on ${vType} (${voted.confidence.toFixed(1)}% confidence).`,
        plateCropDataUrl: voted.cropUrl,
        isSimulated: false,
        source: 'LOCAL_ANPR',
      });
    }
  }

  // Run full-frame rotated plate blob pass (top 2) to catch tilted/close-up vehicles missed by COCO-SSD
  const fullBlobs = findPlateBlobsInRegion(
    frameCanvas,
    fw * 0.03,
    fh * 0.15,
    fw * 0.94,
    fh * 0.8,
    2,
    true
  );

  for (const cand of fullBlobs) {
    if (recognizedPlateBoxes.some((b) => computeIoUAxis(b, cand) > 0.2)) continue;

    const ocr = await recognizePlateCandidate(worker, frameCanvas, cand);
    if (ocr && (ocr.isKnownStateCode || ocr.confidence >= 78)) {
      recognizedPlateBoxes.push(cand);
      const pBbox = toPercentBbox(cand.ax, cand.ay, cand.aw, cand.ah, fw, fh);
      const track = matchOrCreateTrack(tracks, pBbox, 'Vehicle', roundedSec);
      const voted = recordTrackPlateVote(
        track,
        ocr.plate,
        ocr.confidence,
        ocr.sharpness,
        ocr.previewUrl,
        roundedSec,
        pBbox,
        ocr.isStandardIndian,
        ocr.isKnownStateCode
      );

      events.push({
        id: `${idPrefix}-${Math.round(roundedSec * 10)}-FP${eventIdx++}`,
        timestamp: roundedSec,
        timeFormatted,
        type: 'NUMBER_PLATE',
        label: `NUMBER_PLATE: ${voted.plate}`,
        confidence: voted.confidence,
        ocrConfidence: voted.confidence,
        trackingId: track.trackingId,
        vehicleId: track.vehicleId,
        numberPlate: voted.plate,
        vehicleType: 'Vehicle',
        cameraId,
        cameraName,
        severity: 'LOW',
        bbox: pBbox,
        details: `Frame ANPR locked plate ${voted.plate} (${voted.confidence.toFixed(1)}% confidence).`,
        plateCropDataUrl: voted.cropUrl,
        isSimulated: false,
        source: 'LOCAL_ANPR',
      });
    }
  }

  for (const person of personPreds.slice(0, 3)) {
    const [px, py, pw, ph] = person.bbox;
    const pConf = Math.round(person.score * 1000) / 10;
    events.push({
      id: `${idPrefix}-${Math.round(roundedSec * 10)}-H${eventIdx++}`,
      timestamp: roundedSec,
      timeFormatted,
      type: 'PERSON',
      label: 'PERSON / RIDER DETECTED',
      confidence: pConf,
      cameraId,
      cameraName,
      severity: 'LOW',
      bbox: toPercentBbox(px, py, pw, ph, fw, fh),
      details: `Person detected in camera view (${pConf.toFixed(1)}% confidence).`,
      isSimulated: false,
      source: 'LOCAL_ANPR',
    });
  }

  return events;
}

function waitForVideoEvent(video: HTMLVideoElement, eventName: string, timeoutMs = 6000): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error(`Timeout waiting for video ${eventName}`));
      }
    }, timeoutMs);

    const onEvent = () => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve();
      }
    };
    const onError = () => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('Video decoding error'));
      }
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener(eventName, onEvent);
      video.removeEventListener('error', onError);
    };

    video.addEventListener(eventName, onEvent, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

export async function scanUploadedVideoUrl(
  videoUrl: string,
  cameraId: string,
  cameraName: string,
  callbacks: {
    onProgress: (progress: ScanProgress) => void;
    onBatchEvents: (events: DetectionEvent[]) => void;
  },
  signal?: AbortSignal
): Promise<DetectionEvent[]> {
  const allEvents: DetectionEvent[] = [];
  const tracks: TrackState[] = [];

  callbacks.onProgress({
    status: 'LOADING_MODELS',
    processedFrames: 0,
    totalFrames: 0,
    platesFound: 0,
    vehiclesFound: 0,
    message: 'Initializing neural vehicle & ANPR OCR models...',
  });

  await preloadAnprModels();
  if (signal?.aborted) return allEvents;

  const hiddenVideo = document.createElement('video');
  hiddenVideo.muted = true;
  hiddenVideo.playsInline = true;
  hiddenVideo.preload = 'auto';
  hiddenVideo.crossOrigin = 'anonymous';
  hiddenVideo.src = videoUrl;

  try {
    if (hiddenVideo.readyState < 1) {
      await waitForVideoEvent(hiddenVideo, 'loadedmetadata', 10000);
    }
    if (signal?.aborted) return allEvents;

    const duration = isFinite(hiddenVideo.duration) && hiddenVideo.duration > 0 ? hiddenVideo.duration : 15;
    // Smart two-pass sampling:
    // Pass 1 samples evenly across the entire video so all vehicles/plates appear within seconds;
    // Pass 2 fills intermediate frames up to ~18 total samples for multi-frame consensus.
    const totalSamples = duration <= 8 ? 10 : duration <= 25 ? 16 : 20;
    const stepSec = Math.max(0.45, (duration - 0.3) / totalSamples);
    const linearTimes: number[] = [];
    for (let t = 0.25; t < duration - 0.05; t += stepSec) {
      linearTimes.push(Math.round(t * 100) / 100);
    }
    if (linearTimes.length === 0) linearTimes.push(0);

    // Order Pass 1 (every 3rd frame across full timeline) first, then Pass 2 (remaining frames)
    const sampleTimes: number[] = [];
    const seenIdx = new Set<number>();
    for (let i = 0; i < linearTimes.length; i += 3) {
      sampleTimes.push(linearTimes[i]);
      seenIdx.add(i);
    }
    for (let i = 0; i < linearTimes.length; i++) {
      if (!seenIdx.has(i)) sampleTimes.push(linearTimes[i]);
    }

    let vehiclesCount = 0;

    const countUniqueConsensusPlates = () => {
      const set = new Set<string>();
      for (const tr of tracks) {
        if (tr.consensusPlate) set.add(tr.consensusPlate);
      }
      return set.size;
    };

    for (let i = 0; i < sampleTimes.length; i++) {
      if (signal?.aborted) break;

      const t = sampleTimes[i];
      callbacks.onProgress({
        status: 'SCANNING',
        processedFrames: i,
        totalFrames: sampleTimes.length,
        platesFound: countUniqueConsensusPlates(),
        vehiclesFound: vehiclesCount,
        message: `Scanning frame ${i + 1}/${sampleTimes.length} (${formatTime(t)})...`,
      });

      hiddenVideo.currentTime = t;
      await waitForVideoEvent(hiddenVideo, 'seeked', 5000);
      if (signal?.aborted) break;

      const canvas = captureVideoFrameCanvas(hiddenVideo);
      if (!canvas) continue;

      const frameEvents = await analyzeFrameCanvas(canvas, t, cameraId, cameraName, tracks, 'VID');
      if (signal?.aborted) break;

      for (const evt of frameEvents) {
        if (evt.type === 'VEHICLE') vehiclesCount++;
        allEvents.push(evt);
      }

      if (frameEvents.length > 0) {
        callbacks.onBatchEvents(frameEvents);
      }
    }

    if (!signal?.aborted) {
      const platesCount = countUniqueConsensusPlates();
      callbacks.onProgress({
        status: 'COMPLETED',
        processedFrames: sampleTimes.length,
        totalFrames: sampleTimes.length,
        platesFound: platesCount,
        vehiclesFound: vehiclesCount,
        message:
          platesCount > 0
            ? `Scan complete: ${platesCount} plate(s) and ${vehiclesCount} vehicle sighting(s) detected.`
            : `Scan complete: ${vehiclesCount} vehicle sighting(s) detected. Pause on a clear plate and click "SCAN FRAME".`,
      });
    }
  } catch (err) {
    if (!signal?.aborted) {
      console.error('[RoadGuard ANPR] Video scan error:', err);
      callbacks.onProgress({
        status: 'ERROR',
        processedFrames: 0,
        totalFrames: 0,
        platesFound: 0,
        vehiclesFound: 0,
        message: err instanceof Error ? err.message : 'Unable to decode uploaded video frames.',
      });
    }
  } finally {
    hiddenVideo.src = '';
    hiddenVideo.load();
  }

  return allEvents;
}

export async function scanSingleVideoFrame(
  videoEl: HTMLVideoElement,
  cameraId: string,
  cameraName: string
): Promise<DetectionEvent[]> {
  await preloadAnprModels();
  const canvas = captureVideoFrameCanvas(videoEl);
  if (!canvas) return [];
  const t = videoEl.currentTime || 0;
  return analyzeFrameCanvas(canvas, t, cameraId, cameraName, [], 'LIVE');
}
