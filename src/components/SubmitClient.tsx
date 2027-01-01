"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn, signOut } from "next-auth/react";
import { Ban, FileText, Upload, X } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { useSitePreferences } from "@/components/SitePreferencesProvider";
import { ButtonSpinner } from "@/components/Spinner";
import { explainAuditFailure } from "@/lib/error-explainer";
import { MAX_SITE_REVIEWS_PER_USER } from "@/lib/quota-constants";
import { BUILTIN_AUDIT_RECIPES } from "@/lib/recipes";
import { SCENARIO_PRESETS } from "@/lib/scenarios";
import {
  signInWithFirebaseGoogle,
  signOutFirebaseClient,
} from "@/lib/firebase-client";
import type {
  ApiKeyRecord,
  AuditAuthConfig,
  AuditMode,
  AuditProjectRecord,
  AuditRecipeRecord,
  AuditSimulationOptions,
  BatchAuditRecord,
  CustomTestStepInput,
  IntegrationChannel,
  ReportData,
  ReviewLevel,
  ReviewRequestRecord,
  ScheduledMonitor,
  SiteCategory,
  UserWebhookRecord,
  VerifiedDomainRecord,
  WebhookEventType,
} from "@/types/review";

interface SubmitClientProps {
  userEmail: string | null;
  userName?: string | null;
  isAdmin?: boolean;
  hasGoogleAuth: boolean;
  hasFirebaseGoogleAuth?: boolean;
  allowDemoAuth?: boolean;
  magicTokenFromUrl?: string;
  callbackUrl?: string;
  initialRequests: ReviewRequestRecord[];
  initialReports: ReportData[];
  initialSharedReports: ReportData[];
  initialMonitors?: ScheduledMonitor[];
  initialApiKeys?: ApiKeyRecord[];
  initialWebhooks?: UserWebhookRecord[];
  initialProjects?: AuditProjectRecord[];
  initialBatches?: BatchAuditRecord[];
  initialProjectId?: string;
  initialSubmitMode?: "single" | "batch";
  initialRereviewUrl?: string;
  initialRereviewSlug?: string;
  initialAuditDepth?: "standard" | "full";
}

const CATEGORIES: Array<{ value: SiteCategory; label: string }> = [
  { value: "portfolio", label: "Portfolio" },
  { value: "saas", label: "SaaS" },
  { value: "landing", label: "Landing page" },
  { value: "webapp", label: "Web app" },
  { value: "other", label: "Any site" },
];

const REVIEW_LEVELS: Array<{
  value: ReviewLevel;
  label: string;
  hint: string;
}> = [
  {
    value: "beginner",
    label: "Beginner / Student",
    hint: "Constructive basics & forgiving grading for first portfolios or class builds.",
  },
  {
    value: "intermediate",
    label: "Mid-Level / Growing",
    hint: "Balanced portfolio & product review for hierarchy, proof, and mobile polish.",
  },
  {
    value: "senior",
    label: "Senior / Staff",
    hint: "Strict design systems, measurable case-study impact, and zero a11y friction.",
  },
  {
    value: "flagship",
    label: "Startup / Flagship",
    hint: "High conversion bar, fast LCP, complete OG tags, JSON-LD & /llms.txt readiness.",
  },
];

type AuthTab = "signin" | "register" | "magic";

export function SubmitClient({
  userEmail,
  userName,
  isAdmin = false,
  hasGoogleAuth,
  hasFirebaseGoogleAuth = false,
  allowDemoAuth = false,
  magicTokenFromUrl,
  callbackUrl,
  initialRequests,
  initialReports,
  initialSharedReports,
  initialMonitors = [],
  initialApiKeys = [],
  initialWebhooks = [],
  initialProjects = [],
  initialBatches = [],
  initialProjectId = "",
  initialSubmitMode = "single",
  initialRereviewUrl = "",
  initialRereviewSlug,
  initialAuditDepth = "full",
}: SubmitClientProps) {
  const router = useRouter();
  const safeCallback =
    callbackUrl && callbackUrl.startsWith("/") ? callbackUrl : null;

  // Auth state
  const [authTab, setAuthTab] = useState<AuthTab>("signin");
  const [nameInput, setNameInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [quickEmail, setQuickEmail] = useState("reviewer@sitescope.local");
  const [showQuickPicker, setShowQuickPicker] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [magicStatus, setMagicStatus] = useState<{
    message: string;
    devLink?: string;
  } | null>(null);

  const liveAuditCardRef = useRef<HTMLDivElement | null>(null);
  const reviewFormRef = useRef<HTMLFormElement | null>(null);
  const shouldScrollToLiveAuditRef = useRef(false);

  const [url, setUrl] = useState(initialRereviewUrl);
  const [siteCategory, setSiteCategory] = useState<SiteCategory>("portfolio");
  const [reviewLevel, setReviewLevel] = useState<ReviewLevel>("intermediate");
  const [auditDepth, setAuditDepth] = useState<"standard" | "full">(initialAuditDepth);
  const [targetRole, setTargetRole] = useState("");
  const [focusQuestion, setFocusQuestion] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [monitorNotice, setMonitorNotice] = useState<string | null>(null);
  const [monitorActionId, setMonitorActionId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingReviewId, setDeletingReviewId] = useState<string | null>(null);
  const [cancellingReviewId, setCancellingReviewId] = useState<string | null>(null);
  const [submitMode, setSubmitMode] = useState<"single" | "batch">(initialSubmitMode);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(initialProjectId || "");
  const [batchTitle, setBatchTitle] = useState("");
  const [batchUrlsText, setBatchUrlsText] = useState("");
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batches] = useState<BatchAuditRecord[]>(initialBatches);
  const [webhooks, setWebhooks] = useState<UserWebhookRecord[]>(initialWebhooks);
  const [showWebhookForm, setShowWebhookForm] = useState(false);
  const [whLabel, setWhLabel] = useState("");
  const [whChannel, setWhChannel] = useState<IntegrationChannel>("slack");
  const [whUrl, setWhUrl] = useState("");
  const [whEvents, setWhEvents] = useState<WebhookEventType[]>([
    "audit.completed",
    "audit.regression",
  ]);
  const [whBusy, setWhBusy] = useState(false);
  const [whNotice, setWhNotice] = useState<string | null>(null);
  const [newWebhookSecret, setNewWebhookSecret] = useState<string | null>(null);
  const [liveTransport, setLiveTransport] = useState<{
    mode: "websocket" | "sse";
    wsUrl?: string | null;
    streamUrl: string;
  } | null>(null);
  const [wsConnectionState, setWsConnectionState] = useState<
    "connecting" | "connected" | "reconnecting" | "sse" | "error"
  >("connecting");
  const [wsReconnectAttempt, setWsReconnectAttempt] = useState(0);
  const [historyFilter, setHistoryFilter] = useState<"all" | "completed" | "failed">("all");
  const [autoOpenWhenDone, setAutoOpenWhenDone] = useState(true);
  const autoOpenRef = useRef(true);
  useEffect(() => {
    autoOpenRef.current = autoOpenWhenDone;
  }, [autoOpenWhenDone]);

  // Ephemeral Post-Login Audit Session state (never stored in DB)
  const [useAuthAudit, setUseAuthAudit] = useState(false);
  const [authAuditMode, setAuthAuditMode] = useState<"form" | "cookie" | "bearer">("form");
  const [authLoginUrl, setAuthLoginUrl] = useState("");
  const [authLoginEmail, setAuthLoginEmail] = useState("");
  const [authLoginPassword, setAuthLoginPassword] = useState("");
  const [authCookieHeader, setAuthCookieHeader] = useState("");
  const [authBearerToken, setAuthBearerToken] = useState("");

  // Optional Résumé / CV override (auto-discovers site PDF/modal when left empty)
  const [useResumeBenchmark, setUseResumeBenchmark] = useState(false);
  const [resumeUrlInput, setResumeUrlInput] = useState("");
  const [resumeTextInput, setResumeTextInput] = useState("");
  const [jobDescriptionInput, setJobDescriptionInput] = useState("");
  const [resumeFileName, setResumeFileName] = useState<string | null>(null);
  const [resumeUploading, setResumeUploading] = useState(false);
  const [resumeUploadError, setResumeUploadError] = useState<string | null>(null);
  const [resumeDragOver, setResumeDragOver] = useState(false);

  // Optional Custom Test Scenarios (executed by Playwright inside the same browser session)
  const [useCustomScenarios, setUseCustomScenarios] = useState(false);
  const [scenarioName, setScenarioName] = useState("Primary Flow Check");
  const [scenarioSteps, setScenarioSteps] = useState<CustomTestStepInput[]>([
    { action: "click", target: "a, button" },
    { action: "verify_text", target: "" },
  ]);

  // Safe Audit Modes, Domain Ownership Verification & Environment Simulator
  const [auditMode, setAuditMode] = useState<AuditMode>("interactive");
  const [verifiedDomains, setVerifiedDomains] = useState<VerifiedDomainRecord[]>([]);
  const [verifyMethod, setVerifyMethod] = useState<"dns_txt" | "well_known">("dns_txt");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyStatus, setVerifyStatus] = useState<{
    token?: string;
    host?: string;
    detail?: string;
    verified?: boolean;
  } | null>(null);
  const [useEnvSimulator, setUseEnvSimulator] = useState(false);
  const [simOptions, setSimOptions] = useState<AuditSimulationOptions>({});
  const [showRumEmbed, setShowRumEmbed] = useState(false);
  const [activeRecipeId, setActiveRecipeId] = useState<string | null>(null);
  const [recipesCatalog, setRecipesCatalog] = useState<AuditRecipeRecord[]>(BUILTIN_AUDIT_RECIPES);

  function applyAuditRecipeConfig(rec: AuditRecipeRecord) {
    setActiveRecipeId(rec.id);
    setSiteCategory(rec.siteCategory);
    setReviewLevel(rec.reviewLevel);
    setAuditDepth(rec.auditDepth);
    setAuditMode(rec.auditMode);
    if (rec.targetRole) setTargetRole(rec.targetRole);
    if (rec.focusQuestion) setFocusQuestion(rec.focusQuestion);
    if (rec.simulationOptions) {
      setUseEnvSimulator(true);
      setSimOptions(rec.simulationOptions);
    }
    if (rec.customScenarios && rec.customScenarios.length > 0) {
      setUseCustomScenarios(true);
      setScenarioName(rec.customScenarios[0].name);
      setScenarioSteps(rec.customScenarios[0].steps);
    }
  }

  useEffect(() => {
    fetch("/api/recipes")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { recipes?: AuditRecipeRecord[] } | null) => {
        if (!d?.recipes) return;
        setRecipesCatalog(d.recipes);
        try {
          const rid = new URLSearchParams(window.location.search).get("recipe");
          if (rid) {
            const match = d.recipes.find((x) => x.id === rid);
            if (match) applyAuditRecipeConfig(match);
          }
        } catch {}
      })
      .catch(() => {});
  }, []);
  const [rumSnippetCopied, setRumSnippetCopied] = useState(false);

  useEffect(() => {
    if (!userEmail) return;
    fetch("/api/ownership/verify")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { domains?: VerifiedDomainRecord[] } | null) => {
        if (d?.domains) setVerifiedDomains(d.domains);
      })
      .catch(() => {});
  }, [userEmail]);

  async function handleVerifyDomainOwnership() {
    if (!url.trim()) {
      setVerifyStatus({ detail: "Enter a Website URL above first before verifying ownership." });
      return;
    }
    setVerifyBusy(true);
    try {
      const res = await fetch("/api/ownership/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host: url.trim(), method: verifyMethod }),
      });
      const data = (await res.json()) as {
        verified?: boolean;
        host?: string;
        token?: string;
        detail?: string;
        domain?: VerifiedDomainRecord;
        error?: string;
      };
      if (data.verified && data.domain) {
        setVerifiedDomains((prev) => [
          data.domain!,
          ...prev.filter((x) => x.host !== data.domain!.host),
        ]);
      }
      setVerifyStatus({
        verified: Boolean(data.verified),
        host: data.host,
        token: data.token,
        detail: data.detail || data.error,
      });
    } catch {
      setVerifyStatus({ detail: "Network error checking ownership verification." });
    } finally {
      setVerifyBusy(false);
    }
  }

  const { settings: savedSettings } = useSitePreferences();
  const [appliedSavedDefaults, setAppliedSavedDefaults] = useState(false);
  useEffect(() => {
    if (appliedSavedDefaults) return;
    if (savedSettings.defaultTargetRole && !targetRole) {
      setTargetRole(savedSettings.defaultTargetRole);
    }
    if (savedSettings.defaultReviewLevel) {
      setReviewLevel(savedSettings.defaultReviewLevel);
    }
    if (!initialRereviewUrl && savedSettings.defaultAuditDepth) {
      setAuditDepth(savedSettings.defaultAuditDepth);
    }
    if (savedSettings.defaultResumeUrl && !resumeUrlInput) {
      setResumeUrlInput(savedSettings.defaultResumeUrl);
    }
    if (savedSettings.defaultResumeText && !resumeTextInput) {
      setResumeTextInput(savedSettings.defaultResumeText);
    }
    setAppliedSavedDefaults(true);
  }, [
    appliedSavedDefaults,
    initialRereviewUrl,
    resumeTextInput,
    resumeUrlInput,
    savedSettings,
    targetRole,
  ]);

  const [linkCheck, setLinkCheck] = useState<{
    status: "idle" | "checking" | "valid" | "invalid";
    message?: string;
    httpStatus?: number;
    checkedUrl?: string;
  }>({ status: "idle" });

  async function verifyInputLink(rawUrl: string) {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      setLinkCheck({ status: "idle" });
      return;
    }
    setLinkCheck({ status: "checking" });
    try {
      const res = await fetch(
        `/api/link-check?url=${encodeURIComponent(trimmed)}`
      );
      const data = (await res.json()) as {
        valid?: boolean;
        status?: number;
        finalUrl?: string;
        error?: string;
      };
      if (res.ok && data.valid) {
        setLinkCheck({
          status: "valid",
          httpStatus: data.status ?? 200,
          checkedUrl: data.finalUrl || trimmed,
          message: `Live link reachable ✓ (HTTP ${data.status ?? 200})`,
        });
      } else {
        setLinkCheck({
          status: "invalid",
          httpStatus: data.status,
          message: data.error || "Link appears unreachable or invalid.",
        });
      }
    } catch {
      setLinkCheck({ status: "idle" });
    }
  }

  // Lists & polling
  const [requests, setRequests] = useState<ReviewRequestRecord[]>(initialRequests);
  const [reports, setReports] = useState<ReportData[]>(initialReports);
  const [sharedReports, setSharedReports] =
    useState<ReportData[]>(initialSharedReports);
  const [monitors, setMonitors] =
    useState<ScheduledMonitor[]>(initialMonitors);
  const [monitorFreq, setMonitorFreq] = useState<"daily" | "weekly">("weekly");
  const [monitorBusy, setMonitorBusy] = useState(false);

  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>(initialApiKeys);
  const [newRawKey, setNewRawKey] = useState<string | null>(null);
  const [keyBusy, setKeyBusy] = useState(false);
  const [showGithubWizard, setShowGithubWizard] = useState(false);
  const [ciBranch, setCiBranch] = useState("main");
  const [ciMinDesktop, setCiMinDesktop] = useState(7);
  const [ciCopied, setCiCopied] = useState(false);

  useEffect(() => {
    setRequests(initialRequests);
    setReports(initialReports);
    setSharedReports(initialSharedReports);
    setMonitors(initialMonitors);
    setApiKeys(initialApiKeys);
  }, [
    initialRequests,
    initialReports,
    initialSharedReports,
    initialMonitors,
    initialApiKeys,
  ]);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(() => {
    const running = initialRequests.find(
      (r) => r.status === "New" || r.status === "Reviewing"
    );
    return running?.id ?? null;
  });
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const hasRunningReview = requests.some(
    (r) => r.status === "New" || r.status === "Reviewing"
  );

  useEffect(() => {
    if (!hasRunningReview) return;
    setNowMs(Date.now());
    const secTimer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(secTimer);
  }, [hasRunningReview]);

  useEffect(() => {
    if (userEmail && initialRereviewUrl?.trim()) {
      void verifyInputLink(initialRereviewUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRereviewUrl, userEmail]);

  // Magic token auto-complete
  useEffect(() => {
    if (!magicTokenFromUrl || userEmail) return;
    let cancelled = false;
    (async () => {
      setAuthBusy(true);
      const res = await signIn("email-link", {
        token: magicTokenFromUrl,
        redirect: false,
      });
      if (!cancelled) {
        if (res?.error) {
          setAuthError("That sign-in link has expired or was already used.");
          setAuthBusy(false);
        } else if (safeCallback) {
          router.replace(safeCallback);
          router.refresh();
        } else {
          router.replace("/submit");
          router.refresh();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [magicTokenFromUrl, userEmail, safeCallback, router]);

  // Live push via WebSocket (Render worker) with automatic SSE fallback — zero 1.2s DB polling
  useEffect(() => {
    if (!activeRequestId || !userEmail) return;
    let cancelled = false;
    let ws: WebSocket | null = null;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const refreshAllLists = async () => {
      try {
        const listRes = await fetch("/api/reviews");
        if (!listRes.ok || cancelled) return;
        const listData = (await listRes.json()) as {
          requests: ReviewRequestRecord[];
          reports: ReportData[];
          sharedReports?: ReportData[];
        };
        if (cancelled) return;
        setRequests(listData.requests);
        setReports(listData.reports);
        if (listData.sharedReports) setSharedReports(listData.sharedReports);
      } catch {
        // ignore transient refresh error
      }
    };

    const applyUpdate = async (patch: Partial<ReviewRequestRecord> & { status?: ReviewRequestRecord["status"]; reportSlug?: string }) => {
      if (cancelled) return;
      setRequests((prev) =>
        prev.map((r) =>
          r.id === activeRequestId
            ? {
                ...r,
                ...patch,
                updatedAt: patch.updatedAt || new Date().toISOString(),
              }
            : r
        )
      );

      if (patch.status === "Completed" && patch.reportSlug) {
        settled = true;
        const wantsAutoOpen = autoOpenRef.current;
        const destination = `/r/${patch.reportSlug}`;
        await refreshAllLists();
        setActiveRequestId(null);
        if (wantsAutoOpen) {
          router.push(destination);
        }
      } else if (patch.status === "Failed") {
        settled = true;
        setActiveRequestId(null);
      }
    };

    const openSseFallback = (streamUrl: string) => {
      if (cancelled || settled || es) return;
      setWsConnectionState("sse");
      const source = new EventSource(streamUrl);
      es = source;
      source.addEventListener("state", (evt) => {
        try {
          const updated = JSON.parse((evt as MessageEvent).data) as ReviewRequestRecord;
          void applyUpdate(updated);
        } catch {}
      });
      source.addEventListener("done", () => {
        source.close();
        if (!settled && !cancelled) void refreshAllLists();
      });
      source.onerror = () => {
        source.close();
        es = null;
        if (!settled && !cancelled) {
          setWsConnectionState("error");
          retryTimer = setTimeout(() => {
            if (!cancelled && !settled) openSseFallback(streamUrl);
          }, 3000);
        }
      };
    };

    const connectWebSocketWithRetry = (wsUrl: string, streamUrl: string, attempt = 0) => {
      if (cancelled || settled) return;
      setWsConnectionState(attempt > 0 ? "reconnecting" : "connecting");
      setWsReconnectAttempt(attempt);
      try {
        const socket = new WebSocket(wsUrl);
        ws = socket;
        let openedThisTry = false;
        socket.onopen = () => {
          openedThisTry = true;
          setWsConnectionState("connected");
          setWsReconnectAttempt(0);
        };
        socket.onmessage = (evt) => {
          try {
            const payload = JSON.parse(String(evt.data || "{}")) as {
              status?: ReviewRequestRecord["status"];
              progressStage?: string;
              completedStages?: string[];
              queuePosition?: number;
              queueLane?: "quick" | "full";
              previewImageUrl?: string;
              reportSlug?: string;
              errorMessage?: string;
              errorEasySummary?: string;
              updatedAt?: string;
            };
            void applyUpdate(payload);
          } catch {}
        };
        socket.onerror = () => {
          try {
            socket.close();
          } catch {}
        };
        socket.onclose = () => {
          if (cancelled || settled) return;
          if (attempt < 2) {
            const backoffMs = (attempt + 1) * 1200;
            setWsConnectionState("reconnecting");
            setWsReconnectAttempt(attempt + 1);
            retryTimer = setTimeout(() => {
              if (!cancelled && !settled) {
                connectWebSocketWithRetry(wsUrl, streamUrl, attempt + 1);
              }
            }, backoffMs);
            return;
          }
          if (!openedThisTry) {
            openSseFallback(streamUrl);
          } else {
            setWsConnectionState("reconnecting");
            openSseFallback(streamUrl);
          }
        };
      } catch {
        openSseFallback(streamUrl);
      }
    };

    const startSubscription = async () => {
      let transport = liveTransport;
      if (!transport || !transport.streamUrl.includes(activeRequestId)) {
        try {
          const res = await fetch(`/api/reviews/${encodeURIComponent(activeRequestId)}`);
          if (!res.ok || cancelled) return;
          const data = (await res.json()) as {
            request: ReviewRequestRecord;
            liveTransport?: {
              mode: "websocket" | "sse";
              wsUrl?: string | null;
              streamUrl: string;
            };
          };
          if (cancelled) return;
          await applyUpdate(data.request);
          if (data.request.status === "Completed" || data.request.status === "Failed") {
            return;
          }
          transport = data.liveTransport || {
            mode: "sse",
            streamUrl: `/api/reviews/${encodeURIComponent(activeRequestId)}/stream`,
          };
        } catch {
          transport = {
            mode: "sse",
            streamUrl: `/api/reviews/${encodeURIComponent(activeRequestId)}/stream`,
          };
        }
      }

      if (cancelled || settled) return;

      if (transport.wsUrl) {
        connectWebSocketWithRetry(transport.wsUrl, transport.streamUrl, 0);
        return;
      }

      openSseFallback(transport.streamUrl);
    };

    void startSubscription();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      try {
        ws?.close();
      } catch {}
      try {
        es?.close();
      } catch {}
    };
  }, [activeRequestId, userEmail, router, liveTransport]);

  function finishSignInRedirect() {
    if (safeCallback) {
      router.push(safeCallback);
    }
    router.refresh();
  }

  async function handleGoogleSignIn(customEmail?: string) {
    setAuthError(null);
    setAuthBusy(true);
    try {
      if (hasGoogleAuth && !customEmail) {
        await signIn("google", { callbackUrl: safeCallback || "/submit" });
        return;
      }
      if (hasFirebaseGoogleAuth && !customEmail) {
        const fb = await signInWithFirebaseGoogle();
        const res = await signIn("firebase", {
          idToken: fb.idToken,
          redirect: false,
        });
        if (res?.error) {
          setAuthError("Could not complete Google sign-in session.");
          setAuthBusy(false);
          return;
        }
        finishSignInRedirect();
        return;
      }
      if (allowDemoAuth) {
        const targetEmail =
          (customEmail || quickEmail).trim() || "reviewer@sitescope.local";
        const res = await signIn("email-link", {
          mode: "demo-google",
          demoEmail: targetEmail,
          redirect: false,
        });
        if (res?.error) {
          setAuthError("Could not sign in with quick account.");
          setAuthBusy(false);
        } else {
          finishSignInRedirect();
        }
        return;
      }
      setAuthError("Google sign-in is not enabled in this environment.");
      setAuthBusy(false);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Google sign-in was cancelled.";
      setAuthError(
        msg.includes("popup-closed")
          ? "Google sign-in popup was closed before completing."
          : msg
      );
      setAuthBusy(false);
    }
  }

  async function handlePasswordAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      if (authTab === "register") {
        const regRes = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: nameInput,
            email: emailInput,
            password: passwordInput,
          }),
        });
        const regData = (await regRes.json()) as { error?: string };
        if (!regRes.ok) {
          setAuthError(regData.error || "Could not create account.");
          setAuthBusy(false);
          return;
        }
      }

      const res = await signIn("password", {
        email: emailInput,
        password: passwordInput,
        redirect: false,
      });
      if (res?.error) {
        setAuthError(
          authTab === "register"
            ? "Account created, but automatic sign-in failed. Try signing in."
            : "Invalid email or password."
        );
        setAuthBusy(false);
      } else {
        finishSignInRedirect();
      }
    } catch {
      setAuthError("Authentication error. Please try again.");
      setAuthBusy(false);
    }
  }

  async function handleMagicLinkSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setMagicStatus(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailInput,
          callbackUrl: safeCallback || undefined,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        message?: string;
        devLink?: string;
      };
      if (!res.ok) {
        setAuthError(data.error || "Could not send sign-in link.");
      } else {
        setMagicStatus({
          message: data.message || "Sign-in link created.",
          devLink: data.devLink,
        });
      }
    } catch {
      setAuthError("Network error while creating sign-in link.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleResumeFileSelect(file: File | null | undefined) {
    if (!file) return;
    setResumeUploadError(null);
    if (file.size > 4.5 * 1024 * 1024) {
      setResumeUploadError(
        "File is larger than 4.5 MB. Compress your PDF under 4.5 MB or paste your résumé text directly below."
      );
      return;
    }
    setResumeUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/resume/parse", {
        method: "POST",
        body: fd,
      });
      const rawBody = await res.text();
      let data: {
        fileName?: string;
        charCount?: number;
        text?: string;
        error?: string;
      } = {};
      try {
        data = JSON.parse(rawBody) as typeof data;
      } catch {
        data = {
          error:
            res.status === 413
              ? "Uploaded file was too large for the server (keep PDFs under 4.5 MB)."
              : `Server returned an unexpected response (HTTP ${res.status}). Try exporting as TXT/DOCX or paste your résumé text below.`,
        };
      }
      if (!res.ok || !data.text) {
        setResumeUploadError(
          data.error ||
            "Could not extract text from uploaded file. Try a text PDF, DOCX, TXT, or paste your résumé below."
        );
        return;
      }
      setUseResumeBenchmark(true);
      setResumeTextInput(data.text);
      setResumeFileName(
        `${data.fileName || file.name} (${data.charCount || data.text.length} chars)`
      );
    } catch {
      setResumeUploadError(
        "Network error while uploading résumé file. Check your connection and try again."
      );
    } finally {
      setResumeUploading(false);
    }
  }

  async function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setMonitorNotice(null);
    setSubmitting(true);
    try {
      let authConfig: AuditAuthConfig | undefined;
      if (useAuthAudit) {
        if (authAuditMode === "form") {
          if (!authLoginEmail.trim() || !authLoginPassword) {
            setFormError(
              "Enter both test email/username and password for a Post-login Test Account audit, or turn off Post-login."
            );
            setSubmitting(false);
            return;
          }
          if (authLoginUrl.trim()) {
            const candidate = /^https?:\/\//i.test(authLoginUrl.trim())
              ? authLoginUrl.trim()
              : `https://${authLoginUrl.trim()}`;
            try {
              const parsedLogin = new URL(candidate);
              if (parsedLogin.protocol !== "http:" && parsedLogin.protocol !== "https:") {
                throw new Error("Invalid protocol");
              }
            } catch {
              setFormError("Login page URL must be a valid http:// or https:// address.");
              setSubmitting(false);
              return;
            }
          }
          authConfig = {
            mode: "form",
            loginUrl: authLoginUrl.trim() || undefined,
            loginEmail: authLoginEmail.trim(),
            loginPassword: authLoginPassword,
          };
        } else if (authAuditMode === "cookie") {
          if (!authCookieHeader.trim() || !authCookieHeader.includes("=")) {
            setFormError(
              "Paste a valid Cookie header (name=value) for Session Cookie mode, or turn off Post-login."
            );
            setSubmitting(false);
            return;
          }
          authConfig = {
            mode: "cookie",
            cookieHeader: authCookieHeader.trim(),
          };
        } else if (authAuditMode === "bearer") {
          if (!authBearerToken.trim()) {
            setFormError(
              "Paste a Bearer JWT token for Bearer Token mode, or turn off Post-login."
            );
            setSubmitting(false);
            return;
          }
          authConfig = {
            mode: "bearer",
            bearerToken: authBearerToken.trim(),
          };
        }
      }

      if (useResumeBenchmark && resumeUrlInput.trim()) {
        const cand = /^https?:\/\//i.test(resumeUrlInput.trim())
          ? resumeUrlInput.trim()
          : `https://${resumeUrlInput.trim()}`;
        try {
          const pr = new URL(cand);
          if (pr.protocol !== "http:" && pr.protocol !== "https:") throw new Error("Invalid protocol");
        } catch {
          setFormError("Résumé URL must be a valid http:// or https:// link.");
          setSubmitting(false);
          return;
        }
      }

      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          siteCategory,
          reviewLevel,
          auditDepth,
          targetRole,
          focusQuestion,
          previousReportSlug: initialRereviewSlug,
          ...(selectedProjectId ? { projectId: selectedProjectId } : {}),
          ...(useResumeBenchmark && resumeUrlInput.trim() ? { resumeUrl: resumeUrlInput.trim() } : {}),
          ...(useResumeBenchmark && resumeTextInput.trim() ? { resumeText: resumeTextInput.trim() } : {}),
          ...(jobDescriptionInput.trim() ? { jobDescription: jobDescriptionInput.trim() } : {}),
          ...(authConfig ? { authConfig } : {}),
          auditMode,
          ...(useEnvSimulator ? { simulationOptions: simOptions } : {}),
          ...(useCustomScenarios
            ? {
                customScenarios: [
                  {
                    name: scenarioName.trim() || "Custom Scenario",
                    steps: scenarioSteps.filter((st) => st.target.trim().length > 0),
                  },
                ].filter((sc) => sc.steps.length > 0),
              }
            : {}),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        request?: ReviewRequestRecord;
        deduplicated?: boolean;
        liveTransport?: {
          mode: "websocket" | "sse";
          wsUrl?: string | null;
          streamUrl: string;
        };
      };
      if (!res.ok || !data.request) {
        setFormError(data.error || "Could not start review.");
        return;
      }
      setRequests((prev) =>
        prev.some((r) => r.id === data.request!.id)
          ? prev.map((r) => (r.id === data.request!.id ? data.request! : r))
          : [data.request!, ...prev]
      );
      if (data.request.status === "Completed" && data.request.reportSlug) {
        router.push(`/r/${data.request.reportSlug}`);
        return;
      }
      if (data.liveTransport) {
        setLiveTransport(data.liveTransport);
      }
      shouldScrollToLiveAuditRef.current = true;
      setActiveRequestId(data.request.id);
      setFocusQuestion("");
    } catch {
      setFormError("Could not submit review request.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateWebhook(e: React.FormEvent) {
    e.preventDefault();
    setWhNotice(null);
    setNewWebhookSecret(null);
    setWhBusy(true);
    try {
      const res = await fetch("/api/user-webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: whLabel || `${whChannel.toUpperCase()} Alert Integration`,
          channel: whChannel,
          targetUrl: whUrl,
          events: whEvents,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        webhook?: UserWebhookRecord;
        rawSecret?: string;
      };
      if (!res.ok || !data.webhook) {
        setWhNotice(data.error || "Could not create webhook.");
        return;
      }
      setWebhooks((prev) => [data.webhook!, ...prev]);
      if (data.rawSecret) setNewWebhookSecret(data.rawSecret);
      setWhLabel("");
      setWhUrl("");
      setShowWebhookForm(false);
    } finally {
      setWhBusy(false);
    }
  }

  async function handleWebhookAction(id: string, action: "toggle" | "test" | "delete") {
    setWhNotice(null);
    setWhBusy(true);
    try {
      if (action === "delete") {
        const res = await fetch(`/api/user-webhooks?id=${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        if (res.ok) {
          setWebhooks((prev) => prev.filter((w) => w.id !== id));
        }
        return;
      }
      const res = await fetch("/api/user-webhooks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: number | null;
        error?: string;
        webhook?: UserWebhookRecord;
      };
      if (data.webhook) {
        setWebhooks((prev) => prev.map((w) => (w.id === id ? data.webhook! : w)));
      }
      if (action === "test") {
        setWhNotice(
          data.ok
            ? `Test ping delivered (HTTP ${data.status}) ✓`
            : `Test ping failed: ${data.error || `HTTP ${data.status}`}`
        );
      }
    } finally {
      setWhBusy(false);
    }
  }

  async function handleBatchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setBatchSubmitting(true);
    try {
      const res = await fetch("/api/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: batchTitle || "Batch Website Audit",
          urlsText: batchUrlsText,
          siteCategory,
          reviewLevel,
          auditDepth: auditDepth === "full" ? "full" : "standard",
          targetRole,
          ...(selectedProjectId ? { projectId: selectedProjectId } : {}),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        batch?: BatchAuditRecord;
      };
      if (!res.ok || !data.batch) {
        setFormError(data.error || "Could not launch batch audit.");
        return;
      }
      router.push(`/batches/${data.batch.id}`);
    } catch {
      setFormError("Network error while creating batch audit.");
    } finally {
      setBatchSubmitting(false);
    }
  }

  async function handleRetryRequest(req: ReviewRequestRecord) {
    if (submitting || activeJob) return;
    setFormError(null);
    setUrl(req.url);
    setSiteCategory(req.siteCategory);
    if (req.reviewLevel) setReviewLevel(req.reviewLevel);
    if (req.auditDepth) setAuditDepth(req.auditDepth);
    setTargetRole(req.targetRole || "");
    setSubmitting(true);
    try {
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: req.url,
          siteCategory: req.siteCategory,
          reviewLevel: req.reviewLevel || "intermediate",
          auditDepth: req.auditDepth || "full",
          targetRole: req.targetRole || "",
          focusQuestion: req.focusQuestion || "",
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        request?: ReviewRequestRecord;
        liveTransport?: {
          mode: "websocket" | "sse";
          wsUrl?: string | null;
          streamUrl: string;
        };
      };
      if (!res.ok || !data.request) {
        setFormError(data.error || "Could not retry review.");
        return;
      }
      setRequests((prev) => [data.request!, ...prev]);
      if (data.liveTransport) {
        setLiveTransport(data.liveTransport);
      }
      shouldScrollToLiveAuditRef.current = true;
      setActiveRequestId(data.request.id);
    } catch {
      setFormError("Network error while retrying audit.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelActiveReview(id: string) {
    setFormError(null);
    setCancellingReviewId(id);
    try {
      const res = await fetch(`/api/reviews/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        request?: ReviewRequestRecord;
      };
      if (!res.ok) {
        setFormError(data.error || "Could not cancel audit.");
        return;
      }
      setRequests((prev) =>
        prev.map((r) =>
          r.id === id
            ? {
                ...r,
                ...(data.request || {}),
                status: "Declined",
                progressStage: "Cancelled by user",
              }
            : r
        )
      );
      if (activeRequestId === id) {
        setActiveRequestId(null);
      }
    } catch {
      setFormError("Network error while cancelling audit.");
    } finally {
      setCancellingReviewId(null);
    }
  }

  async function handleDeleteReview(id: string) {
    setFormError(null);
    setDeletingReviewId(id);
    try {
      const res = await fetch(`/api/reviews/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setFormError(data.error || "Could not delete review.");
        return;
      }
      setRequests((prev) => prev.filter((r) => r.id !== id));
      setReports((prev) => prev.filter((r) => r.id !== id));
      if (activeRequestId === id) {
        setActiveRequestId(null);
      }
      setConfirmDeleteId(null);
    } catch {
      setFormError("Network error while deleting review.");
    } finally {
      setDeletingReviewId(null);
    }
  }

  async function handleAddMonitor() {
    setFormError(null);
    setMonitorNotice(null);
    if (!url.trim()) {
      setFormError("Enter a website URL above first to watch it automatically.");
      document.getElementById("site-url")?.focus();
      return;
    }
    setMonitorBusy(true);
    try {
      const res = await fetch("/api/monitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          siteCategory,
          reviewLevel,
          targetRole,
          frequency: monitorFreq,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        monitor?: ScheduledMonitor;
      };
      if (!res.ok || !data.monitor) {
        setFormError(data.error || "Could not schedule monitor.");
        return;
      }
      setMonitors((prev) => [data.monitor!, ...prev]);
      setMonitorNotice(
        `Watching ${data.monitor.url} (${data.monitor.frequency} monitor) ✓`
      );
    } catch {
      setFormError("Network error while saving monitor.");
    } finally {
      setMonitorBusy(false);
    }
  }

  async function handleToggleMonitor(id: string, enabled: boolean) {
    setMonitorActionId(id);
    try {
      const res = await fetch("/api/monitors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, enabled }),
      });
      if (res.ok) {
        setMonitors((prev) =>
          prev.map((m) => (m.id === id ? { ...m, enabled } : m))
        );
      }
    } finally {
      setMonitorActionId(null);
    }
  }

  async function handleRunMonitorNow(id: string) {
    setFormError(null);
    setMonitorNotice(null);
    setMonitorActionId(id);
    try {
      const res = await fetch("/api/monitors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, runNow: true }),
      });
      const data = (await res.json()) as {
        error?: string;
        request?: ReviewRequestRecord;
      };
      if (!res.ok || !data.request) {
        setFormError(data.error || "Could not start monitor audit.");
        return;
      }
      setRequests((prev) => [data.request!, ...prev]);
      shouldScrollToLiveAuditRef.current = true;
      setActiveRequestId(data.request.id);
      setMonitorNotice("Started live monitor re-audit ✓");
    } finally {
      setMonitorActionId(null);
    }
  }

  async function handleDeleteMonitor(id: string) {
    const res = await fetch(`/api/monitors?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setMonitors((prev) => prev.filter((m) => m.id !== id));
    }
  }

  async function handleCreateApiKey() {
    setKeyBusy(true);
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "CI / PR Bot" }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          key: ApiKeyRecord;
          rawKey: string;
        };
        setApiKeys((prev) => [data.key, ...prev]);
        setNewRawKey(data.rawKey);
      }
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleRevokeApiKey(id: string) {
    const res = await fetch(`/api/keys?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setApiKeys((prev) => prev.filter((k) => k.id !== id));
    }
  }

  const activeJob = requests.find((r) => r.id === activeRequestId);

  useEffect(() => {
    if (!userEmail || !initialRereviewUrl || activeJob) return;
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      const t = window.setTimeout(() => {
        reviewFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 140);
      return () => window.clearTimeout(t);
    }
  }, [userEmail, initialRereviewUrl, activeJob]);

  useEffect(() => {
    if (!activeJob || !shouldScrollToLiveAuditRef.current) return;
    shouldScrollToLiveAuditRef.current = false;
    const timer = window.setTimeout(() => {
      liveAuditCardRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 90);
    return () => window.clearTimeout(timer);
  }, [activeJob]);

  function formatDuration(sec: number): string {
    const clamped = Math.max(0, Math.round(sec));
    const mins = Math.floor(clamped / 60);
    const rem = clamped % 60;
    return mins > 0 ? `${mins}m ${String(rem).padStart(2, "0")}s` : `${rem}s`;
  }

  function getReviewTiming(req: ReviewRequestRecord) {
    const createdMs = new Date(req.createdAt).getTime();
    const elapsedSec = Math.max(
      0,
      Math.floor((Number.isFinite(createdMs) ? nowMs - createdMs : 0) / 1000)
    );
    const isStandard = req.auditDepth === "standard";
    const baseEstSec =
      req.estimatedDurationSec ?? (isStandard ? 34 : 110);
    const stageLower = (req.progressStage || "").toLowerCase();

    let liveDetail = req.progressStage || "Queued on audit worker";
    let stepIndex = 0;
    let stageTargetPct = 10;
    let stageRemainingSec = isStandard ? 28 : 95;

    if (
      stageLower.includes("uploading screenshots") ||
      stageLower.includes("synthesizing") ||
      stageLower.includes("saving captured screenshots")
    ) {
      stepIndex = 4;
      stageTargetPct = 92;
      stageRemainingSec = 7;
    } else if (stageLower.includes("mobile") || stageLower.includes("viewport")) {
      stepIndex = 3;
      stageTargetPct = 82;
      stageRemainingSec = 15;
    } else if (stageLower.includes("project case studies") || stageLower.includes("links")) {
      stepIndex = 2;
      stageTargetPct = 70;
      stageRemainingSec = isStandard ? 14 : 26;
    } else if (stageLower.includes("a-to-z") || stageLower.includes("exploring primary apps") || stageLower.includes("recovering from slow")) {
      stepIndex = 2;
      stageTargetPct = 52;
      stageRemainingSec = isStandard ? 18 : Math.max(24, Math.min(75, baseEstSec - elapsedSec));
    } else if (
      stageLower.includes("core web vitals") ||
      stageLower.includes("loading state") ||
      stageLower.includes("opening site") ||
      stageLower.includes("exploring content") ||
      stageLower.includes("signing in")
    ) {
      stepIndex = 1;
      stageTargetPct = 28;
      stageRemainingSec = isStandard ? 22 : Math.max(45, baseEstSec - elapsedSec);
    } else if (stageLower.includes("queued on remote browser worker")) {
      stepIndex = 0;
      const posMatch = stageLower.match(/position #(\d+)/);
      const pos = posMatch ? Number(posMatch[1]) : 1;
      stageTargetPct = 8;
      stageRemainingSec = Math.max(1, pos) * (isStandard ? 32 : 65);
    } else if (
      stageLower.includes("fetching") ||
      stageLower.includes("scripts-disabled") ||
      stageLower.includes("launching") ||
      stageLower.includes("queued")
    ) {
      stepIndex = 0;
      stageTargetPct = 14;
      stageRemainingSec = isStandard ? 28 : 58;
    } else if (stageLower.includes("render worker")) {
      if (elapsedSec < 12) {
        liveDetail = "Connecting & checking initial HTML + AI discovery";
        stepIndex = 0;
        stageTargetPct = 14;
        stageRemainingSec = baseEstSec - elapsedSec;
      } else if (elapsedSec < 25) {
        liveDetail = "Measuring Desktop 1440×900 Hero, Web Vitals & Loader";
        stepIndex = 1;
        stageTargetPct = 30;
        stageRemainingSec = baseEstSec - elapsedSec;
      } else {
        liveDetail = "Crawling dock apps, tabs, modals & buttons A–Z";
        stepIndex = 2;
        stageTargetPct = 58;
        stageRemainingSec = Math.max(18, baseEstSec - elapsedSec);
      }
    }

    const adaptiveTotalSec = Math.max(
      baseEstSec,
      elapsedSec + Math.max(6, stageRemainingSec)
    );
    const estRemaining = Math.max(
      5,
      Math.min(
        adaptiveTotalSec - elapsedSec,
        Math.round((stageRemainingSec + Math.max(5, baseEstSec - elapsedSec)) / 2)
      )
    );
    const remainingLabel =
      stepIndex === 4
        ? `~${Math.max(4, stageRemainingSec)}s remaining`
        : elapsedSec > adaptiveTotalSec + 15
          ? "Finalizing heavy site (~12s)"
          : `~${formatDuration(estRemaining)} remaining`;

    const timePct = Math.round((elapsedSec / Math.max(20, adaptiveTotalSec)) * 88);
    const pct = Math.min(96, Math.max(8, stageTargetPct, timePct));

    return {
      elapsedSec,
      estTotalSec: adaptiveTotalSec,
      remainingLabel,
      pct,
      liveDetail,
      stepIndex,
    };
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>

        <nav className="flex flex-wrap items-center gap-2.5 sm:gap-4 text-[13px] sm:text-[14px]">
          {isAdmin && (
            <Link
              href="/admin"
              className="rounded-full bg-[#e8ecf5] text-[#394982] px-3 py-1 font-mono-meta text-[11px] uppercase tracking-wider hover:bg-[#d8dfef] whitespace-nowrap"
            >
              Admin desk ↗
            </Link>
          )}
          <span className="rounded-full bg-[#141b33] text-[#f5d565] font-medium px-3 py-1 text-[12px] whitespace-nowrap">
            Review desk
          </span>
          <Link
            href="/leaderboard"
            className="px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap font-medium text-[#394982]"
          >
            Leaderboard 🏆
          </Link>
          <Link
            href="/explore"
            className="px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap"
          >
            Explore gallery
          </Link>
          <Link
            href="/compare"
            className="px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap"
          >
            Compare ⇄
          </Link>
          {userEmail && (
            <Link
              href="/projects"
              className="px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap"
            >
              Projects
            </Link>
          )}
          {userEmail && (
            <>
              <Link
                href="/dashboard"
                className="px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap"
              >
                Dashboard
              </Link>
              <Link
                href="/fleet"
                className="px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap font-medium text-[#394982]"
              >
                Fleet &amp; Guardian
              </Link>
              <Link
                href="/usage"
                className="px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap"
              >
                Usage
              </Link>
            </>
          )}
          {userEmail && (
            <Link
              href="/profile"
              className="px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap"
            >
              My profile
            </Link>
          )}
          <Link
            href="/r/portfolio-review-varun-sehgal#review"
            className="hidden md:inline px-1.5 py-1 hover:underline underline-offset-4 whitespace-nowrap"
          >
            Sample report ↗
          </Link>
          {userEmail && (
            <button
              type="button"
              onClick={async () => {
                await signOutFirebaseClient();
                await signOut({ callbackUrl: "/submit" });
              }}
              className="text-[#4a5572] hover:text-[#141b33] underline underline-offset-4 cursor-pointer max-w-[180px] sm:max-w-[230px] truncate"
              title={`Sign out (${userEmail})`}
            >
              Sign out ({userEmail.split("@")[0]})
            </button>
          )}
        </nav>
      </header>

      <main className="flex-1 wrap-landing pt-10 lg:pt-14 pb-24">
        {!userEmail ? (
          <div className="max-w-[480px] mx-auto rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-6 sm:p-8 shadow-xs space-y-6">
            <div className="space-y-2 border-b border-[#e5e8f1] pb-5">
              <p className="font-eyebrow text-[#394982]">
                ACCOUNT ACCESS · 01 OF 02
              </p>
              <h1 className="editorial-h1 text-[40px] text-[#141b33]">
                Sign in to <em className="editorial-em">SiteScope.</em>
              </h1>
              <p className="text-[14px] leading-[1.6] text-[#4a5572]">
                {safeCallback
                  ? "Sign in or create an account to view the shared review or submit your own site."
                  : "Create an account or sign in to audit any website and share private reviews with others."}
              </p>
            </div>

            {/* Auth Mode Tabs */}
            <div
              role="tablist"
              aria-label="Authentication method"
              className="grid grid-cols-3 rounded-full bg-[#eef1f8] p-1 text-[13px] font-medium"
            >
              {(
                [
                  { key: "signin", label: "Sign in" },
                  { key: "register", label: "Create account" },
                  { key: "magic", label: "Email link" },
                ] as const
              ).map((tab) => {
                const active = authTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setAuthTab(tab.key);
                      setAuthError(null);
                      setMagicStatus(null);
                    }}
                    className={`rounded-full py-1.5 transition-colors cursor-pointer ${
                      active
                        ? "bg-[#141b33] text-[#f5d565]"
                        : "text-[#4a5572] hover:text-[#141b33]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded-[10px] border border-[#963c29]/30 bg-[#963c29]/5 px-4 py-3 text-[14px] text-[#963c29]"
              >
                {authError}
              </div>
            )}

            {authTab === "magic" ? (
              <form onSubmit={handleMagicLinkSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="magic-email"
                    className="block font-eyebrow text-[#394982]"
                  >
                    Email address
                  </label>
                  <input
                    id="magic-email"
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="you@domain.com"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authBusy}
                  className="btn-interactive inline-flex items-center justify-center gap-2 w-full rounded-full bg-[#141b33] px-6 py-3 text-[15px] font-medium text-[#faf9f4] hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
                >
                  {authBusy && <ButtonSpinner className="w-4 h-4 text-[#f5d565]" />}
                  <span>{authBusy ? "Preparing link..." : "Send sign-in link"}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handlePasswordAuth} className="space-y-4">
                {authTab === "register" && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-name"
                      className="block font-eyebrow text-[#394982]"
                    >
                      Your name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      maxLength={80}
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-email"
                    className="block font-eyebrow text-[#394982]"
                  >
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="you@domain.com"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="auth-password"
                      className="block font-eyebrow text-[#394982]"
                    >
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="font-mono-meta text-[11px] text-[#4a5572] hover:text-[#141b33] cursor-pointer"
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={6}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder={
                      authTab === "register"
                        ? "At least 6 characters"
                        : "Enter your password"
                    }
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                  />
                  {authTab === "register" && passwordInput.length > 0 && passwordInput.length < 6 && (
                    <p className="font-mono-meta text-[11px] text-[#8a5612]">
                      Use at least 6 characters ({6 - passwordInput.length} more needed).
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={authBusy}
                  className="btn-interactive inline-flex items-center justify-center gap-2 w-full rounded-full bg-[#141b33] px-6 py-3 text-[15px] font-medium text-[#faf9f4] hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
                >
                  {authBusy && <ButtonSpinner className="w-4 h-4 text-[#f5d565]" />}
                  <span>
                    {authBusy
                      ? "Signing in..."
                      : authTab === "register"
                        ? "Create account & continue"
                        : "Sign in"}
                  </span>
                </button>
              </form>
            )}

            {magicStatus && (
              <div className="rounded-[12px] border border-[#b9c3dc] bg-[#e8ecf5] p-4 space-y-2 text-[14px]">
                <p className="text-[#141b33] font-medium">{magicStatus.message}</p>
                {magicStatus.devLink && (
                  <a
                    href={magicStatus.devLink}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[13px] font-medium"
                  >
                    Verify email & sign in ↗
                  </a>
                )}
              </div>
            )}

            {(hasGoogleAuth || hasFirebaseGoogleAuth || allowDemoAuth) && (
              <>
                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-[#d4d8e4]" />
                  <span className="mx-3 font-mono-meta text-[11px] uppercase tracking-wider text-[#4a5572]">
                    or continue with
                  </span>
                  <div className="flex-grow border-t border-[#d4d8e4]" />
                </div>

                {hasGoogleAuth || hasFirebaseGoogleAuth ? (
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => handleGoogleSignIn()}
                    className="btn-interactive w-full inline-flex items-center justify-center gap-2.5 rounded-full border border-[#141b33] bg-[#fffefa] px-5 py-3 text-[14px] font-medium text-[#141b33] hover:bg-[#eef1f8] cursor-pointer disabled:opacity-60"
                  >
                    {authBusy ? (
                      <ButtonSpinner className="w-4 h-4 text-[#141b33]" />
                    ) : (
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                        />
                      </svg>
                    )}
                    <span>{authBusy ? "Connecting Google..." : "Continue with Google"}</span>
                  </button>
                ) : (
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => handleGoogleSignIn()}
                      className="w-full rounded-full border border-[#141b33] bg-[#fffefa] px-5 py-2.5 text-[14px] font-medium text-[#141b33] hover:bg-[#eef1f8] transition-colors cursor-pointer disabled:opacity-60"
                    >
                      Quick sign in as {quickEmail}
                    </button>

                    <div className="text-center">
                      <button
                        type="button"
                        onClick={() => setShowQuickPicker((v) => !v)}
                        className="font-mono-meta text-[11px] text-[#4a5572] underline underline-offset-4 hover:text-[#141b33] cursor-pointer"
                      >
                        {showQuickPicker
                          ? "Hide custom test email"
                          : "Or enter another quick test email"}
                      </button>
                    </div>

                    {showQuickPicker && (
                      <div className="flex gap-2">
                        <input
                          type="email"
                          value={quickEmail}
                          onChange={(e) => setQuickEmail(e.target.value)}
                          placeholder="friend@sitescope.local"
                          className="flex-1 rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
                        />
                        <button
                          type="button"
                          onClick={() => handleGoogleSignIn(quickEmail)}
                          className="rounded-full bg-[#394982] text-[#faf9f4] px-4 py-2 text-[12px] font-medium cursor-pointer"
                        >
                          Go
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-8">
            {safeCallback && (
              <div className="rounded-[12px] border border-[#394982] bg-[#e8ecf5] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                <span className="text-[14px] font-medium text-[#141b33]">
                  Signed in as {userName || userEmail}. Ready to open your link?
                </span>
                <Link
                  href={safeCallback}
                  className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[13px] font-medium"
                >
                  Open requested review ↗
                </Link>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              <div className="lg:col-span-5 min-w-0 space-y-8">
                <div className="space-y-4">
                  <p className="font-eyebrow text-[#394982]">
                    SITE REVIEW / 02 OF 02
                  </p>
                  <h1 className="editorial-h1 text-[48px] sm:text-[58px] text-[#141b33]">
                    Share your <em className="editorial-em">work.</em>
                  </h1>
                  <p className="text-[16px] leading-[1.6] text-[#4a5572]">
                    Paste any live URL. Headless Chromium opens the site across
                    Desktop (1440×900) and Mobile (390×844), checks keyboard and
                    accessibility, compares 4 AI crawl modes, and builds a
                    shareable report.
                  </p>
                </div>

                {activeJob && (() => {
                  const timing = getReviewTiming(activeJob);
                  return (
                    <div
                      id="live-analyzing-card"
                      ref={liveAuditCardRef}
                      role="status"
                      aria-live="polite"
                      className="scroll-mt-16 animate-fade-rise rounded-[14px] border border-[#394982] bg-[#e8ecf5] p-5 space-y-4 overflow-hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 font-eyebrow text-[#394982]">
                          <ButtonSpinner className="w-3.5 h-3.5 text-[#394982]" />
                          <span>LIVE AUDIT · {activeJob.status}</span>
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          {activeJob.queuePosition && activeJob.queuePosition > 1 && (
                            <span className="rounded-full bg-[#394982] text-[#faf9f4] px-2.5 py-0.5 font-mono-meta text-[10px]">
                              Queue #{activeJob.queuePosition} ·{" "}
                              {activeJob.queueLane === "quick" ? "Quick lane" : "Full lane"}
                            </span>
                          )}
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono-meta text-[10px] ${
                              wsConnectionState === "error"
                                ? "bg-[#fde8e6] border-[#f0b9b2] text-[#9b2c2c]"
                                : wsConnectionState === "reconnecting"
                                  ? "bg-[#fef5e7] border-[#f0d8a8] text-[#8a5300]"
                                  : "bg-[#e3f2ec] border-[#b7dccd] text-[#245c4b]"
                            }`}
                          >
                            {wsConnectionState === "connected"
                              ? "● WebSocket Push"
                              : wsConnectionState === "reconnecting"
                                ? `● Reconnecting (${wsReconnectAttempt}/2)`
                                : wsConnectionState === "sse"
                                  ? "● Live Stream (SSE)"
                                  : wsConnectionState === "error"
                                    ? "● Retrying Stream"
                                    : "● Connecting WS…"}
                          </span>
                          <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[11px] font-medium">
                            {timing.remainingLabel}
                          </span>
                          <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#e36d43] animate-pulse" />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="relative h-2 w-full rounded-full bg-[#d4d8e4] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#141b33] transition-all duration-700"
                            style={{ width: `${timing.pct}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono-meta text-[11px] text-[#4a5572]">
                          <span>Elapsed: {formatDuration(timing.elapsedSec)}</span>
                          <span>
                            Est. total: ~{formatDuration(timing.estTotalSec)} (
                            {activeJob.auditDepth === "standard" ? "Quick scan" : "Full A–Z"})
                          </span>
                        </div>
                      </div>

                      <div className="font-editorial text-[22px] text-[#141b33] break-all">
                        {activeJob.url}
                      </div>

                      {activeJob.previewImageUrl && (
                        <div className="rounded-[10px] overflow-hidden border border-[#cbd0de] bg-[#fffefa]">
                          <img
                            src={activeJob.previewImageUrl}
                            alt="Live captured preview"
                            className="w-full h-32 object-cover"
                          />
                        </div>
                      )}

                      {/* 5-Stage Pipeline Stepper */}
                      <div className="grid grid-cols-5 gap-1.5 pt-0.5">
                        {[
                          "1. Connect",
                          "2. Vitals",
                          "3. A–Z Crawl",
                          "4. Mobile",
                          "5. AI Critique",
                        ].map((label, sIdx) => {
                          const done = sIdx < timing.stepIndex;
                          const active = sIdx === timing.stepIndex;
                          return (
                            <div
                              key={label}
                              className={`rounded-[8px] px-1.5 py-1.5 text-center font-mono-meta text-[10px] border transition-colors ${
                                done
                                  ? "bg-[#e3f2ec] border-[#b7dccd] text-[#245c4b] font-medium"
                                  : active
                                    ? "bg-[#141b33] border-[#141b33] text-[#f5d565] font-semibold"
                                    : "bg-[#fffefa]/70 border-[#cbd0de] text-[#6d7690]"
                              }`}
                            >
                              {done ? `✓ ${label.slice(3)}` : label}
                            </div>
                          );
                        })}
                      </div>

                      <div className="text-[12px] font-mono-meta text-[#141b33] font-semibold">
                        ● {timing.liveDetail}…
                      </div>

                      <div className="rounded-[10px] border border-[#b9c3dc] bg-[#fffefa]/90 px-3.5 py-2.5 text-[12px] text-[#333d58] space-y-2 leading-relaxed">
                        <div>
                          <strong className="text-[#141b33]">Runs in background:</strong> You can
                          safely close this page anytime — the audit will keep finishing on our
                          servers and we’ll email the report link to{" "}
                          <span className="font-mono-meta text-[#394982]">{userEmail}</span> once
                          done.
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 font-mono-meta text-[11px] text-[#394982] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={autoOpenWhenDone}
                              onChange={(e) => setAutoOpenWhenDone(e.target.checked)}
                              className="rounded border-[#cbd0de] accent-[#141b33]"
                            />
                            <span>Auto-open report when finished</span>
                          </label>
                          <button
                            type="button"
                            disabled={cancellingReviewId === activeJob.id}
                            onClick={() => void handleCancelActiveReview(activeJob.id)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#e6beb7] bg-[#fffefa] text-[#963c29] px-3 py-1 font-mono-meta text-[11px] font-medium hover:bg-[#fce8e6] cursor-pointer disabled:opacity-60"
                          >
                            {cancellingReviewId === activeJob.id && (
                              <ButtonSpinner className="w-3 h-3" />
                            )}
                            <span>
                              {cancellingReviewId === activeJob.id
                                ? "Stopping…"
                                : "Cancel audit"}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Your Review History */}
                {requests.length > 0 && (() => {
                  const completedCount = requests.filter((r) => r.status === "Completed").length;
                  const failedCount = requests.filter((r) => r.status === "Failed").length;
                  const visibleRequests = requests
                    .filter((r) => {
                      if (historyFilter === "completed") return r.status === "Completed";
                      if (historyFilter === "failed") return r.status === "Failed";
                      return true;
                    })
                    .slice(0, 6);
                  return (
                  <div className="space-y-3 pt-2 border-t border-[#d4d8e4]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="font-eyebrow text-[#394982]">
                        Your reviews ({requests.length}
                        {isAdmin ? " · ∞" : ` / ${MAX_SITE_REVIEWS_PER_USER}`})
                      </h2>
                      {requests.length > 1 && (
                        <div className="flex items-center gap-1 text-[11px] font-mono-meta">
                          {(
                            [
                              { id: "all", label: `All (${requests.length})` },
                              { id: "completed", label: `Ready (${completedCount})` },
                              ...(failedCount > 0
                                ? [{ id: "failed" as const, label: `Failed (${failedCount})` }]
                                : []),
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setHistoryFilter(tab.id)}
                              className={`rounded-full px-2.5 py-0.5 cursor-pointer transition-colors ${
                                historyFilter === tab.id
                                  ? "bg-[#141b33] text-[#f5d565]"
                                  : "bg-[#eef1f8] text-[#4a5572] hover:text-[#141b33]"
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="space-y-2.5">
                      {visibleRequests.length === 0 ? (
                        <div className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 text-[13px] text-[#4a5572]">
                          No reviews in this filter.
                        </div>
                      ) : (
                      visibleRequests.map((req) => {
                        const matchedReport = reports.find(
                          (rep) => rep.slug === req.reportSlug
                        );
                        return (
                          <div
                            key={req.id}
                            className="card-lift rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[14px] font-medium text-[#141b33] truncate">
                                  {req.url}
                                </span>
                                {matchedReport?.diagnostics?.scores?.grade && (
                                  <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2 py-0.5 font-mono-meta text-[10px] font-semibold shrink-0">
                                    GRADE {matchedReport.diagnostics.scores.grade}
                                  </span>
                                )}
                              </div>
                              <div className="font-mono-meta text-[11px] text-[#4a5572]">
                                {req.siteCategory.toUpperCase()} · v{req.version} ·{" "}
                                {req.status === "Completed"
                                  ? matchedReport?.diagnostics?.auditDurationMs
                                    ? `Completed in ${Math.round(matchedReport.diagnostics.auditDurationMs / 1000)}s`
                                    : "Review complete"
                                  : req.status === "Failed"
                                    ? explainAuditFailure(req.errorMessage, req.url).headline
                                    : req.status === "Declined"
                                      ? "Cancelled by user"
                                      : `${req.progressStage} · ${getReviewTiming(req).remainingLabel}`}
                              </div>
                              {req.status === "Failed" && (() => {
                                const info = explainAuditFailure(req.errorMessage, req.url);
                                return (
                                  <div className="mt-2 rounded-[10px] border border-[#e6beb7] bg-[#fce8e6]/80 px-3 py-2 text-[12px] text-[#7a2b1c] space-y-1">
                                    <p className="font-medium">
                                      Why it failed (in easy words):{" "}
                                      <span className="font-normal text-[#141b33]">
                                        {req.errorEasySummary || info.easyReason}
                                      </span>
                                    </p>
                                    <p className="text-[11px] text-[#4a5572]">
                                      <strong>What to do:</strong> {info.whatToDo}
                                    </p>
                                  </div>
                                );
                              })()}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {(req.status === "New" || req.status === "Reviewing") && (
                                <button
                                  type="button"
                                  disabled={cancellingReviewId === req.id}
                                  onClick={() => void handleCancelActiveReview(req.id)}
                                  className="inline-flex items-center gap-1 rounded-full border border-[#e6beb7] bg-[#fffefa] text-[#963c29] px-3 py-1.5 text-[12px] font-medium hover:bg-[#fce8e6] cursor-pointer disabled:opacity-50"
                                >
                                  {cancellingReviewId === req.id ? "Stopping…" : "Cancel"}
                                </button>
                              )}
                              {(req.status === "Failed" || req.status === "Declined") && (
                                <button
                                  type="button"
                                  disabled={submitting || Boolean(activeJob)}
                                  onClick={() => void handleRetryRequest(req)}
                                  className="btn-interactive rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-50"
                                >
                                  Retry ↻
                                </button>
                              )}
                              {req.status === "Completed" && req.reportSlug && (
                                <>
                                  <Link
                                    href={`/r/${req.reportSlug}`}
                                    className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d]"
                                  >
                                    Open report ↗
                                  </Link>
                                  {matchedReport && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setUrl(matchedReport.targetUrl);
                                        setSiteCategory(matchedReport.siteCategory);
                                        setTargetRole(matchedReport.targetRole);
                                      }}
                                      className="rounded-full border border-[#cbd0de] px-3 py-1.5 text-[12px] text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
                                    >
                                      Fill URL
                                    </button>
                                  )}
                                </>
                              )}

                              {confirmDeleteId === req.id ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={deletingReviewId === req.id}
                                    onClick={() => void handleDeleteReview(req.id)}
                                    className="inline-flex items-center gap-1.5 rounded-full bg-[#963c29] text-[#faf9f4] px-3 py-1.5 text-[11px] font-medium cursor-pointer disabled:opacity-60"
                                  >
                                    {deletingReviewId === req.id && <ButtonSpinner className="w-3 h-3" />}
                                    <span>{deletingReviewId === req.id ? "Deleting…" : "Confirm"}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="rounded-full border border-[#cbd0de] px-2.5 py-1.5 text-[11px] text-[#4a5572] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(req.id)}
                                  className="rounded-full border border-[#e6beb7] px-3 py-1.5 text-[12px] text-[#963c29] hover:bg-[#fce8e6] cursor-pointer transition-colors"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                      )}
                    </div>
                  </div>
                  );
                })()}

                {/* Shared With You */}
                <div className="space-y-3 pt-2 border-t border-[#d4d8e4]">
                  <h2 className="font-eyebrow text-[#394982]">
                    Shared with you ({sharedReports.length})
                  </h2>
                  {sharedReports.length === 0 ? (
                    <p className="text-[14px] text-[#4a5572]">
                      Reviews shared with <strong>{userEmail}</strong> by other
                      people will appear here automatically.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {sharedReports.map((rep) => (
                        <div
                          key={rep.slug}
                          className="rounded-[12px] border border-[#cbd0de] bg-[#eef1f8] p-4 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-[14px] font-medium text-[#141b33] truncate">
                              {rep.siteTitle} ({rep.siteHost})
                            </div>
                            <div className="font-mono-meta text-[11px] text-[#4a5572]">
                              Shared by {rep.ownerEmail}
                            </div>
                          </div>
                          <Link
                            href={`/r/${rep.slug}`}
                            className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d]"
                          >
                            Open shared ↗
                          </Link>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Scheduled Monitors */}
                <div className="space-y-3 pt-2 border-t border-[#d4d8e4]">
                  <h2 className="font-eyebrow text-[#394982]">
                    Scheduled monitors ({monitors.length})
                  </h2>
                  {monitors.length === 0 ? (
                    <p className="text-[14px] text-[#4a5572]">
                      Schedule daily or weekly automated re-audits from the
                      form to track regressions automatically.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {monitors.map((m) => (
                        <div
                          key={m.id}
                          className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-[13px] font-medium text-[#141b33] truncate">
                              {m.url}
                            </div>
                            <div className="font-mono-meta text-[11px] text-[#4a5572]">
                              {m.frequency.toUpperCase()} ·{" "}
                              {(m.reviewLevel || "intermediate").toUpperCase()} ·{" "}
                              {m.enabled ? "Active" : "Paused"}
                            </div>
                            {m.lastRegressionSummary && (
                              <div className="font-mono-meta text-[10.5px] text-[#963c29] bg-[#fce8e6] border border-[#f2c8c2] rounded px-2 py-0.5 mt-1">
                                Regression alert: {m.lastRegressionSummary}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 font-mono-meta text-[11px]">
                            <button
                              type="button"
                              disabled={monitorActionId === m.id || Boolean(activeJob)}
                              onClick={() => void handleRunMonitorNow(m.id)}
                              className="btn-interactive inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-1 hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-50"
                            >
                              {monitorActionId === m.id && <ButtonSpinner className="w-3 h-3" />}
                              <span>{monitorActionId === m.id ? "Running…" : "Run now"}</span>
                            </button>
                            <button
                              type="button"
                              disabled={monitorActionId === m.id}
                              onClick={() => void handleToggleMonitor(m.id, !m.enabled)}
                              className="rounded-full border border-[#cbd0de] px-2.5 py-1 text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
                            >
                              {m.enabled ? "Pause" : "Resume"}
                            </button>
                            {m.lastReportSlug && (
                              <Link
                                href={`/r/${m.lastReportSlug}`}
                                className="text-[#394982] underline underline-offset-4"
                              >
                                Last ↗
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteMonitor(m.id)}
                              className="text-[#963c29] hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Batch Audits */}
                {batches.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-[#d4d8e4]">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-eyebrow text-[#394982]">
                        Batch audits ({batches.length})
                      </h2>
                      <Link
                        href="/projects"
                        className="font-mono-meta text-[11px] text-[#394982] underline underline-offset-4"
                      >
                        Projects ↗
                      </Link>
                    </div>
                    <div className="space-y-2">
                      {batches.slice(0, 3).map((b) => (
                        <Link
                          key={b.id}
                          href={`/batches/${b.id}`}
                          className="block rounded-[10px] border border-[#d4d8e4] bg-[#fffefa] px-3.5 py-2.5 hover:bg-[#eef1f8] no-underline"
                        >
                          <div className="flex items-center justify-between gap-2 text-[13px] font-medium text-[#141b33]">
                            <span className="truncate">{b.title}</span>
                            <span className="font-mono-meta text-[11px] text-[#394982] shrink-0">
                              {b.urls.length} URLs ↗
                            </span>
                          </div>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}

                {/* CI / API Keys & PR Bot */}
                <div className="space-y-3 pt-2 border-t border-[#d4d8e4]">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-eyebrow text-[#394982]">
                      CI / API Keys ({apiKeys.length})
                    </h2>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowGithubWizard((v) => !v)}
                        className="btn-interactive rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1 font-mono-meta text-[11px] text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                      >
                        {showGithubWizard ? "Hide GitHub Wizard" : "GitHub CI Wizard"}
                      </button>
                      <button
                        type="button"
                        disabled={keyBusy}
                        onClick={() => void handleCreateApiKey()}
                        className="btn-interactive inline-flex items-center gap-1.5 rounded-full border border-[#141b33] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer disabled:opacity-60"
                      >
                        {keyBusy && <ButtonSpinner className="w-3 h-3" />}
                        <span>{keyBusy ? "Creating…" : "+ New key"}</span>
                      </button>
                    </div>
                  </div>

                  {showGithubWizard && (() => {
                    const githubWorkflowYaml = `name: SiteScope Automated UX & AI Audit
on:
  pull_request:
    branches: [${ciBranch || "main"}]

jobs:
  sitescope-audit:
    runs-on: ubuntu-latest
    steps:
      - name: Run SiteScope Audit
        env:
          SITESCOPE_API_KEY: \${{ secrets.SITESCOPE_API_KEY }}
          PREVIEW_URL: \${{ github.event.pull_request.head.repo.homepage || 'https://sitescope.runs-on.dev' }}
        run: |
          RES=$(curl -sS -X POST "https://sitescope.runs-on.dev/api/v1/audit" \\
            -H "Authorization: Bearer $SITESCOPE_API_KEY" \\
            -H "Content-Type: application/json" \\
            -d "{\\"url\\":\\"$PREVIEW_URL\\",\\"waitForResult\\":true}")
          echo "$RES" | jq .
          DESKTOP=$(echo "$RES" | jq -r '.scorecard.desktopScore // 0')
          if [ "$DESKTOP" -lt ${ciMinDesktop} ]; then
            echo "Desktop UX score ($DESKTOP/10) is below minimum threshold (${ciMinDesktop}/10)"
            exit 1
          fi`;
                    return (
                      <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-mono-meta text-[10.5px] uppercase text-[#394982] font-semibold">
                              GitHub Actions Onboarding Wizard
                            </div>
                            <p className="text-[12px] text-[#4a5572]">
                              Add <code className="text-[#141b33]">SITESCOPE_API_KEY</code> to your repo Secrets and save as <code className="text-[#141b33]">.github/workflows/sitescope-audit.yml</code>.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(githubWorkflowYaml);
                              setCiCopied(true);
                              setTimeout(() => setCiCopied(false), 2000);
                            }}
                            className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 font-mono-meta text-[11px] cursor-pointer"
                          >
                            {ciCopied ? "Copied YAML ✓" : "Copy YAML"}
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
                          <label className="space-y-1">
                            <span className="font-mono-meta text-[10px] uppercase text-[#4a5572] block">
                              Target branch
                            </span>
                            <input
                              type="text"
                              value={ciBranch}
                              onChange={(e) => setCiBranch(e.target.value)}
                              className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-2.5 py-1 font-mono-meta text-[12px]"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="font-mono-meta text-[10px] uppercase text-[#4a5572] block">
                              Fail PR if Desktop UX &lt; ({ciMinDesktop}/10)
                            </span>
                            <input
                              type="range"
                              min={4}
                              max={9}
                              value={ciMinDesktop}
                              onChange={(e) => setCiMinDesktop(Number(e.target.value))}
                              className="w-full accent-[#141b33]"
                            />
                          </label>
                        </div>
                        <pre className="whitespace-pre-wrap font-mono-meta text-[11px] text-[#e8ecf5] bg-[#141b33] p-3 rounded-[8px] overflow-x-auto">
                          {githubWorkflowYaml}
                        </pre>
                      </div>
                    );
                  })()}

                  {newRawKey && (
                    <div className="rounded-[10px] border border-[#394982] bg-[#141b33] text-[#faf9f4] p-3.5 space-y-2">
                      <div className="font-mono-meta text-[11px] text-[#f5d565]">
                        Copy your API key now (shown once):
                      </div>
                      <code className="block break-all font-mono-meta text-[12px] text-[#e8ecf5]">
                        {newRawKey}
                      </code>
                      <pre className="whitespace-pre-wrap font-mono-meta text-[11px] text-[#cad2e6] bg-[#1e2645] p-2.5 rounded-[6px] overflow-x-auto">
{`curl -X POST https://sitescope.runs-on.dev/api/v1/audit \\
  -H "Authorization: Bearer ${newRawKey}" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"https://your-preview.vercel.app","waitForResult":true}'`}
                      </pre>
                    </div>
                  )}

                  {apiKeys.map((k) => (
                    <div
                      key={k.id}
                      className="rounded-[10px] border border-[#d4d8e4] bg-[#fffefa] px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="font-mono-meta text-[12px] text-[#141b33]">
                        {k.label} · <span className="text-[#4a5572]">{k.prefix}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRevokeApiKey(k.id)}
                        className="font-mono-meta text-[11px] text-[#963c29] hover:underline cursor-pointer"
                      >
                        Revoke
                      </button>
                    </div>
                  ))}
                </div>

                {/* Real User Monitoring (RUM) Opt-In Embed */}
                <div className="space-y-3 pt-2 border-t border-[#d4d8e4]">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-eyebrow text-[#394982]">
                      Real User Monitoring (RUM)
                    </h2>
                    <button
                      type="button"
                      onClick={() => setShowRumEmbed((v) => !v)}
                      className="btn-interactive rounded-full border border-[#141b33] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer"
                    >
                      {showRumEmbed ? "Hide Snippet" : "Get RUM Script"}
                    </button>
                  </div>
                  <p className="text-[12.5px] text-[#4a5572]">
                    Optional zero-cookie Web Vitals beacon (LCP, CLS, INP) to compare lab Chromium vs. real visitors.
                  </p>
                  {showRumEmbed && (() => {
                    const rumSnippet = `<script>
(function(){if(!window.PerformanceObserver)return;
var m={host:location.hostname,path:location.pathname,deviceCategory:innerWidth<768?'mobile':innerWidth<1024?'tablet':'desktop'};
try{new PerformanceObserver(function(l){var e=l.getEntries().pop();if(e)m.lcpMs=Math.round(e.startTime)}).observe({type:'largest-contentful-paint',buffered:true});}catch(e){}
try{var c=0;new PerformanceObserver(function(l){l.getEntries().forEach(function(e){if(!e.hadRecentInput)c+=e.value});m.cls=Number(c.toFixed(3))}).observe({type:'layout-shift',buffered:true});}catch(e){}
addEventListener('pagehide',function(){if(m.lcpMs||m.cls!==undefined)navigator.sendBeacon('https://sitescope.runs-on.dev/api/rum',JSON.stringify(m))});
})();
</script>`;
                    return (
                      <div className="rounded-[10px] border border-[#cbd0de] bg-[#141b33] text-[#faf9f4] p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-meta text-[10.5px] text-[#f5d565]">
                            Privacy-first · No PII or cookies collected
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(rumSnippet);
                              setRumSnippetCopied(true);
                              setTimeout(() => setRumSnippetCopied(false), 2000);
                            }}
                            className="rounded-full border border-[#3a4773] px-2.5 py-0.5 font-mono-meta text-[10px] text-[#f5d565] cursor-pointer"
                          >
                            {rumSnippetCopied ? "Copied ✓" : "Copy <script>"}
                          </button>
                        </div>
                        <pre className="whitespace-pre-wrap font-mono-meta text-[10.5px] text-[#dce3f5] overflow-x-auto">
                          {rumSnippet}
                        </pre>
                      </div>
                    );
                  })()}
                </div>

                {/* Custom Webhooks (CI / Slack / Automated Regression Alerts) */}
                <div className="space-y-3 pt-2 border-t border-[#d4d8e4]">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-eyebrow text-[#394982]">
                      Custom Webhooks ({webhooks.length})
                    </h2>
                    <button
                      type="button"
                      onClick={() => setShowWebhookForm((v) => !v)}
                      className="btn-interactive rounded-full border border-[#141b33] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer"
                    >
                      {showWebhookForm ? "Close" : "+ New webhook"}
                    </button>
                  </div>

                  {whNotice && (
                    <div className="rounded-[10px] border border-[#cbd0de] bg-[#eef1f8] px-3.5 py-2 text-[12px] text-[#141b33]">
                      {whNotice}
                    </div>
                  )}

                  {newWebhookSecret && (
                    <div className="rounded-[10px] border border-[#394982] bg-[#141b33] text-[#faf9f4] p-3.5 space-y-1.5">
                      <div className="font-mono-meta text-[11px] text-[#f5d565]">
                        Signing secret (`X-SiteScope-Signature` HMAC-SHA256, shown once):
                      </div>
                      <code className="block break-all font-mono-meta text-[12px] text-[#e8ecf5]">
                        {newWebhookSecret}
                      </code>
                    </div>
                  )}

                  {showWebhookForm && (
                    <form
                      onSubmit={handleCreateWebhook}
                      className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-3.5 space-y-2.5"
                    >
                      <select
                        aria-label="Integration channel"
                        value={whChannel}
                        onChange={(e) => setWhChannel(e.target.value as IntegrationChannel)}
                        className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[12.5px]"
                      >
                        <option value="slack">Slack Incoming Webhook</option>
                        <option value="discord">Discord Channel Webhook</option>
                        <option value="teams">Microsoft Teams Webhook</option>
                        <option value="linear">Linear Webhook / Task Trigger</option>
                        <option value="webhook">Custom JSON Webhook (HMAC-SHA256)</option>
                      </select>
                      <input
                        type="text"
                        value={whLabel}
                        onChange={(e) => setWhLabel(e.target.value)}
                        placeholder="Label (e.g. #website-alerts)"
                        className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[12.5px]"
                      />
                      <input
                        type="url"
                        required
                        value={whUrl}
                        onChange={(e) => setWhUrl(e.target.value)}
                        placeholder="https://hooks.example.com/sitescope"
                        className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[12.5px]"
                      />
                      <div className="flex flex-wrap gap-2 text-[11px] font-mono-meta">
                        {(["audit.completed", "audit.failed", "audit.regression"] as const).map((ev) => {
                          const checked = whEvents.includes(ev);
                          return (
                            <label key={ev} className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setWhEvents((prev) =>
                                    checked ? prev.filter((x) => x !== ev) : [...prev, ev]
                                  )
                                }
                              />
                              <span>{ev}</span>
                            </label>
                          );
                        })}
                      </div>
                      <button
                        type="submit"
                        disabled={whBusy}
                        className="w-full rounded-full bg-[#141b33] text-[#f5d565] py-2 text-[12px] font-medium cursor-pointer disabled:opacity-60"
                      >
                        {whBusy ? "Saving…" : "Save SSRF-safe webhook"}
                      </button>
                    </form>
                  )}

                  {webhooks.map((w) => (
                    <div
                      key={w.id}
                      className="rounded-[10px] border border-[#d4d8e4] bg-[#fffefa] px-3.5 py-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="font-medium text-[#141b33] truncate">
                          {w.label}{" "}
                          <span className="font-mono-meta text-[10px] text-[#4a5572]">
                            ({w.enabled ? "active" : "paused"})
                          </span>
                        </span>
                        <div className="flex items-center gap-2 font-mono-meta text-[11px] shrink-0">
                          <button
                            type="button"
                            disabled={whBusy}
                            onClick={() => void handleWebhookAction(w.id, "test")}
                            className="text-[#394982] hover:underline cursor-pointer"
                          >
                            Test ping
                          </button>
                          <button
                            type="button"
                            disabled={whBusy}
                            onClick={() => void handleWebhookAction(w.id, "toggle")}
                            className="text-[#4a5572] hover:underline cursor-pointer"
                          >
                            {w.enabled ? "Pause" : "Resume"}
                          </button>
                          <button
                            type="button"
                            disabled={whBusy}
                            onClick={() => void handleWebhookAction(w.id, "delete")}
                            className="text-[#963c29] hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                      <div className="font-mono-meta text-[10.5px] text-[#4a5572] truncate">
                        {w.targetUrl} · {w.events.join(", ")}
                        {w.lastStatus !== undefined ? ` · Last HTTP ${w.lastStatus ?? "ERR"}` : ""}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-7 min-w-0">
                <form
                  ref={reviewFormRef}
                  onSubmit={submitMode === "batch" ? handleBatchSubmit : handleReviewSubmit}
                  className="scroll-mt-16 rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-5 sm:p-9 space-y-6 shadow-xs min-w-0 overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#e5e8f1]">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-eyebrow text-[#394982]">
                        {initialRereviewSlug
                          ? "FOLLOW-UP RE-REVIEW"
                          : submitMode === "batch"
                            ? "NEW BATCH AUDIT"
                            : "NEW SITE AUDIT"}
                      </span>
                      {!initialRereviewSlug && (
                        <div className="inline-flex rounded-full border border-[#cbd0de] bg-[#eef1f8] p-0.5 text-[11.5px]">
                          <button
                            type="button"
                            onClick={() => setSubmitMode("single")}
                            className={`rounded-full px-3 py-0.5 cursor-pointer ${
                              submitMode === "single"
                                ? "bg-[#141b33] text-[#f5d565] font-medium"
                                : "text-[#4a5572]"
                            }`}
                          >
                            Single URL
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubmitMode("batch")}
                            className={`rounded-full px-3 py-0.5 cursor-pointer ${
                              submitMode === "batch"
                                ? "bg-[#141b33] text-[#f5d565] font-medium"
                                : "text-[#4a5572]"
                            }`}
                          >
                            Batch (up to 5)
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5">
                      {(submitting || Boolean(activeJob)) && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e6beb7] bg-[#fce8e6] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#963c29]">
                          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Inputs locked</span>
                        </span>
                      )}
                      <span className="rounded-full border border-[#cbd0de] bg-[#eef1f8] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#394982]">
                        {isAdmin
                          ? "Admin · ∞ reviews"
                          : `${requests.filter((r) => r.status !== "Declined").length}/${MAX_SITE_REVIEWS_PER_USER} reviews`}
                      </span>
                      <span className="font-mono-meta text-[12px] text-[#4a5572]">
                        Signed in as {userEmail}
                      </span>
                    </div>
                  </div>

                  {!isAdmin &&
                    requests.filter((r) => r.status !== "Declined").length >=
                      MAX_SITE_REVIEWS_PER_USER && (
                      <div
                        role="status"
                        className="rounded-[10px] border border-[#f0c78a] bg-[#fef4d6] px-4 py-3 text-[13px] text-[#78530b]"
                      >
                        Free account limit reached ({MAX_SITE_REVIEWS_PER_USER}/{MAX_SITE_REVIEWS_PER_USER} site reviews). Delete an older review under <strong>Your reviews</strong> on the left to free a slot.
                      </div>
                    )}

                  {formError && (
                    <div
                      role="alert"
                      className="rounded-[10px] border border-[#963c29]/30 bg-[#963c29]/5 px-4 py-3 text-[14px] text-[#963c29]"
                    >
                      {formError}
                    </div>
                  )}

                  {monitorNotice && (
                    <div
                      role="status"
                      className="rounded-[10px] border border-[#b7dccd] bg-[#e3f2ec] px-4 py-2.5 text-[13px] text-[#245c4b]"
                    >
                      {monitorNotice}
                    </div>
                  )}

                  {submitMode === "batch" ? (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="batch-title"
                          className="block font-eyebrow text-[#394982]"
                        >
                          Batch Project / Title
                        </label>
                        <input
                          id="batch-title"
                          type="text"
                          value={batchTitle}
                          onChange={(e) => setBatchTitle(e.target.value)}
                          placeholder="e.g. Client Websites · Q1 Audit"
                          className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-2.5 text-[14px]"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="batch-urls"
                          className="block font-eyebrow text-[#394982]"
                        >
                          Website URLs (1 per line, max 5)
                        </label>
                        <textarea
                          id="batch-urls"
                          required
                          rows={5}
                          value={batchUrlsText}
                          onChange={(e) => setBatchUrlsText(e.target.value)}
                          placeholder={"https://client-one.com\nhttps://client-two.com\nhttps://client-three.com"}
                          className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 font-mono-meta text-[13px]"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <label
                            htmlFor="batch-cat"
                            className="block font-eyebrow text-[#394982]"
                          >
                            Site Type
                          </label>
                          <select
                            id="batch-cat"
                            value={siteCategory}
                            onChange={(e) => setSiteCategory(e.target.value as SiteCategory)}
                            className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2.5 text-[13.5px]"
                          >
                            {CATEGORIES.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label
                            htmlFor="batch-depth"
                            className="block font-eyebrow text-[#394982]"
                          >
                            Queue Lane / Depth
                          </label>
                          <select
                            id="batch-depth"
                            value={auditDepth}
                            onChange={(e) =>
                              setAuditDepth(e.target.value === "full" ? "full" : "standard")
                            }
                            className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2.5 text-[13.5px]"
                          >
                            <option value="standard">Quick Focus Scan (Fast lane)</option>
                            <option value="full">A–Z Full Audit (All apps &amp; buttons)</option>
                          </select>
                        </div>
                      </div>
                      {initialProjects.length > 0 && (
                        <div className="space-y-1.5">
                          <label
                            htmlFor="batch-project"
                            className="block font-eyebrow text-[#394982]"
                          >
                            Assign to Audit Project (Optional)
                          </label>
                          <select
                            id="batch-project"
                            value={selectedProjectId}
                            onChange={(e) => setSelectedProjectId(e.target.value)}
                            className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2.5 text-[13.5px]"
                          >
                            <option value="">No project selected</option>
                            {initialProjects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div className="pt-2">
                        <button
                          type="submit"
                          disabled={batchSubmitting}
                          className="btn-interactive w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#141b33] px-7 py-3.5 text-[15px] font-medium text-[#f5d565] hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-70"
                        >
                          {batchSubmitting && <ButtonSpinner className="w-4 h-4 text-[#f5d565]" />}
                          <span>{batchSubmitting ? "Queuing Batch…" : "Launch Batch Audit →"}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                  <fieldset
                    disabled={submitting || Boolean(activeJob)}
                    aria-busy={submitting || Boolean(activeJob)}
                    className={
                      submitting || Boolean(activeJob)
                        ? "space-y-6 opacity-75 audit-form-locked transition-opacity"
                        : "space-y-6"
                    }
                  >

                  <div className="space-y-2 rounded-[12px] border border-[#cbd0de] bg-[#faf9f4] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-eyebrow text-[#394982]">
                        ONE-CLICK AUDIT RECIPES
                      </span>
                      <Link
                        href="/fleet?tab=recipes"
                        className="font-mono-meta text-[11px] text-[#394982] underline underline-offset-4"
                      >
                        Browse &amp; create recipes ↗
                      </Link>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {recipesCatalog.slice(0, 8).map((rec) => {
                        const active = activeRecipeId === rec.id;
                        return (
                          <button
                            key={rec.id}
                            type="button"
                            onClick={() => applyAuditRecipeConfig(rec)}
                            title={rec.description}
                            className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border cursor-pointer transition-colors ${
                              active
                                ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                                : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                            }`}
                          >
                            {rec.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="site-url"
                        className="block font-eyebrow text-[#394982]"
                      >
                        Website URL
                      </label>
                      <button
                        type="button"
                        onClick={() => void verifyInputLink(url)}
                        disabled={!url.trim() || linkCheck.status === "checking"}
                        className="font-mono-meta text-[11px] text-[#394982] hover:text-[#141b33] underline underline-offset-4 cursor-pointer disabled:opacity-40"
                      >
                        {linkCheck.status === "checking" ? "Checking link…" : "Verify link"}
                      </button>
                    </div>
                    <input
                      id="site-url"
                      name="url"
                      type="text"
                      required
                      maxLength={500}
                      value={url}
                      onChange={(e) => {
                        setUrl(e.target.value);
                        if (linkCheck.status !== "idle") setLinkCheck({ status: "idle" });
                      }}
                      onBlur={() => {
                        if (url.trim().length >= 4 && url.includes(".")) {
                          void verifyInputLink(url);
                        }
                      }}
                      placeholder="https://your-site.com"
                      className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                    />
                    <div className="min-h-[20px]">
                      {linkCheck.status === "checking" && (
                        <p className="font-mono-meta text-[11px] text-[#394982] flex items-center gap-1.5">
                          <ButtonSpinner className="w-3 h-3" />
                          <span>Checking if link is live and reachable…</span>
                        </p>
                      )}
                      {linkCheck.status === "valid" && (
                        <p className="font-mono-meta text-[11px] text-[#245c4b]">
                          {linkCheck.message}
                        </p>
                      )}
                      {linkCheck.status === "invalid" && (
                        <p role="alert" className="font-mono-meta text-[11px] text-[#963c29]">
                          ⚠ {linkCheck.message}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                      <span className="font-mono-meta uppercase text-[#6d7690] mr-0.5">
                        Quick test:
                      </span>
                      {[
                        { label: "sparkcloud.studio", url: "https://sparkcloud.studio/", cat: "landing" as const },
                        { label: "linear.app", url: "https://linear.app/", cat: "saas" as const },
                        { label: "stripe.com", url: "https://stripe.com/", cat: "saas" as const },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setUrl(preset.url);
                            setSiteCategory(preset.cat);
                            setLinkCheck({ status: "idle" });
                          }}
                          className="rounded-full border border-[#d4d8e4] bg-[#faf9f4] px-2.5 py-0.5 font-mono-meta text-[#394982] hover:border-[#141b33] hover:bg-[#eef1f8] transition-colors cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="block font-eyebrow text-[#394982]">
                      Site type
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {CATEGORIES.map((cat) => {
                        const active = siteCategory === cat.value;
                        return (
                          <button
                            key={cat.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSiteCategory(cat.value)}
                            className={`rounded-full px-4 py-1.5 text-[13px] font-medium border transition-colors cursor-pointer ${
                              active
                                ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                                : "bg-[#faf9f4] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                            }`}
                          >
                            {cat.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className="block font-eyebrow text-[#394982]">
                      Review bar / experience level
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {REVIEW_LEVELS.map((lvl) => {
                        const active = reviewLevel === lvl.value;
                        return (
                          <button
                            key={lvl.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setReviewLevel(lvl.value)}
                            className={`rounded-full px-4 py-1.5 text-[13px] font-medium border transition-colors cursor-pointer ${
                              active
                                ? "bg-[#394982] text-[#faf9f4] border-[#394982]"
                                : "bg-[#faf9f4] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                            }`}
                          >
                            {lvl.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="font-mono-meta text-[11px] text-[#4a5572]">
                      {REVIEW_LEVELS.find((l) => l.value === reviewLevel)?.hint}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <span className="block font-eyebrow text-[#394982]">
                      Audit coverage depth
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        aria-pressed={auditDepth === "full"}
                        onClick={() => setAuditDepth("full")}
                        className={`btn-interactive rounded-full px-4 py-1.5 text-[13px] font-medium border cursor-pointer ${
                          auditDepth === "full"
                            ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                            : "bg-[#faf9f4] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                        }`}
                      >
                        {auditDepth === "full"
                          ? "A–Z Full Audit (All apps, tabs & buttons) ✓"
                          : "A–Z Full Audit (All apps, tabs & buttons)"}
                      </button>
                      <button
                        type="button"
                        aria-pressed={auditDepth === "standard"}
                        onClick={() => setAuditDepth("standard")}
                        className={`btn-interactive rounded-full px-4 py-1.5 text-[13px] font-medium border cursor-pointer ${
                          auditDepth === "standard"
                            ? "bg-[#141b33] text-[#faf9f4] border-[#141b33]"
                            : "bg-[#faf9f4] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                        }`}
                      >
                        Quick focus scan
                      </button>
                    </div>
                    <p className="font-mono-meta text-[11px] text-[#4a5572]">
                      {auditDepth === "full"
                        ? "Clicks through visible apps, dock icons, sidebar tabs, project folders, and buttons A–Z to verify responsiveness and unlock hidden content."
                        : "Tests up to 10 key interactive controls for a faster overview."}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="target-role"
                      className="block font-eyebrow text-[#394982]"
                    >
                      Target role or audience
                    </label>
                    <input
                      id="target-role"
                      name="role"
                      type="text"
                      maxLength={80}
                      value={targetRole}
                      onChange={(e) => setTargetRole(e.target.value)}
                      placeholder="e.g. Product designer, Hiring manager, or B2B teams"
                      className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                    />
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="focus-question"
                      className="block font-eyebrow text-[#394982]"
                    >
                      What should we focus on? (Optional)
                    </label>
                    <textarea
                      id="focus-question"
                      name="focus"
                      rows={4}
                      maxLength={500}
                      value={focusQuestion}
                      onChange={(e) => setFocusQuestion(e.target.value)}
                      placeholder="Is my contribution clear in the first case study? Does the pricing section make sense?"
                      className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                    />
                  </div>
                  {initialProjects.length > 0 && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="single-project-select"
                        className="block font-eyebrow text-[#394982]"
                      >
                        Audit Project Collection (Optional)
                      </label>
                      <select
                        id="single-project-select"
                        value={selectedProjectId}
                        onChange={(e) => setSelectedProjectId(e.target.value)}
                        className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2.5 text-[13.5px]"
                      >
                        <option value="">Standalone review (no project)</option>
                        {initialProjects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Optional Post-Login Session Audit */}
                  <div className="rounded-[12px] border border-[#cbd0de] bg-[#faf9f4] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-eyebrow text-[#394982]">
                          OPTIONAL · AUDIT A LOGGED-IN PAGE
                        </span>
                        <p className="text-[12px] text-[#4a5572]">
                          Sign in to dashboards or protected member pages before auditing. Credentials stay in RAM only.
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-expanded={useAuthAudit}
                        onClick={() => setUseAuthAudit((v) => !v)}
                        className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium border cursor-pointer transition-colors ${
                          useAuthAudit
                            ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                            : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                        }`}
                      >
                        {useAuthAudit ? "Post-login enabled ✓" : "+ Add login session"}
                      </button>
                    </div>

                    {useAuthAudit && (
                      <div className="space-y-3 pt-2 border-t border-[#e5e8f1]">
                        <div className="grid grid-cols-3 rounded-full bg-[#eef1f8] p-1 text-[11px] sm:text-[12px] font-medium">
                          {(
                            [
                              { key: "form", label: "Test Account" },
                              { key: "cookie", label: "Cookie" },
                              { key: "bearer", label: "Bearer" },
                            ] as const
                          ).map((m) => (
                            <button
                              key={m.key}
                              type="button"
                              onClick={() => setAuthAuditMode(m.key)}
                              className={`rounded-full px-1.5 py-1.5 cursor-pointer transition-colors truncate ${
                                authAuditMode === m.key
                                  ? "bg-[#141b33] text-[#f5d565]"
                                  : "text-[#4a5572] hover:text-[#141b33]"
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>

                        {authAuditMode === "form" ? (
                          <div className="space-y-2.5">
                            <input
                              type="text"
                              value={authLoginUrl}
                              onChange={(e) => setAuthLoginUrl(e.target.value)}
                              placeholder="Login page URL (leave empty to log in on target URL)"
                              className="w-full rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[13px]"
                            />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <input
                                type="text"
                                value={authLoginEmail}
                                onChange={(e) => setAuthLoginEmail(e.target.value)}
                                placeholder="Test email / username"
                                className="rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[13px]"
                              />
                              <input
                                type="password"
                                value={authLoginPassword}
                                onChange={(e) => setAuthLoginPassword(e.target.value)}
                                placeholder="Test password (not saved)"
                                className="rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[13px]"
                              />
                            </div>
                            <p className="text-[11px] text-[#6d7894]">
                              Supports single-step &amp; 2-step email/password forms. Sites requiring OTP/MFA or CAPTCHA should use Session Cookie or Bearer Token instead.
                            </p>
                          </div>
                        ) : authAuditMode === "cookie" ? (
                          <textarea
                            rows={2}
                            value={authCookieHeader}
                            onChange={(e) => setAuthCookieHeader(e.target.value)}
                            placeholder="Paste session Cookie header (e.g. next-auth.session-token=abc123; theme=dark)"
                            className="w-full rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 font-mono-meta text-[12px]"
                          />
                        ) : (
                          <input
                            type="text"
                            value={authBearerToken}
                            onChange={(e) => setAuthBearerToken(e.target.value)}
                            placeholder="Paste Bearer JWT token (scoped strictly to target origin)"
                            className="w-full rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 font-mono-meta text-[12px]"
                          />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Optional Résumé / CV & 2026 AI Skills Benchmark */}
                  <div className="rounded-[12px] border border-[#cbd0de] bg-[#faf9f4] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-eyebrow text-[#394982]">
                          RÉSUMÉ &amp; 2026 AI SKILLS BENCHMARK (AUTO-DETECTS PDF / SITE LINKS)
                        </span>
                        <p className="text-[12px] text-[#4a5572]">
                          Automatically reads any linked PDF, /resume page, or modal on the site and compares skills against ongoing 2026 skills &amp; AI usage.
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-expanded={useResumeBenchmark}
                        onClick={() => setUseResumeBenchmark((v) => !v)}
                        className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium border cursor-pointer transition-colors ${
                          useResumeBenchmark
                            ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                            : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                        }`}
                      >
                        {useResumeBenchmark ? "Custom Résumé added ✓" : "+ Provide Résumé PDF / text"}
                      </button>
                    </div>

                    {useResumeBenchmark && (
                      <div className="space-y-3 pt-2 border-t border-[#e5e8f1]">
                        {/* Upload PDF / TXT / MD dropzone */}
                        <div
                          onDragOver={(e) => {
                            e.preventDefault();
                            setResumeDragOver(true);
                          }}
                          onDragLeave={() => setResumeDragOver(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setResumeDragOver(false);
                            const dropped = e.dataTransfer.files?.[0];
                            void handleResumeFileSelect(dropped);
                          }}
                          className={`rounded-[10px] border border-dashed px-4 py-3.5 transition-colors ${
                            resumeDragOver
                              ? "border-[#141b33] bg-[#eef1f8]"
                              : "border-[#b9c3dc] bg-[#fffefa]"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#eef1f8] text-[#394982] shrink-0">
                                {resumeUploading ? (
                                  <ButtonSpinner className="w-4 h-4" />
                                ) : resumeFileName ? (
                                  <FileText className="w-4 h-4 text-[#245c4b]" aria-hidden="true" />
                                ) : (
                                  <Upload className="w-4 h-4" aria-hidden="true" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="text-[13px] font-medium text-[#141b33] truncate">
                                  {resumeUploading
                                    ? "Extracting text from uploaded file…"
                                    : resumeFileName || "Upload Résumé file (PDF, DOCX, TXT, MD, or PNG/JPG)"}
                                </div>
                                <div className="text-[11px] text-[#6d7894]">
                                  Drag &amp; drop here or choose a file (max 4.5 MB · auto-checks if it matches your portfolio)
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {resumeFileName && !resumeUploading && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResumeFileName(null);
                                    setResumeTextInput("");
                                    setResumeUploadError(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-full border border-[#e6beb7] bg-[#fce8e6] px-2.5 py-1 text-[11px] text-[#963c29] cursor-pointer"
                                >
                                  <X className="w-3 h-3" aria-hidden="true" />
                                  <span>Clear</span>
                                </button>
                              )}
                              <label className="btn-interactive inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d] cursor-pointer">
                                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{resumeFileName ? "Replace file" : "Choose file"}</span>
                                <input
                                  type="file"
                                  accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,image/png,image/jpeg,image/webp"
                                  disabled={resumeUploading}
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    e.target.value = "";
                                    void handleResumeFileSelect(f);
                                  }}
                                  className="sr-only"
                                />
                              </label>
                            </div>
                          </div>

                          {resumeUploadError && (
                            <p className="mt-2 text-[12px] text-[#963c29]" role="alert">
                              {resumeUploadError}
                            </p>
                          )}
                        </div>

                        <input
                          type="text"
                          value={resumeUrlInput}
                          onChange={(e) => setResumeUrlInput(e.target.value)}
                          placeholder="Or paste direct Résumé PDF / Google Drive / /resume URL"
                          className="w-full rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[13px]"
                        />
                        <textarea
                          rows={3}
                          value={resumeTextInput}
                          onChange={(e) => setResumeTextInput(e.target.value)}
                          placeholder="Or paste Résumé skills, experience & projects text directly (optional)"
                          className="w-full rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[13px]"
                        />
                        <div className="space-y-1.5 pt-2 border-t border-[#e5e8f1]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label
                              htmlFor="job-description-input"
                              className="font-mono-meta text-[11px] uppercase text-[#394982]"
                            >
                              Target Job Description (Required for ATS Score)
                            </label>
                            <span className="font-mono-meta text-[10px] text-[#4a5572]">
                              No ATS score without JD · Checks downloaded PDF only
                            </span>
                          </div>
                          <textarea
                            id="job-description-input"
                            rows={3}
                            value={jobDescriptionInput}
                            onChange={(e) => setJobDescriptionInput(e.target.value)}
                            placeholder="Paste a real Job Description here to compute an ATS match score strictly against your downloadable PDF résumé (leave blank to skip ATS scoring)..."
                            className="w-full rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[13px]"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Optional Custom Test Scenarios */}
                  <div className="rounded-[12px] border border-[#cbd0de] bg-[#faf9f4] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-eyebrow text-[#394982]">
                          CUSTOM TEST SCENARIOS (OPTIONAL · UP TO 5 STEPS)
                        </span>
                        <p className="text-[12px] text-[#4a5572]">
                          Define click, fill, navigate, or text assertions for Chromium to verify end-to-end.
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-expanded={useCustomScenarios}
                        onClick={() => setUseCustomScenarios((v) => !v)}
                        className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium border cursor-pointer transition-colors ${
                          useCustomScenarios
                            ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                            : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                        }`}
                      >
                        {useCustomScenarios ? "Scenario active ✓" : "+ Add test steps"}
                      </button>
                    </div>

                    {useCustomScenarios && (
                      <div className="space-y-3 pt-2 border-t border-[#e5e8f1]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                            Presets:
                          </span>
                          {SCENARIO_PRESETS.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => {
                                setScenarioName(preset.scenario.name);
                                setScenarioSteps(preset.scenario.steps);
                              }}
                              className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1 font-mono-meta text-[11px] text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>

                        <input
                          type="text"
                          value={scenarioName}
                          onChange={(e) => setScenarioName(e.target.value)}
                          placeholder="Scenario title (e.g. Pricing & Sign-up Flow)"
                          className="w-full rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[13px]"
                        />

                        <div className="space-y-2">
                          {scenarioSteps.map((st, stIdx) => (
                            <div
                              key={stIdx}
                              className="flex flex-wrap sm:flex-nowrap items-center gap-2"
                            >
                              <select
                                aria-label={`Step ${stIdx + 1} action`}
                                value={st.action}
                                onChange={(e) => {
                                  const nextAction = e.target.value as CustomTestStepInput["action"];
                                  setScenarioSteps((prev) =>
                                    prev.map((item, idx) =>
                                      idx === stIdx ? { ...item, action: nextAction } : item
                                    )
                                  );
                                }}
                                className="rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-2.5 py-1.5 text-[12px] text-[#141b33]"
                              >
                                <option value="click">Click</option>
                                <option value="fill">Fill input</option>
                                <option value="verify_text">Verify text</option>
                                <option value="navigate">Navigate path</option>
                              </select>

                              <input
                                type="text"
                                value={st.target}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setScenarioSteps((prev) =>
                                    prev.map((item, idx) =>
                                      idx === stIdx ? { ...item, target: val } : item
                                    )
                                  );
                                }}
                                placeholder={
                                  st.action === "verify_text"
                                    ? "Expected visible text..."
                                    : st.action === "navigate"
                                      ? "/pricing"
                                      : "Button text, label, or CSS selector..."
                                }
                                className="flex-1 min-w-[140px] rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-1.5 text-[12.5px]"
                              />

                              {st.action === "fill" && (
                                <input
                                  type="text"
                                  value={st.value || ""}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setScenarioSteps((prev) =>
                                      prev.map((item, idx) =>
                                        idx === stIdx ? { ...item, value: val } : item
                                      )
                                    );
                                  }}
                                  placeholder="Value to type..."
                                  className="w-36 rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-2.5 py-1.5 text-[12.5px]"
                                />
                              )}

                              {scenarioSteps.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setScenarioSteps((prev) =>
                                      prev.filter((_, idx) => idx !== stIdx)
                                    )
                                  }
                                  className="rounded-full border border-[#e6beb7] px-2 py-1 font-mono-meta text-[10px] text-[#963c29] hover:bg-[#fce8e6] cursor-pointer"
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          ))}
                        </div>

                        {scenarioSteps.length < 5 && (
                          <button
                            type="button"
                            onClick={() =>
                              setScenarioSteps((prev) => [
                                ...prev,
                                { action: "verify_text", target: "" },
                              ])
                            }
                            className="font-mono-meta text-[11px] text-[#394982] hover:underline cursor-pointer"
                          >
                            + Add another step ({scenarioSteps.length}/5)
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Safe Audit Mode & Domain Ownership Verification */}
                  <div className="rounded-[12px] border border-[#cbd0de] bg-[#faf9f4] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-eyebrow text-[#394982]">
                          AUDIT PERMISSIONS &amp; SAFE MODES
                        </span>
                        <p className="text-[12px] text-[#4a5572]">
                          Control whether Chromium stays read-only, runs safe clicks, or uses Verified Owner privileges.
                        </p>
                      </div>
                      {verifiedDomains.length > 0 && (
                        <span className="rounded-full bg-[#e3f2ec] px-2.5 py-0.5 font-mono-meta text-[10.5px] text-[#245c4b]">
                          {verifiedDomains.length} verified domain(s)
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          { id: "readonly", label: "Public Read-Only", desc: "Layout & links only · zero clicks" },
                          { id: "interactive", label: "Interactive (Default)", desc: "Controlled clicks · blocks destructive forms" },
                          { id: "verified_owner", label: "Verified Owner", desc: "DNS / .well-known proven staging" },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setAuditMode(m.id)}
                          className={`rounded-[10px] border p-2.5 text-left cursor-pointer transition-colors ${
                            auditMode === m.id
                              ? "border-[#141b33] bg-[#141b33] text-[#faf9f4]"
                              : "border-[#cbd0de] bg-[#fffefa] text-[#141b33] hover:bg-[#eef1f8]"
                          }`}
                        >
                          <div className="text-[12.5px] font-semibold">{m.label}</div>
                          <div
                            className={`text-[11px] ${
                              auditMode === m.id ? "text-[#cad2e6]" : "text-[#4a5572]"
                            }`}
                          >
                            {m.desc}
                          </div>
                        </button>
                      ))}
                    </div>

                    {auditMode === "verified_owner" && (
                      <div className="rounded-[10px] border border-[#dce1ee] bg-[#fffefa] p-3 space-y-2.5 text-[12px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono-meta text-[10.5px] uppercase text-[#394982] font-semibold">
                            Domain Ownership Verification
                          </span>
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label="Ownership verification method"
                              value={verifyMethod}
                              onChange={(e) =>
                                setVerifyMethod(e.target.value as "dns_txt" | "well_known")
                              }
                              className="rounded-[6px] border border-[#cbd0de] bg-[#faf9f4] px-2 py-1 text-[11px]"
                            >
                              <option value="dns_txt">DNS TXT record</option>
                              <option value="well_known">.well-known file</option>
                            </select>
                            <button
                              type="button"
                              disabled={verifyBusy}
                              onClick={() => void handleVerifyDomainOwnership()}
                              className="rounded-full bg-[#394982] text-[#faf9f4] px-3 py-1 font-mono-meta text-[11px] cursor-pointer disabled:opacity-60"
                            >
                              {verifyBusy ? "Checking..." : "Verify Domain"}
                            </button>
                          </div>
                        </div>
                        {verifyStatus && (
                          <div
                            className={`rounded-[8px] px-3 py-2 text-[11.5px] space-y-1 ${
                              verifyStatus.verified
                                ? "bg-[#e3f2ec] text-[#245c4b]"
                                : "bg-[#fef4d6] text-[#8a5612]"
                            }`}
                          >
                            <p>{verifyStatus.detail}</p>
                            {verifyStatus.token && !verifyStatus.verified && (
                              <code className="block font-mono-meta text-[11px] text-[#141b33] break-all">
                                {verifyMethod === "dns_txt"
                                  ? `Add TXT record on ${verifyStatus.host}: ${verifyStatus.token}`
                                  : `Serve plain text at https://${verifyStatus.host}/.well-known/sitescope-verify.txt containing: ${verifyStatus.token}`}
                              </code>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Website Environment Simulator */}
                  <div className="rounded-[12px] border border-[#cbd0de] bg-[#faf9f4] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-eyebrow text-[#394982]">
                          ENVIRONMENT SIMULATOR (200% ZOOM · SLOW 4G · DARK · LOCALE)
                        </span>
                        <p className="text-[12px] text-[#4a5572]">
                          Emulate real-world device, network, zoom, or regional conditions in Chromium.
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-expanded={useEnvSimulator}
                        onClick={() => setUseEnvSimulator((v) => !v)}
                        className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium border cursor-pointer transition-colors ${
                          useEnvSimulator
                            ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                            : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                        }`}
                      >
                        {useEnvSimulator ? "Simulator active ✓" : "+ Configure conditions"}
                      </button>
                    </div>

                    {useEnvSimulator && (
                      <div className="space-y-3 pt-2 border-t border-[#e5e8f1]">
                        <div className="flex flex-wrap gap-2">
                          {(
                            [
                              { key: "slow4g", label: "Slow 4G (160ms)" },
                              { key: "zoom200", label: "200% Browser Zoom" },
                              { key: "darkMode", label: "Dark Mode" },
                              { key: "reducedMotion", label: "Reduced Motion" },
                              { key: "tabletViewport", label: "Tablet (768×1024)" },
                            ] as const
                          ).map((opt) => {
                            const active = Boolean(simOptions[opt.key]);
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() =>
                                  setSimOptions((prev) => ({ ...prev, [opt.key]: !prev[opt.key] }))
                                }
                                className={`rounded-full px-3 py-1 text-[12px] border cursor-pointer ${
                                  active
                                    ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                                    : "bg-[#fffefa] text-[#141b33] border-[#cbd0de]"
                                }`}
                              >
                                {active ? "✓ " : ""}{opt.label}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-2 text-[12px]">
                          <label htmlFor="sim-locale" className="font-mono-meta text-[11px] uppercase text-[#4a5572]">
                            Browser Locale:
                          </label>
                          <select
                            id="sim-locale"
                            value={simOptions.locale || "en-US"}
                            onChange={(e) =>
                              setSimOptions((prev) => ({ ...prev, locale: e.target.value }))
                            }
                            className="rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-2.5 py-1 text-[12px]"
                          >
                            <option value="en-US">en-US (English US)</option>
                            <option value="hi-IN">hi-IN (Hindi)</option>
                            <option value="ar-SA">ar-SA (Arabic RTL)</option>
                            <option value="es-ES">es-ES (Spanish)</option>
                            <option value="fr-FR">fr-FR (French)</option>
                            <option value="de-DE">de-DE (German)</option>
                            <option value="ja-JP">ja-JP (Japanese)</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 flex flex-wrap items-center justify-between gap-4 border-t border-[#e5e8f1]">
                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      <select
                        aria-label="Monitor cadence"
                        value={monitorFreq}
                        onChange={(e) =>
                          setMonitorFreq(e.target.value as "daily" | "weekly")
                        }
                        className="rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2 text-[12px] text-[#141b33]"
                      >
                        <option value="weekly">Weekly monitor</option>
                        <option value="daily">Daily monitor</option>
                      </select>
                      <button
                        type="button"
                        disabled={monitorBusy}
                        onClick={() => void handleAddMonitor()}
                        title="Save this URL to run automated regression checks"
                        className="btn-interactive inline-flex items-center gap-1.5 rounded-full border border-[#141b33] bg-[#eef1f8] px-4 py-2 text-[13px] font-medium text-[#141b33] hover:bg-[#dfe6f5] cursor-pointer disabled:opacity-60"
                      >
                        {monitorBusy && <ButtonSpinner className="w-3.5 h-3.5" />}
                        <span>{monitorBusy ? "Saving..." : "+ Watch URL"}</span>
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={submitting || Boolean(activeJob)}
                      className="btn-interactive w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-full bg-[#141b33] px-7 py-3.5 text-[15px] font-medium text-[#faf9f4] hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-80 disabled:cursor-not-allowed"
                    >
                      {(submitting || activeJob) && (
                        <>
                          <ButtonSpinner className="w-4 h-4 text-[#f5d565]" />
                          <Ban className="w-3.5 h-3.5 text-[#e36d43]" aria-hidden="true" />
                        </>
                      )}
                      <span>
                        {submitting || activeJob
                          ? "Analyzing live site..."
                          : "Submit request"}
                      </span>
                      {!(submitting || activeJob) && (
                        <span className="text-[#f5d565]" aria-hidden="true">
                          →
                        </span>
                      )}
                    </button>
                  </div>
                  </fieldset>
                  )}
                </form>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
