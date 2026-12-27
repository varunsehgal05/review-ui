"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { getLanguageOption, VALID_LANGUAGE_CODES } from "@/lib/i18n";
import { computeClientSystemFingerprint } from "@/lib/fingerprint-client";
import type { UserSettings } from "@/types/review";

const DEFAULT_SETTINGS: UserSettings = {
  language: "en",
  density: "cozy",
  defaultReviewLevel: "intermediate",
  defaultAuditDepth: "full",
  defaultDomain: "ui-ux",
  defaultTargetRole: "",
  defaultResumeUrl: "",
  defaultResumeText: "",
  emailOnAuditDone: true,
  emailOnComment: true,
  weeklyLeaderboardReminder: true,
};

interface PreferencesContextValue {
  language: string;
  translating: boolean;
  setLanguage: (code: string) => void;
  settings: UserSettings;
  updateLocalSettings: (patch: Partial<UserSettings>) => void;
}

const PreferencesContext = createContext<PreferencesContextValue>({
  language: "en",
  translating: false,
  setLanguage: () => {},
  settings: DEFAULT_SETTINGS,
  updateLocalSettings: () => {},
});

export function useSitePreferences() {
  return useContext(PreferencesContext);
}

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "CODE",
  "PRE",
  "NOSCRIPT",
  "SVG",
  "TEXTAREA",
  "SELECT",
  "OPTION",
]);

function shouldSkipText(raw: string): boolean {
  const t = raw.trim();
  if (t.length < 2 || t.length > 500) return true;
  if (/^[\d\s.,:%+\-–—/×·•✓✕↗→↓↑←⇄★🏆⚙🌐]+$/.test(t)) return true;
  if (/^https?:\/\//i.test(t) || /^@[a-z0-9_-]+$/i.test(t)) return true;
  if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(t)) return true;
  if (/^(?:[a-z0-9-]+\.)+(?:com|app|studio|io|dev|org|net|ai|fyi)(?:\/[^\s]*)?$/i.test(t)) return true;
  if (/^sitescope$/i.test(t)) return true;
  return false;
}

function isUnderSkippedElement(node: Node | null): boolean {
  let cur: Node | null = node;
  while (cur && cur !== document.body) {
    if (cur instanceof Element) {
      if (SKIP_TAGS.has(cur.tagName) || cur.hasAttribute("data-no-translate")) {
        return true;
      }
    }
    cur = cur.parentNode;
  }
  return false;
}

export function SitePreferencesProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [language, setLanguageState] = useState<string>("en");
  const [translating, setTranslating] = useState(false);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);

  const originalTextMap = useRef(new WeakMap<Text, string>());
  const translationCache = useRef(new Map<string, string>());
  const busyRunRef = useRef(0);

  // Restore saved local preferences cleanly after hydration
  useEffect(() => {
    try {
      const savedLang = window.localStorage.getItem("ss_pref_lang");
      const savedRaw = window.localStorage.getItem("ss_pref_settings");
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw) as Partial<UserSettings>;
        setSettings((prev) => ({ ...prev, ...parsed }));
      }
      if (savedLang && VALID_LANGUAGE_CODES.has(savedLang)) {
        setLanguageState(savedLang);
      }
    } catch {
      // ignore storage errors
    }

    // Compute stable hardware/system fingerprint and verify ban/telemetry state cleanly
    (async () => {
      try {
        const fp = await computeClientSystemFingerprint();
        try {
          window.localStorage.setItem("ss_fp_id", fp.fingerprint);
          document.cookie = `ss_fp=${encodeURIComponent(fp.fingerprint)}; Path=/; Max-Age=31536000; SameSite=Lax`;
        } catch {}
        const secRes = await fetch("/api/security/telemetry", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-sitescope-fp": fp.fingerprint,
          },
          body: JSON.stringify({
            systemFingerprint: fp.fingerprint,
            screen: fp.screenLabel,
            platform: fp.platform,
          }),
        });
        if (secRes.ok) {
          const secData = (await secRes.json()) as {
            banned?: boolean;
            ban?: { id?: string; reason?: string };
          };
          if (
            secData.banned &&
            typeof window !== "undefined" &&
            !window.location.pathname.startsWith("/banned")
          ) {
            const q = secData.ban?.id ? `?id=${encodeURIComponent(secData.ban.id)}` : "";
            window.location.replace(`/banned${q}`);
          }
        }
      } catch {
        // non-fatal telemetry ping failure
      }
    })();

    // Sync cloud preferences if signed in
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { signedIn?: boolean; settings?: UserSettings } | null) => {
        if (data?.signedIn && data.settings) {
          setSettings((prev) => ({ ...prev, ...data.settings }));
          if (
            data.settings.language &&
            VALID_LANGUAGE_CODES.has(data.settings.language) &&
            !window.localStorage.getItem("ss_pref_lang_manual")
          ) {
            setLanguageState(data.settings.language);
          }
        }
      })
      .catch(() => {});
  }, []);

  // Keep <html lang> and dir synced
  useEffect(() => {
    const opt = getLanguageOption(language);
    document.documentElement.lang = opt.code;
    document.documentElement.dir = opt.dir || "ltr";
    document.documentElement.dataset.density = settings.density || "cozy";
  }, [language, settings.density]);

  const runDomTranslation = useCallback(async (targetLang: string) => {
    const runId = ++busyRunRef.current;

    // Collect text nodes from body
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT
    );
    const nodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      if (
        current instanceof Text &&
        !isUnderSkippedElement(current.parentNode)
      ) {
        const orig = originalTextMap.current.get(current) ?? current.nodeValue ?? "";
        if (!originalTextMap.current.has(current)) {
          originalTextMap.current.set(current, orig);
        }
        if (!shouldSkipText(orig)) {
          nodes.push(current);
        }
      }
      current = walker.nextNode();
    }

    if (targetLang === "en") {
      for (const node of nodes) {
        const orig = originalTextMap.current.get(node);
        if (orig !== undefined && node.nodeValue !== orig) {
          node.nodeValue = orig;
        }
      }
      setTranslating(false);
      return;
    }

    // Apply cached translations first & collect missing unique strings
    const missingSet = new Set<string>();
    const applyCached = () => {
      for (const node of nodes) {
        const orig = originalTextMap.current.get(node);
        if (!orig) continue;
        const trimmed = orig.trim();
        const cacheKey = `${targetLang}::${trimmed}`;
        const cached = translationCache.current.get(cacheKey);
        if (cached) {
          const leadWs = orig.match(/^\s*/)?.[0] || "";
          const trailWs = orig.match(/\s*$/)?.[0] || "";
          node.nodeValue = `${leadWs}${cached}${trailWs}`;
        } else {
          missingSet.add(trimmed);
        }
      }
    };

    // Hydrate cache from sessionStorage
    try {
      const storedCache = window.sessionStorage.getItem(`ss_tr_${targetLang}`);
      if (storedCache) {
        const entries = JSON.parse(storedCache) as Record<string, string>;
        for (const [k, v] of Object.entries(entries)) {
          translationCache.current.set(`${targetLang}::${k}`, v);
        }
      }
    } catch {}

    applyCached();
    const missing = Array.from(missingSet);
    if (missing.length === 0) {
      setTranslating(false);
      return;
    }

    setTranslating(true);
    try {
      const CHUNK = 55;
      const chunks: string[][] = [];
      for (let i = 0; i < missing.length; i += CHUNK) {
        chunks.push(missing.slice(i, i + CHUNK));
      }

      const CONCURRENCY = 4;
      for (let g = 0; g < chunks.length; g += CONCURRENCY) {
        if (busyRunRef.current !== runId) return;
        const group = chunks.slice(g, g + CONCURRENCY);
        const persistObj: Record<string, string> = {};
        await Promise.all(
          group.map(async (batch) => {
            try {
              const res = await fetch("/api/translate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ targetLang, texts: batch }),
              });
              if (!res.ok) return;
              const data = (await res.json()) as { translations?: string[] };
              const trList = data.translations || [];
              batch.forEach((src, idx) => {
                const tr = trList[idx] || src;
                translationCache.current.set(`${targetLang}::${src}`, tr);
                persistObj[src] = tr;
              });
            } catch {
              // ignore transient batch error
            }
          })
        );
        if (Object.keys(persistObj).length > 0) {
          try {
            const prevRaw = window.sessionStorage.getItem(`ss_tr_${targetLang}`);
            const merged = { ...(prevRaw ? JSON.parse(prevRaw) : {}), ...persistObj };
            window.sessionStorage.setItem(`ss_tr_${targetLang}`, JSON.stringify(merged));
          } catch {}
          applyCached();
        }
      }
    } finally {
      if (busyRunRef.current === runId) {
        setTranslating(false);
      }
    }
  }, []);

  useEffect(() => {
    void runDomTranslation(language);
    if (language === "en") return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new MutationObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void runDomTranslation(language);
      }, 320);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [language, runDomTranslation]);

  const setLanguage = useCallback((code: string) => {
    const next = VALID_LANGUAGE_CODES.has(code) ? code : "en";
    setLanguageState(next);
    setSettings((prev) => ({ ...prev, language: next }));
    try {
      window.localStorage.setItem("ss_pref_lang", next);
      window.localStorage.setItem("ss_pref_lang_manual", "1");
    } catch {}
    // Best-effort save to user profile settings if signed in
    fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: next }),
    }).catch(() => {});
  }, []);

  const updateLocalSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem("ss_pref_settings", JSON.stringify(next));
      } catch {}
      if (patch.language && VALID_LANGUAGE_CODES.has(patch.language)) {
        setLanguageState(patch.language);
        try {
          window.localStorage.setItem("ss_pref_lang", patch.language);
        } catch {}
      }
      return next;
    });
  }, []);

  return (
    <PreferencesContext.Provider
      value={{
        language,
        translating,
        setLanguage,
        settings,
        updateLocalSettings,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}
