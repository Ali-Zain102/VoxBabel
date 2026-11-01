// VoxBabel — Language Picker Component
// Allows switching live translation language during an active call.

import './LanguagePicker.css';

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ur', label: 'Urdu (اردو)' },
  { code: 'zh', label: 'Chinese (中文)' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'es', label: 'Spanish (Español)' },
];

export default function LanguagePicker({ currentLanguage, onChange }) {
  return (
    <div className="lang-picker-wrapper">
      <span className="lang-picker-label">Translate to:</span>
      <select
        className="lang-picker-select"
        value={currentLanguage}
        onChange={(e) => onChange(e.target.value)}
      >
        {LANGUAGES.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {lang.label}
          </option>
        ))}
      </select>
    </div>
  );
}
