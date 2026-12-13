import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import { CreditCard, Clock, Eye, Loader2, ScanSearch } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DEMO_SCENARIO_EVENTS } from '../../detection';

interface GroupedPlateItem {
  numberPlate: string;
  vehicleType: string;
  confidence: number;
  timestamp: number;
  timeFormatted: string;
  trackingId?: string;
  vehicleId?: string;
  plateCropDataUrl?: string;
  sightings: number;
  isSimulated: boolean;
}

interface DetectedPlatesPanelProps {
  maxHeightClass?: string;
}

export const DetectedPlatesPanel: React.FC<DetectedPlatesPanelProps> = ({
  maxHeightClass = 'max-h-[380px]',
}) => {
  const {
    uploadedDetections,
    activeDetections,
    videoSourceType,
    videoCurrentTime,
    scanProgress,
    seekVideo,
    vehicles,
    setSelectedVehicle,
    setCurrentRoute,
    setLatestOcrDetection,
  } = useApp();

  const groupedPlates = useMemo<GroupedPlateItem[]>(() => {
    const sourceEvents =
      videoSourceType === 'UPLOADED'
        ? uploadedDetections
        : DEMO_SCENARIO_EVENTS.filter((e) => e.type === 'NUMBER_PLATE' || Boolean(e.numberPlate));

    const map = new Map<string, GroupedPlateItem>();

    for (const evt of sourceEvents) {
      if (!evt.numberPlate) continue;
      // Only include NUMBER_PLATE events or events that carry a plate when no dedicated NUMBER_PLATE exists
      if (videoSourceType === 'UPLOADED' && evt.type !== 'NUMBER_PLATE') continue;

      const plate = evt.numberPlate;
      const conf = evt.ocrConfidence || evt.confidence;
      const existing = map.get(plate);

      if (!existing) {
        map.set(plate, {
          numberPlate: plate,
          vehicleType: evt.vehicleType || 'Vehicle',
          confidence: conf,
          timestamp: evt.timestamp,
          timeFormatted: evt.timeFormatted,
          trackingId: evt.trackingId,
          vehicleId: evt.vehicleId,
          plateCropDataUrl: evt.plateCropDataUrl,
          sightings: 1,
          isSimulated: Boolean(evt.isSimulated),
        });
      } else {
        existing.sightings += 1;
        if (conf > existing.confidence) {
          existing.confidence = conf;
          existing.timestamp = evt.timestamp;
          existing.timeFormatted = evt.timeFormatted;
          if (evt.plateCropDataUrl) {
            existing.plateCropDataUrl = evt.plateCropDataUrl;
          }
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp);
  }, [uploadedDetections, videoSourceType]);

  const activePlateSet = useMemo(() => {
    const set = new Set<string>();
    for (const det of activeDetections) {
      if (det.numberPlate) set.add(det.numberPlate);
    }
    return set;
  }, [activeDetections]);

  const isScanning =
    videoSourceType === 'UPLOADED' &&
    (scanProgress.status === 'LOADING_MODELS' || scanProgress.status === 'SCANNING');

  const handleSelectPlate = (item: GroupedPlateItem) => {
    seekVideo(item.timestamp);
    setLatestOcrDetection({
      id: `SEL-${item.numberPlate}`,
      timestamp: item.timestamp,
      timeFormatted: item.timeFormatted,
      type: 'NUMBER_PLATE',
      label: `NUMBER_PLATE: ${item.numberPlate}`,
      confidence: item.confidence,
      ocrConfidence: item.confidence,
      trackingId: item.trackingId,
      vehicleId: item.vehicleId,
      numberPlate: item.numberPlate,
      vehicleType: item.vehicleType,
      cameraId: 'CAM-01',
      severity: 'LOW',
      plateCropDataUrl: item.plateCropDataUrl,
      isSimulated: item.isSimulated,
    });
  };

  const handleOpenRecord = (e: React.MouseEvent, item: GroupedPlateItem) => {
    e.stopPropagation();
    const match = vehicles.find(
      (v) => v.numberPlate === item.numberPlate || v.vehicleId === item.vehicleId
    );
    if (match) {
      setSelectedVehicle(match);
    }
  };

  return (
    <div
      id="detected-number-plates-side-panel"
      className="light-card rounded-2xl overflow-hidden p-2.5 border border-[#CBD5E1] bg-white shadow-xs"
    >
      {/* Header matching Dashboard side panels */}
      <div className="px-4 py-3 flex items-center justify-between bg-[#0F172A] text-white rounded-xl mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CreditCard className="w-4.5 h-4.5 text-[#EA580C] shrink-0" />
          <h3 className="text-sm font-bold font-display tracking-wide text-white truncate">
            DETECTED NUMBER PLATES
          </h3>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono-tech font-extrabold bg-[#EA580C] text-white">
            {groupedPlates.length}
          </span>
        </div>
        <button
          onClick={() => setCurrentRoute('number-plates')}
          className="text-xs font-semibold text-[#EA580C] hover:underline cursor-pointer shrink-0"
        >
          ▸ VIEW ALL
        </button>
      </div>

      {/* Plates List */}
      <div className={`p-1 space-y-2.5 ${maxHeightClass} overflow-y-auto`}>
        {isScanning && groupedPlates.length === 0 && (
          <div className="py-8 text-center space-y-2">
            <Loader2 className="w-5 h-5 text-[#EA580C] animate-spin mx-auto" />
            <div className="text-xs font-semibold text-[#475569]">
              {scanProgress.message || 'Scanning video frames for number plates...'}
            </div>
          </div>
        )}

        {!isScanning && groupedPlates.length === 0 && (
          <div className="py-8 text-center space-y-1.5 px-3">
            <ScanSearch className="w-5 h-5 text-[#94A3B8] mx-auto" />
            <div className="text-xs font-semibold text-[#64748B]">
              NO NUMBER PLATES DETECTED YET.
            </div>
            <div className="text-[11px] text-[#94A3B8]">
              Upload a vehicle video or click SCAN FRAME on a clear plate.
            </div>
          </div>
        )}

        {groupedPlates.map((item, idx) => {
          const isCurrent =
            activePlateSet.has(item.numberPlate) ||
            Math.abs(videoCurrentTime - item.timestamp) <= 0.9;

          return (
            <motion.div
              key={item.numberPlate}
              initial={{ opacity: 0, rotateX: -20, y: 8 }}
              animate={{ opacity: 1, rotateX: 0, y: 0 }}
              transition={{ duration: 0.28, delay: Math.min(idx * 0.04, 0.25) }}
              onClick={() => handleSelectPlate(item)}
              className={`p-3 rounded-xl cursor-pointer transition-all border ${
                isCurrent
                  ? 'bg-[#FFF7ED] border-[#EA580C] shadow-xs'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#0F172A] hover:bg-[#F1F5F9]'
              }`}
              style={{ transformPerspective: 800 }}
            >
              <div className="flex items-center justify-between gap-2.5">
                {/* Yellow License Plate Badge */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="relative px-3 py-1 rounded-lg font-mono-tech font-extrabold text-sm tracking-wider text-[#0F172A] border-2 border-[#0F172A] shadow-xs shrink-0"
                    style={{ background: 'linear-gradient(135deg, #FEF08A, #FDE047)' }}
                  >
                    {item.numberPlate}
                  </div>
                  {item.plateCropDataUrl && (
                    <img
                      src={item.plateCropDataUrl}
                      alt={item.numberPlate}
                      className="h-8 max-w-[96px] object-contain rounded border border-[#CBD5E1] bg-slate-900 shrink-0"
                    />
                  )}
                </div>

                {/* Open Vehicle Record */}
                <button
                  onClick={(e) => handleOpenRecord(e, item)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-[#CBD5E1] hover:border-[#EA580C] hover:text-[#EA580C] text-[11px] font-bold text-[#0F172A] flex items-center gap-1 cursor-pointer shrink-0"
                  title="Inspect Vehicle Record"
                >
                  <Eye className="w-3 h-3" />
                  <span>Record</span>
                </button>
              </div>

              {/* Metadata Row */}
              <div className="mt-2 flex items-center justify-between text-[11px] font-mono-tech text-[#475569]">
                <span className="flex items-center gap-1.5 font-semibold">
                  <Clock className="w-3 h-3 text-[#EA580C]" />
                  <span>{item.timeFormatted}</span>
                  <span className="text-[#CBD5E1]">·</span>
                  <span className="text-[#0F172A]">{item.vehicleType}</span>
                  {item.sightings > 1 && (
                    <span className="px-1.5 py-0.2 rounded bg-[#E2E8F0] text-[#0F172A] text-[10px] font-bold">
                      {item.sightings}x
                    </span>
                  )}
                </span>
                <span className="font-bold text-[#0284C7]">
                  {item.confidence.toFixed(1)}%
                </span>
              </div>
            </motion.div>
          );
        })}

        {isScanning && groupedPlates.length > 0 && (
          <div className="flex items-center justify-center gap-2 py-2 text-[11px] font-mono-tech text-[#EA580C] font-semibold">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{scanProgress.message}</span>
          </div>
        )}
      </div>
    </div>
  );
};

