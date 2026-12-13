import React, { useState, useRef } from 'react';
import { Upload, X, Film } from 'lucide-react';
import { useApp } from '../../context/AppContext';

interface VideoUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const VideoUploadModal: React.FC<VideoUploadModalProps> = ({ isOpen, onClose }) => {
  const { setUploadedVideo, loadSamplePreset, cameras } = useApp();
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      setSelectedFile(file);
      setUploadedVideo(file);
      onClose();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSelectedFile(file);
      setUploadedVideo(file);
      onClose();
    }
  };

  const handleConfirmUpload = () => {
    if (selectedFile) {
      setUploadedVideo(selectedFile);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-lg w-full p-6 text-[#0F172A] shadow-2xl space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#0F172A] text-[#EA580C] flex items-center justify-center">
              <Film className="w-4 h-4" />
            </div>
            <h3 className="font-bold text-base text-[#0F172A]">Upload Video or Select Camera Feed</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-[#F8FAFC] hover:bg-[#E2E8F0] text-[#64748B] hover:text-[#0F172A] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dropzone */}
        <div
          onDragEnter={handleDrag}
          onDragLeave={handleDrag}
          onDragOver={handleDrag}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-7 text-center cursor-pointer transition-all ${
            dragActive
              ? 'border-[#EA580C] bg-[#FFF7ED]'
              : selectedFile
              ? 'border-[#0284C7] bg-[#F0F9FF]'
              : 'border-[#CBD5E1] hover:border-[#0F172A] bg-[#F8FAFC]'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="video/mp4,video/webm,video/ogg,video/quicktime"
            className="hidden"
            onChange={handleFileChange}
          />
          <div className="w-11 h-11 rounded-xl bg-white border border-[#E2E8F0] shadow-xs flex items-center justify-center mx-auto mb-3">
            <Upload className="w-5 h-5 text-[#EA580C]" />
          </div>
          {selectedFile ? (
            <div>
              <div className="text-sm font-bold text-[#0F172A]">{selectedFile.name}</div>
              <div className="text-xs text-[#64748B] mt-1 font-mono-tech">
                {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB — Ready for ANPR scan
              </div>
            </div>
          ) : (
            <div>
              <p className="text-sm font-semibold text-[#0F172A]">
                Drag and drop traffic video here, or{' '}
                <span className="text-[#EA580C] underline">browse</span>
              </p>
              <p className="text-xs text-[#64748B] mt-1">Supports MP4, WebM, MOV — starts plate scan automatically</p>
            </div>
          )}
        </div>

        {/* Sample Camera Streams */}
        <div>
          <div className="text-[11px] font-mono-tech font-bold text-[#64748B] uppercase tracking-wider mb-2.5">
            Or Switch to Simulated CCTV Feeds
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {cameras.map((cam) => (
              <button
                key={cam.id}
                onClick={() => {
                  loadSamplePreset(cam.id);
                  onClose();
                }}
                className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#0F172A] hover:bg-[#F1F5F9] text-left text-xs transition-all cursor-pointer group"
              >
                <div className="font-bold text-[#0F172A] group-hover:text-[#EA580C] flex items-center justify-between">
                  <span className="font-mono-tech">{cam.id}</span>
                  <span className="text-[10px] font-mono-tech text-[#10B981]">● LIVE</span>
                </div>
                <div className="text-[11px] text-[#64748B] truncate mt-0.5">{cam.location}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Modal Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E2E8F0]">
          <button
            onClick={onClose}
            className="btn-ghost px-4 py-2 text-xs"
          >
            Cancel
          </button>
          <button
            disabled={!selectedFile}
            onClick={handleConfirmUpload}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              selectedFile
                ? 'btn-primary cursor-pointer'
                : 'bg-[#F1F5F9] text-[#94A3B8] border border-[#E2E8F0] cursor-not-allowed'
            }`}
          >
            Load & Analyze Video
          </button>
        </div>
      </div>
    </div>
  );
};
