export interface LanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
  dir?: "ltr" | "rtl";
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: "en", label: "English", nativeLabel: "English", dir: "ltr" },
  { code: "hi", label: "Hindi", nativeLabel: "हिन्दी", dir: "ltr" },
  { code: "es", label: "Spanish", nativeLabel: "Español", dir: "ltr" },
  { code: "fr", label: "French", nativeLabel: "Français", dir: "ltr" },
  { code: "de", label: "German", nativeLabel: "Deutsch", dir: "ltr" },
  { code: "zh-CN", label: "Chinese (Simplified)", nativeLabel: "简体中文", dir: "ltr" },
  { code: "zh-TW", label: "Chinese (Traditional)", nativeLabel: "繁體中文", dir: "ltr" },
  { code: "ja", label: "Japanese", nativeLabel: "日本語", dir: "ltr" },
  { code: "ko", label: "Korean", nativeLabel: "한국어", dir: "ltr" },
  { code: "pt", label: "Portuguese", nativeLabel: "Português", dir: "ltr" },
  { code: "ar", label: "Arabic", nativeLabel: "العربية", dir: "rtl" },
  { code: "ru", label: "Russian", nativeLabel: "Русский", dir: "ltr" },
  { code: "it", label: "Italian", nativeLabel: "Italiano", dir: "ltr" },
  { code: "nl", label: "Dutch", nativeLabel: "Nederlands", dir: "ltr" },
  { code: "tr", label: "Turkish", nativeLabel: "Türkçe", dir: "ltr" },
  { code: "pl", label: "Polish", nativeLabel: "Polski", dir: "ltr" },
  { code: "uk", label: "Ukrainian", nativeLabel: "Українська", dir: "ltr" },
  { code: "bn", label: "Bengali", nativeLabel: "বাংলা", dir: "ltr" },
  { code: "te", label: "Telugu", nativeLabel: "తెలుగు", dir: "ltr" },
  { code: "mr", label: "Marathi", nativeLabel: "मराठी", dir: "ltr" },
  { code: "ta", label: "Tamil", nativeLabel: "தமிழ்", dir: "ltr" },
  { code: "gu", label: "Gujarati", nativeLabel: "ગુજરાતી", dir: "ltr" },
  { code: "kn", label: "Kannada", nativeLabel: "ಕನ್ನಡ", dir: "ltr" },
  { code: "ml", label: "Malayalam", nativeLabel: "മലയാളം", dir: "ltr" },
  { code: "pa", label: "Punjabi", nativeLabel: "ਪੰਜਾਬੀ", dir: "ltr" },
  { code: "or", label: "Odia", nativeLabel: "ଓଡ଼ିଆ", dir: "ltr" },
  { code: "as", label: "Assamese", nativeLabel: "অসমীয়া", dir: "ltr" },
  { code: "ur", label: "Urdu", nativeLabel: "اردو", dir: "rtl" },
  { code: "ne", label: "Nepali", nativeLabel: "नेपाली", dir: "ltr" },
  { code: "si", label: "Sinhala", nativeLabel: "සිංහල", dir: "ltr" },
  { code: "vi", label: "Vietnamese", nativeLabel: "Tiếng Việt", dir: "ltr" },
  { code: "th", label: "Thai", nativeLabel: "ไทย", dir: "ltr" },
  { code: "id", label: "Indonesian", nativeLabel: "Bahasa Indonesia", dir: "ltr" },
  { code: "ms", label: "Malay", nativeLabel: "Bahasa Melayu", dir: "ltr" },
  { code: "tl", label: "Filipino (Tagalog)", nativeLabel: "Tagalog", dir: "ltr" },
  { code: "fa", label: "Persian", nativeLabel: "فارسی", dir: "rtl" },
  { code: "he", label: "Hebrew", nativeLabel: "עברית", dir: "rtl" },
  { code: "sv", label: "Swedish", nativeLabel: "Svenska", dir: "ltr" },
  { code: "no", label: "Norwegian", nativeLabel: "Norsk", dir: "ltr" },
  { code: "da", label: "Danish", nativeLabel: "Dansk", dir: "ltr" },
  { code: "fi", label: "Finnish", nativeLabel: "Suomi", dir: "ltr" },
  { code: "el", label: "Greek", nativeLabel: "Ελληνικά", dir: "ltr" },
  { code: "cs", label: "Czech", nativeLabel: "Čeština", dir: "ltr" },
  { code: "ro", label: "Romanian", nativeLabel: "Română", dir: "ltr" },
  { code: "hu", label: "Hungarian", nativeLabel: "Magyar", dir: "ltr" },
  { code: "sw", label: "Swahili", nativeLabel: "Kiswahili", dir: "ltr" },
  { code: "am", label: "Amharic", nativeLabel: "አማርኛ", dir: "ltr" },
  { code: "my", label: "Burmese", nativeLabel: "မြန်မာ", dir: "ltr" },
];

export const VALID_LANGUAGE_CODES = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

export function getLanguageOption(code?: string | null): LanguageOption {
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code === code) || SUPPORTED_LANGUAGES[0]
  );
}
