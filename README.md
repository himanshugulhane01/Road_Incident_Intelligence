# 🚦 RoadGuard AI
### AI-Powered Urban Traffic Intelligence & Automated Number Plate Recognition Platform

![Project](https://img.shields.io/badge/Project-RoadGuard%20AI-blue)
![AI](https://img.shields.io/badge/Artificial%20Intelligence-Enabled-purple)
![Computer Vision](https://img.shields.io/badge/Computer%20Vision-Enabled-green)
![React](https://img.shields.io/badge/React-19-blue)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue)
![License](https://img.shields.io/badge/License-MIT-yellow)

## 📌 Project Overview

**RoadGuard AI** is a full-stack AI-powered Urban Traffic Intelligence and Automated Number Plate Recognition (ANPR) platform designed to automate vehicle identification, license plate detection, traffic video analysis, and incident monitoring.

The platform combines Computer Vision, Optical Character Recognition (OCR), image processing, and modern web technologies to transform traffic footage into structured and actionable information.

Users can upload traffic videos, automatically detect vehicles and pedestrians, locate license plates, extract registration numbers, and inspect detected events through an interactive forensic dashboard.

The system also provides multi-camera monitoring simulation, incident management, real-time alerts, vehicle tracking, and analytical visualizations.

## 🎯 Problem Statement

Traditional traffic monitoring systems often depend on manual CCTV footage inspection, making vehicle identification and incident investigation time-consuming and inefficient.

RoadGuard AI addresses these challenges by introducing an automated intelligence pipeline that helps:

- Detect vehicles and pedestrians in traffic footage.
- Identify and extract vehicle registration numbers.
- Process tilted and multi-angle license plates.
- Track vehicles across multiple video frames.
- Maintain structured detection and incident records.
- Provide interactive traffic monitoring and forensic analysis.

## ✨ Key Features

### 1. AI-Powered Vehicle Detection
- Browser-based vehicle and pedestrian detection.
- TensorFlow.js with COCO-SSD.
- Supports cars, motorcycles, buses, trucks, bicycles, and pedestrians.
- Visual detection overlays and confidence information.

### 2. Automated Number Plate Recognition (ANPR)
- Automatic license plate localization.
- Detection of tilted and angled number plates.
- PCA-based orientation estimation.
- Automatic plate deskewing.
- Image enhancement and adaptive thresholding.
- OCR-based registration number extraction using Tesseract.js.
- Indian RTO and BH-series format validation.

### 3. Multi-Frame Vehicle Tracking
- Vehicle tracking across video frames.
- Unique tracking identifiers.
- Confidence-weighted character recognition.
- Temporal consensus voting to improve plate-reading consistency.

### 4. Advanced Video Forensic Analysis
- MP4, WebM, and MOV video support.
- Automatic frame-by-frame scanning.
- Manual frame scanning and re-scanning.
- Frame-by-frame navigation.
- Playback speed controls.
- Detection overlays synchronized with video.
- Keyframe forensic inspection.

### 5. Intelligent Monitoring Dashboard
- Live detection statistics.
- Vehicle and pedestrian monitoring.
- Detected number plate panel.
- Cropped license plate snapshots.
- Confidence scores and vehicle categories.
- Active incident monitoring.
- Camera network status.

### 6. Incident & Alert Management
- Traffic incident registry.
- Manual incident reporting.
- Incident severity and status filtering.
- Alert acknowledgement and dismissal.
- Chronological detection history.
- CSV and JSON forensic data exports.

### 7. Multi-Camera Monitoring Simulation
- Four simulated CCTV camera nodes.
- Camera status monitoring.
- Detection confidence threshold configuration.
- Perception settings and monitoring controls.

### 8. AI Vision Enhancement
- Optional Google Gemini 2.5 Flash Vision integration.
- Server-side frame analysis.
- Hybrid local computer vision and cloud AI processing.
- Local browser-based fallback when Gemini API is not configured.

### 9. Analytics & Visualization
- Interactive traffic analytics.
- Detection statistics.
- Pipeline visualizations.
- Apache ECharts and Recharts integration.

## ⚙️ Technology Stack

| Category | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite 6 |
| Styling | Tailwind CSS v4 |
| Backend | Node.js, Express.js |
| Computer Vision | TensorFlow.js, COCO-SSD |
| OCR | Tesseract.js v7 |
| AI Integration | Google Gemini 2.5 Flash |
| Data Visualization | Apache ECharts, Recharts |
| UI & Animation | Lucide React, Motion, OGL |
| Additional Tools | Firebase Analytics, REST APIs |

## 🔄 System Workflow

1. **Video Input:** Upload traffic footage through the web interface.
2. **Frame Processing:** Extract and analyze individual video frames.
3. **Object Detection:** Identify vehicles and pedestrians using COCO-SSD.
4. **License Plate Localization:** Locate number plates using custom image-processing techniques.
5. **Image Enhancement:** Apply rotation correction, thresholding, and image preprocessing.
6. **OCR Extraction:** Extract registration characters using Tesseract.js.
7. **Validation:** Validate extracted registration numbers against supported Indian registration formats.
8. **Vehicle Tracking:** Combine recognition results across frames using consensus voting.
9. **Incident Analysis:** Display detections, alerts, and incident information.
10. **Dashboard Visualization:** Present results through interactive monitoring and analytics interfaces.

## 🧠 Computer Vision Techniques

RoadGuard AI incorporates several image-processing and recognition techniques:

- Connected-component analysis.
- PCA-based orientation estimation.
- Automatic image deskewing.
- Integral-image edge detection.
- Adaptive thresholding.
- Contrast enhancement.
- Grayscale and inverted image processing.
- OCR preprocessing and character filtering.
- Multi-frame consensus recognition.

## 🖥️ Application Modules

| Module | Description |
|---|---|
| Landing Page | Project overview and user authentication interface |
| Dashboard | Traffic KPIs and monitoring overview |
| Live Monitoring | Vehicle detection and recognition feed |
| Video Analysis | Detailed video forensic inspection |
| Number Plates | Searchable ANPR records |
| Incidents & Reporting | Traffic incident management |
| Vehicles & Persons | Detected object information |
| Alerts & History | Alert management and detection logs |
| Cameras & Settings | Camera simulation and configuration |
| Analytics | Interactive charts and system visualizations |

### Prerequisites

- Node.js
- npm
- Git
- Modern web browser
- Google Gemini API key (optional)

## 📊 Project Highlights

- Full-stack AI and Computer Vision implementation.
- Automated vehicle detection and ANPR pipeline.
- Custom license plate localization and deskewing.
- OCR-based number plate recognition.
- Multi-frame recognition and vehicle tracking.
- Interactive traffic forensic dashboard.
- Optional cloud-based AI vision integration.
- Incident management and analytical visualization.

## 🔮 Future Scope

- Integration with real-world CCTV camera networks.
- Live traffic monitoring using deployed camera feeds.
- Improved recognition under low-light and adverse weather conditions.
- Advanced vehicle re-identification.
- Automated traffic violation classification.
- Cloud-based deployment and scalable processing.
- Integration with smart-city traffic management infrastructure.

## 👨‍💻 Project Information

**Project Name:** RoadGuard AI

**Project Category:** Artificial Intelligence & Computer Vision

**Domain:** Smart City & Urban Traffic Intelligence

**Project Type:** Full-Stack AI Web Application

**Developer Role:** Full-Stack & Computer Vision Development
   
## ⭐ Support

If you find this project interesting, consider giving the repository a star.

---

**RoadGuard AI — Making Urban Traffic Monitoring Smarter Through Artificial Intelligence.**
