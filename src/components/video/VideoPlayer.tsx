import React, { useRef, useEffect, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Upload,
  Maximize2,
  Cpu,
  ScanSearch,
  RefreshCw,
  Loader2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DetectionOverlay } from './DetectionOverlay';
import { formatTime } from '../../utils/helpers';

interface VideoPlayerProps {
  onOpenUploadModal?: () => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({ onOpenUploadModal }) => {
  const {
    videoCurrentTime,
    setVideoCurrentTime,
    seekSignal,
    isVideoPlaying,
    setIsVideoPlaying,
    videoDuration,
    setVideoDuration,
    playbackSpeed,
    setPlaybackSpeed,
    videoSourceType,
    uploadedVideoUrl,
    activeVideoName,
    activeCameraId,
    isAnalysisActive,
    startAnalysis,
    stopAnalysis,
    restartAnalysis,
    cameras,
    loadSamplePreset,
    scanProgress,
    analyzeCurrentFrame,
    rescanUploadedVideo,
  } = useApp();

  const videoElementRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 16, h: 9 });
  const [isScanningSingleFrame, setIsScanningSingleFrame] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(true);

  // Sync video currentTime when camera preset changes (only in preset mode)
  useEffect(() => {
    const el = videoElementRef.current;
    if (!el || videoSourceType === 'UPLOADED') return;

    const offsets: Record<string, number> = {
      'CAM-01': 0,
      'CAM-02': 14,
      'CAM-03': 28,
      'CAM-04': 42,
    };
    const target = offsets[activeCameraId] !== undefined ? offsets[activeCameraId] : 0;
    el.currentTime = target;
  }, [activeCameraId, videoSourceType]);

  // Execute programmatic seeks triggered by timeline, alerts, or incident clicks
  useEffect(() => {
    const el = videoElementRef.current;
    if (!el || !seekSignal) return;
    if (Math.abs(el.currentTime - seekSignal.time) > 0.15) {
      el.currentTime = seekSignal.time;
    }
  }, [seekSignal]);

  // Sync HTML5 video playback state, rate & mute
  useEffect(() => {
    const el = videoElementRef.current;
    if (!el) return;

    if (isVideoPlaying && el.paused) {
      el.play().catch(() => {});
    } else if (!isVideoPlaying && !el.paused) {
      el.pause();
    }
    el.playbackRate = playbackSpeed;
    el.muted = isMuted;
  }, [isVideoPlaying, playbackSpeed, isMuted]);

  const handleSeek = (newTime: number) => {
    setVideoCurrentTime(newTime);
    if (videoElementRef.current) {
      videoElementRef.current.currentTime = newTime;
    }
  };

  const handleScanCurrentFrame = async () => {
    const el = videoElementRef.current;
    if (!el || isScanningSingleFrame) return;
    setIsScanningSingleFrame(true);
    try {
      if (!isAnalysisActive) {
        startAnalysis();
      }
      await analyzeCurrentFrame(el);
    } finally {
      setIsScanningSingleFrame(false);
    }
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const cameraFilterStyle: Record<string, string> = {
    'CAM-01': 'contrast(1.05) brightness(1.0)',
    'CAM-02': 'contrast(1.25) brightness(0.92) saturate(1.2)',
    'CAM-03': 'contrast(1.22) brightness(1.05) sepia(0.15) hue-rotate(-15deg)',
    'CAM-04': 'contrast(1.08) brightness(1.1) saturate(0.85)',
  };

  const currentVideoFilter =
    videoSourceType === 'UPLOADED' ? 'none' : cameraFilterStyle[activeCameraId] || 'none';
  const videoSourceUrl = uploadedVideoUrl || '/VP/Video Project rii.mp4';
  const isScanningVideo =
    scanProgress.status === 'LOADING_MODELS' || scanProgress.status === 'SCANNING';

  return (
    <div
      ref={containerRef}
      id="roadguard-video-player-container"
      className="glass-panel rounded-xl overflow-hidden flex flex-col relative group select-none"
      style={{ boxShadow: '0 8px 48px rgba(0,0,0,0.6), 0 0 0 1px rgba(68,138,255,0.10)' }}
    >
      {/* Video Stream Stage */}
      <div className="relative aspect-video w-full bg-slate-950 flex items-center justify-center overflow-hidden">
        {/* Aspect-matched wrapper so percentage bounding boxes align pixel-accurately for landscape & portrait videos */}
        <div
          className="relative flex items-center justify-center max-w-full max-h-full"
          style={{
            aspectRatio: `${videoDims.w} / ${videoDims.h}`,
            width: videoDims.w / videoDims.h >= 16 / 9 ? '100%' : 'auto',
            height: videoDims.w / videoDims.h >= 16 / 9 ? 'auto' : '100%',
          }}
        >
          <video
            ref={videoElementRef}
            src={videoSourceUrl}
            crossOrigin="anonymous"
            muted={isMuted}
            className="w-full h-full object-contain transition-all duration-300"
            style={{ filter: currentVideoFilter }}
            playsInline
            onTimeUpdate={(e) => {
              setVideoCurrentTime(e.currentTarget.currentTime);
              if (e.currentTarget.duration && !isNaN(e.currentTarget.duration)) {
                setVideoDuration(e.currentTarget.duration);
              }
            }}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              if (el.videoWidth && el.videoHeight) {
                setVideoDims({ w: el.videoWidth, h: el.videoHeight });
              }
              if (el.duration && !isNaN(el.duration)) {
                setVideoDuration(el.duration);
              }
            }}
            onEnded={() => {
              setIsVideoPlaying(false);
            }}
          />

          {/* AI Bounding Box Overlay */}
          <DetectionOverlay />
        </div>

        {/* Top Status Banner on Video */}
        <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-20 pointer-events-none">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md shadow-md truncate max-w-xs sm:max-w-md"
              style={{
                background: 'rgba(28, 25, 23, 0.78)',
                border: '1px solid rgba(255,255,255,0.2)',
                fontSize: 11,
                fontFamily: "'JetBrains Mono', monospace",
                color: '#FFFFFF',
                fontWeight: 700,
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: videoSourceType === 'UPLOADED' ? '#22C55E' : '#0284C7',
                  display: 'inline-block',
                  flexShrink: 0,
                }}
              />
              <span className="truncate">{activeVideoName}</span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAnalysisActive && (
              <span
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md shadow-md bg-[#0F172A]/85 border border-white/15 text-white text-[11px] font-bold"
                style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
              >
                <Cpu className="w-3.5 h-3.5 text-[#EA580C]" />
                {videoSourceType === 'UPLOADED' ? 'ANPR SCAN ACTIVE' : 'VISION FEED ACTIVE'}
              </span>
            )}
          </div>
        </div>

        {/* Bottom Scanning Progress Banner for Uploaded Video */}
        {videoSourceType === 'UPLOADED' && scanProgress.status !== 'IDLE' && (
          <div className="absolute bottom-3 left-3 right-3 z-20 flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-slate-950/85 backdrop-blur-md border border-slate-700/80 text-white text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {isScanningVideo && <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />}
              <span className="font-mono text-[11px] truncate">{scanProgress.message}</span>
            </div>
            <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px]">
              <span className="text-amber-300 font-bold">
                Plates: {scanProgress.platesFound}
              </span>
              {!isScanningVideo && (
                <button
                  onClick={rescanUploadedVideo}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-600 cursor-pointer"
                  title="Re-scan uploaded video"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Re-scan</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Scrub Bar */}
      <div className="px-5 pt-3 pb-2.5" style={{ background: '#FFFFFF', borderTop: '1px solid rgba(0,0,0,0.05)' }}>
        <div className="flex items-center gap-3">
          <span className="data-value" style={{ fontSize: 12, color: '#FF5722', minWidth: 45, fontWeight: 700 }}>
            {formatTime(videoCurrentTime)}
          </span>
          <input
            id="video-scrubber-slider"
            type="range"
            min={0}
            max={videoDuration || 1}
            step={0.1}
            value={Math.min(videoCurrentTime, videoDuration || 1)}
            onChange={(e) => handleSeek(parseFloat(e.target.value))}
            className="flex-1 h-2 rounded-lg appearance-none cursor-pointer"
            style={{ accentColor: '#FF5722', background: '#FFF0E6' }}
          />
          <span className="data-value" style={{ fontSize: 12, color: '#78716C', minWidth: 45, textAlign: 'right', fontWeight: 600 }}>
            {formatTime(videoDuration)}
          </span>
        </div>
      </div>

      {/* Control Bar */}
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs bg-white border-t border-[#E2E8F0]">
        {/* Left Playback & Scan Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            id="video-play-pause-btn"
            onClick={() => setIsVideoPlaying(!isVideoPlaying)}
            className="w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer shadow-xs bg-[#EA580C] hover:bg-[#C2410C] text-white shrink-0"
            title={isVideoPlaying ? 'Pause' : 'Play'}
          >
            {isVideoPlaying ? <Pause className="w-4 h-4 text-white" /> : <Play className="w-4 h-4 text-white" />}
          </button>

          <button
            id="video-restart-btn"
            onClick={restartAnalysis}
            className="w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:border-[#0F172A] shrink-0"
            title="Restart from 00:00"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          {/* Mute / Unmute Toggle */}
          <button
            id="video-mute-toggle-btn"
            onClick={() => setIsMuted((prev) => !prev)}
            className={`h-9 px-3 rounded-xl flex items-center gap-1.5 font-bold text-[11px] transition-all cursor-pointer border shrink-0 ${
              isMuted
                ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:border-[#0F172A]'
                : 'bg-[#FFF7ED] border-[#FED7AA] text-[#EA580C] hover:bg-[#FFEDD5]'
            }`}
            title={isMuted ? 'Unmute video audio' : 'Mute video audio'}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            <span>{isMuted ? 'Muted' : 'Sound On'}</span>
          </button>

          {/* Vision Analysis Master Start / Stop */}
          {isAnalysisActive ? (
            <button
              id="stop-ai-analysis-btn"
              onClick={stopAnalysis}
              className="h-9 flex items-center gap-1.5 px-3.5 rounded-xl font-bold transition-all cursor-pointer bg-[#FFF7ED] border border-[#FED7AA] text-[#C2410C] hover:bg-[#FFEDD5] text-[11px]"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>PAUSE SCAN</span>
            </button>
          ) : (
            <button
              id="start-ai-analysis-btn"
              onClick={startAnalysis}
              className="h-9 btn-primary flex items-center gap-1.5 px-3.5 py-0 text-[11px]"
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>START ANALYSIS</span>
            </button>
          )}

          {/* Immediate Single-Frame ANPR Scan */}
          <button
            id="scan-current-frame-btn"
            onClick={handleScanCurrentFrame}
            disabled={isScanningSingleFrame}
            className="h-9 flex items-center gap-1.5 px-3.5 rounded-xl font-bold transition-all cursor-pointer bg-[#0F172A] hover:bg-[#1E293B] text-white text-[11px] disabled:opacity-60"
            title="Detect vehicles & number plates on current video frame right now"
          >
            {isScanningSingleFrame ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
            ) : (
              <ScanSearch className="w-3.5 h-3.5 text-[#EA580C]" />
            )}
            <span>{isScanningSingleFrame ? 'SCANNING...' : 'SCAN FRAME'}</span>
          </button>

          {/* Speed Selector */}
          <div className="h-9 flex items-center gap-1 px-1 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
            {[0.5, 1, 1.5, 2].map((spd) => (
              <button
                key={spd}
                onClick={() => {
                  setPlaybackSpeed(spd);
                  if (videoElementRef.current) {
                    videoElementRef.current.playbackRate = spd;
                  }
                }}
                className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer font-bold font-mono-tech text-[11px] ${
                  playbackSpeed === spd
                    ? 'bg-[#0F172A] text-white shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        {/* Right Source Selectors & Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Camera Preset Switcher */}
          <select
            id="camera-preset-selector"
            value={activeCameraId}
            onChange={(e) => loadSamplePreset(e.target.value)}
            className="h-9 input-field cursor-pointer font-semibold text-xs py-0 px-3"
            style={{ width: 'auto' }}
          >
            {cameras.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id} — {c.name.slice(0, 24)}
              </option>
            ))}
          </select>

          {/* Upload Video Trigger */}
          <button
            id="upload-video-trigger-btn"
            onClick={onOpenUploadModal}
            className="h-9 btn-ghost flex items-center gap-1.5 px-3.5 py-0 text-xs"
          >
            <Upload className="w-3.5 h-3.5 text-[#EA580C]" />
            <span>Upload Video</span>
          </button>

          {/* Fullscreen */}
          <button
            onClick={toggleFullscreen}
            className="w-9 h-9 rounded-xl flex items-center justify-center transition-all bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:border-[#0F172A] cursor-pointer"
            title="Toggle Fullscreen"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
