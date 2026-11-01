// VoxBabel — Caption Overlay Component
// Displays real-time translated subtitles with speaker tags and RTL language support.

import { useEffect, useRef } from 'react';
import './CaptionOverlay.css';

export default function CaptionOverlay({ captions }) {
  const containerRef = useRef(null);

  // Auto-scroll to the bottom when new captions arrive
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [captions]);

  if (!captions || captions.length === 0) {
    return null;
  }

  // Helper to check if language requires Right-to-Left formatting
  const isRtl = (langCode) => ['ur', 'ar'].includes(langCode?.toLowerCase());

  return (
    <div className="caption-overlay-container" ref={containerRef}>
      {captions.slice(-6).map((cap, idx) => {
        const rtl = isRtl(cap.target_lang);
        return (
          <div key={cap.id || idx} className="caption-item">
            <div className="caption-header">
              <span className="caption-speaker-badge">{cap.speaker_name || 'Speaker'}</span>
              <span className="caption-lang-tag">
                {cap.source_lang?.toUpperCase()} → {cap.target_lang?.toUpperCase()}
              </span>
            </div>

            <div className="caption-text" dir={rtl ? 'rtl' : 'ltr'}>
              {cap.translated_text || cap.original_text}
            </div>

            {cap.original_text && cap.translated_text !== cap.original_text && (
              <div className="caption-original-sub">
                Original: {cap.original_text}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
