import React from 'react';
import { CreditCard, CheckCircle2, ExternalLink, Loader2, ScanSearch } from 'lucide-react';
import { useApp } from '../../context/AppContext';

export const OCRInspectionPanel: React.FC = () => {
  const {
    latestOcrDetection,
    setSelectedVehicle,
    vehicles,
    videoSourceType,
    scanProgress,
  } = useApp();

  const handleOpenVehicle = () => {
    if (!latestOcrDetection) return;
    const match = vehicles.find(
      (v) =>
        v.numberPlate === latestOcrDetection.numberPlate ||
        v.vehicleId === latestOcrDetection.vehicleId
    );
    if (match) setSelectedVehicle(match);
  };

  const isUploaded = videoSourceType === 'UPLOADED';
  const isScanning =
    isUploaded &&
    (scanProgress.status === 'LOADING_MODELS' || scanProgress.status === 'SCANNING');

  const plateText = latestOcrDetection?.numberPlate
    ? latestOcrDetection.numberPlate
    : isUploaded
    ? isScanning
      ? 'SCANNING...'
      : 'NO PLATE YET'
    : 'MH27AB1234';

  const confidence = latestOcrDetection
    ? latestOcrDetection.ocrConfidence || latestOcrDetection.confidence
    : isUploaded
    ? 0
    : 97.4;

  const vehicleType = latestOcrDetection?.vehicleType || (isUploaded ? '—' : 'Motorcycle');
  const trackingId = latestOcrDetection?.trackingId || (isUploaded ? '—' : 'TRK-00821');
  const timeStr = latestOcrDetection?.timeFormatted || (isUploaded ? '—' : '00:04');
  const cropUrl = latestOcrDetection?.plateCropDataUrl;

  return (
    <div
      id="ocr-inspection-panel"
      className="light-card rounded-2xl p-4 flex flex-col justify-between select-none border border-[#CBD5E1] bg-white shadow-xs"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0] mb-3">
        <div className="flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-[#EA580C]" />
          <span className="text-xs font-bold font-mono-tech uppercase tracking-wide text-[#0F172A]">
            OCR License Plate Engine
          </span>
        </div>
        <span className="badge-warning font-bold text-[10px]">
          {isUploaded ? 'REAL ANPR' : 'OCR ENGINE'}
        </span>
      </div>

      {/* Plate Display */}
      <div className="my-2.5 text-center space-y-2">
        <div
          className="inline-block relative px-6 py-2.5 rounded-lg font-bold text-xl tracking-widest shadow-sm"
          style={{
            background: latestOcrDetection || !isUploaded
              ? 'linear-gradient(135deg, #FEF08A 0%, #FDE047 100%)'
              : '#F1F5F9',
            color: '#0F172A',
            border: '2px solid #0F172A',
            fontFamily: "'JetBrains Mono', monospace",
            letterSpacing: '0.12em',
          }}
        >
          {(!isUploaded || latestOcrDetection?.numberPlate) && (
            <div className="absolute top-1 left-2 text-[8px] font-black text-[#1E3A8A] tracking-wider">
              IND
            </div>
          )}
          <div className="text-[#0F172A] font-extrabold flex items-center justify-center gap-2">
            {isScanning && !latestOcrDetection && (
              <Loader2 className="w-4 h-4 animate-spin text-[#EA580C]" />
            )}
            <span>{plateText}</span>
          </div>
        </div>

        {/* Captured Plate Crop Snapshot from Real Video */}
        {cropUrl && (
          <div className="flex flex-col items-center gap-1 pt-1">
            <img
              src={cropUrl}
              alt={`Captured plate ${plateText}`}
              className="h-12 max-w-[200px] object-contain rounded-md border border-[#CBD5E1] bg-slate-900 shadow-xs"
            />
            <span className="text-[10px] font-mono-tech text-[#64748B] font-semibold">
              Extracted Plate Crop Region
            </span>
          </div>
        )}

        <div className="text-[11px] font-medium text-[#475569]">
          {isUploaded && !latestOcrDetection
            ? isScanning
              ? scanProgress.message
              : 'No plate locked yet — pause on a clear vehicle frame and click "SCAN FRAME".'
            : 'High-Security Registration Plate (ANPR OCR)'}
        </div>
      </div>

      {/* Telemetry Matrix */}
      <div className="grid grid-cols-2 gap-2.5">
        {[
          {
            label: 'OCR CONFIDENCE',
            value: confidence > 0 ? `${confidence.toFixed(1)}%` : '—',
            color: confidence > 0 ? '#15803D' : '#64748B',
          },
          { label: 'VEHICLE TYPE', value: vehicleType, color: '#0F172A' },
          { label: 'TRACKING ID', value: trackingId, color: '#0F172A' },
          { label: 'DETECTION TIME', value: timeStr, color: '#334155' },
        ].map((stat) => (
          <div
            key={stat.label}
            className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]"
          >
            <div className="data-label text-[10px] font-bold text-[#64748B]">{stat.label}</div>
            <div className="data-value font-bold text-xs mt-1" style={{ color: stat.color }}>
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Footer Actions */}
      <div className="pt-3 mt-3 border-t border-[#E2E8F0] flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
          {latestOcrDetection ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {latestOcrDetection.isSimulated === false
                  ? 'Extracted from Uploaded Video'
                  : 'Matched in Database'}
              </span>
            </>
          ) : (
            <span className="text-[#64748B] flex items-center gap-1.5">
              <ScanSearch className="w-3.5 h-3.5 text-[#EA580C]" />
              <span>Awaiting Plate Lock</span>
            </span>
          )}
        </div>
        <button
          id="ocr-view-vehicle-record-btn"
          onClick={handleOpenVehicle}
          disabled={!latestOcrDetection}
          className="flex items-center gap-1.5 btn-ghost disabled:opacity-50"
          style={{ padding: '5px 12px', fontSize: 11 }}
        >
          <span>View Record</span>
          <ExternalLink className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
