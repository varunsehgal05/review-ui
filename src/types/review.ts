export type SiteCategory = "portfolio" | "saas" | "landing" | "webapp" | "other";

export type ReviewLevel = "beginner" | "intermediate" | "senior" | "flagship";

export interface AuditAuthConfig {
  mode: "cookie" | "bearer" | "form";
  cookieHeader?: string;
  bearerToken?: string;
  loginUrl?: string;
  loginEmail?: string;
  loginPassword?: string;
}

export interface AuthVerificationResult {
  attempted: boolean;
  mode: "cookie" | "bearer" | "form";
  status: "verified" | "uncertain" | "failed";
  message: string;
  finalUrl?: string;
  cookiesApplied?: number;
}

export type ReviewStatus =
  | "New"
  | "Reviewing"
  | "Completed"
  | "Failed"
  | "Declined";

export type GradeLevel = 0 | 1 | 2;

export type AgentModeKey = "raw" | "nojs" | "rendered" | "interactive";

export type ReportVisibility = "private" | "authenticated" | "public";

export type ReportViewMode = "simple" | "developer" | "expert";

export type AuditIssueCategory =
  | "accessibility"
  | "ux"
  | "mobile"
  | "performance"
  | "interactive"
  | "links"
  | "ai-readability"
  | "loading";

export type AuditIssueSeverity = "high" | "medium" | "low";

export interface AuditIssue {
  issueKey: string;
  category: AuditIssueCategory;
  title: string;
  description: string;
  severity: AuditIssueSeverity;
  pageUrl: string;
  viewport?: "desktop" | "mobile" | "both";
  evidence?: {
    selector?: string;
    screenshot?: string;
    metricValue?: string;
  };
  fixSnippet?: string;
}

export type VerificationStatus = "fixed" | "unresolved" | "regression" | "inconclusive";

export interface VerifiedIssueDelta {
  issueKey: string;
  category: AuditIssueCategory;
  title: string;
  severity: AuditIssueSeverity;
  status: VerificationStatus;
  previousDetail?: string;
  currentDetail?: string;
  explanation: string;
  fixSnippet?: string;
}

export interface IssueVerificationSummary {
  previousVersion: number;
  currentVersion: number;
  comparableConditions: boolean;
  conditionNote: string;
  fixedCount: number;
  unresolvedCount: number;
  regressionCount: number;
  inconclusiveCount: number;
  items: VerifiedIssueDelta[];
}

export interface PinPoint {
  number: number;
  x: number; // percentage 0..100
  y: number; // percentage 0..100
  label: string;
  noteIndex?: number;
}

export interface TimelineStep {
  label: string;
  time: string;
  title: string;
  caption: string;
  image: string;
}

export interface DeviceTimeline {
  meta: string;
  defaultIndex: number;
  steps: TimelineStep[];
}

export interface RubricTaskRow {
  task: string;
  desktopGrade: GradeLevel | null;
  desktopNote: string;
  mobileGrade: GradeLevel | null;
  mobileNote: string;
}

export interface DesignNote {
  index: string;
  title: string;
  body: string;
  recommendation: string;
  figureLabel: string;
  image: string;
  pins: PinPoint[];
  resolved?: boolean;
  issueMeta?: IssueManagementMeta;
  rewriteBefore?: string;
  rewriteAfter?: string;
  codeFix?: string;
}

export interface IssueManagementMeta {
  status: "open" | "in_progress" | "resolved";
  priority: "critical" | "high" | "medium" | "low";
  assignee?: string;
  dueDate?: string;
  updatedAt?: string;
}

export interface AgentFact {
  label: string;
  found: boolean;
  evidence?: string;
}

export interface RuntimeHealthMetrics {
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: Array<{ url: string; status: number; resourceType: string }>;
  brokenImages: Array<{ src: string; alt: string }>;
  oversizedImages: Array<{ url: string; kb: number }>;
  totalTransferKb: number;
  requestCount: number;
  throttledMobileLcpMs?: number;
}

export interface AiDiscoverySignals {
  hasLlmsTxt: boolean;
  llmsTxtUrl?: string;
  llmsTxtPreview?: string;
  hasRobotsTxt: boolean;
  blockedAiBots?: string[];
  hasSitemapXml: boolean;
  jsonLdTypes: string[];
  landmarkCount: number;
  headingHierarchyValid: boolean;
  metaRobots?: string;
  semanticTextRatioPct?: number;
  clickableDivCount?: number;
  webAiScore?: number;
}

export interface AgentModeData {
  key: AgentModeKey;
  name: string;
  score: number;
  total: number;
  reasonTitle: string;
  reasonBody: string;
  facts: AgentFact[];
}

export interface PlanTask {
  id: string;
  label: string;
  tag: string;
}

export interface AxeViolationSummary {
  id: string;
  impact: string;
  description: string;
  nodes: number;
}

export interface WebVitalsMetrics {
  ttfbMs: number;
  fcpMs: number;
  lcpMs: number;
  cls: number;
}

export interface SeoOgMetadata {
  title: string;
  description: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  twitterCard: string;
  canonicalUrl: string;
}

export interface UxQualitySignals {
  h1FontSizePx: number;
  bodyFontSizePx: number;
  h1BodyRatio: number;
  visualHeadingPx?: number;
  visualHeadingText?: string;
  visualHeadingRatio?: number;
  hasHeroSubtitle?: boolean;
  heroSubtitleSample?: string;
  aboveFoldCtaCount: number;
  aboveFoldCtaLabels: string[];
  hasLangAttr: boolean;
  hasViewportMeta: boolean;
}

export interface ElementBoundsPct {
  x: number; // 0..100 left %
  y: number; // 0..100 top %
  width: number; // 0..100 width %
  height: number; // 0..100 height %
}

export interface FormAuditCheck {
  label: string;
  fieldCount: number;
  hasLabels: boolean;
  emptySubmitHandled: boolean;
  validationMessage?: string;
  verdict: "good" | "needs_work" | "broken";
}

export interface SubPageAuditItem {
  url: string;
  path: string;
  status: number;
  title: string;
  h1: string;
  buttonsCount: number;
  brokenAnchors: number;
  emptyStateIssue?: string;
}

export interface FunnelPathAudit {
  goal: string;
  stepsCount: number;
  deadEnds: number;
  maxClicksToGoal: number;
  verdict: "smooth" | "moderate_friction" | "high_friction";
  trail: string[];
  summary: string;
}

export interface MobilePinPoint {
  number: number;
  x: number; // 0..100
  y: number; // 0..100
  label: string;
  issue: string;
  fix: string;
  selector?: string;
  severity: "ok" | "warn" | "bad";
}

export interface AtoZElementCheck {
  label: string;
  kind: "app" | "tab" | "button" | "route" | "external";
  outcome: "opened_view" | "switched_state" | "navigated" | "external_tab" | "no_op" | "error";
  detail: string;
  urlAfter?: string;
  responsive: boolean;
  latencyMs?: number;
  textDelta?: number;
  newHeading?: string;
  image?: string;
  imageKey?: string;
  beforeImage?: string;
  beforeImageKey?: string;
  missingA11yLabel?: boolean;
  parentApp?: string;
  boundsPct?: ElementBoundsPct;
  hitboxPx?: { width: number; height: number };
  hoverFeedback?: boolean;
  focusVisible?: boolean;
  selector?: string;
  suggestedFix?: string;
  whatChanged?: string;
  aiInsight?: string;
  uxVerdict?: "great" | "needs_polish" | "broken";
  settleTimeMs?: number;
}

export interface AtoZAuditSummary {
  mode: "standard" | "full_atoz";
  discoveredCount: number;
  testedCount: number;
  workingCount: number;
  noOpCount: number;
  errorCount: number;
  appsTested: number;
  tabsTested: number;
  buttonsTested: number;
  routesTested: number;
  screenshotsCount?: number;
  avgLatencyMs?: number;
  missingA11yLabelsCount?: number;
  nestedSubScreensTested?: number;
  allButtonsInventoryCount?: number;
  smallTouchTargetsCount?: number;
  missingHoverFeedbackCount?: number;
  missingFocusRingCount?: number;
  discoveredAppTextSample?: string;
  formChecks?: FormAuditCheck[];
  subPagesAudited?: SubPageAuditItem[];
  funnelAudit?: FunnelPathAudit;
  mobilePins?: MobilePinPoint[];
  items: AtoZElementCheck[];
}

export interface ResumeSkillComparison {
  skill: string;
  status: "matched" | "missing" | "emerging";
  category: "core" | "ai" | "tooling";
  note: string;
}

export interface AtsParsabilityCheck {
  label: string;
  passed: boolean;
  detail: string;
}

export interface AtsMatchResult {
  hasJobDescription: boolean;
  mode?: "custom_jd" | "auto_benchmark";
  atsScore: number; // 0..100
  verdictLabel: string;
  checkedSource:
    | "site_pdf"
    | "site_page"
    | "site_modal"
    | "user_provided"
    | "portfolio_fallback";
  checkedPdfUrl?: string;
  jobTitleDetected?: string;
  jobDescriptionPreview: string;
  breakdown: {
    keywordMatchPct: number;
    roleSeniorityPct: number;
    atsParsabilityPct: number;
    impactEvidencePct: number;
  };
  matchedKeywords: string[];
  missingRequiredKeywords: string[];
  missingPreferredKeywords: string[];
  parsabilityChecks: AtsParsabilityCheck[];
  tailoringSuggestions: string[];
  analyzedAt: string;
}

export interface LoadingScreenReview {
  detected: boolean;
  durationMs: number;
  postLoaderSettleMs?: number;
  score?: number; // 0..10
  grade?: "A" | "B" | "C" | "D";
  hasSkipOption: boolean;
  skipButtonText?: string;
  stuckBlocked: boolean;
  loadingText?: string;
  verdict: "good" | "needs_work" | "bad";
  badge: string;
  summary: string;
  why: string;
  whatToImprove: string[];
  howToFix: string[];
  screenshot?: string;
  screenshotKey?: string;
}

export interface AuditedProjectInsideAction {
  label: string;
  outcome: "opened_view" | "switched_state" | "navigated" | "external_tab" | "no_op";
  detail: string;
  urlAfter?: string;
  screenshot?: string;
  screenshotKey?: string;
}

export interface AuditedProjectItem {
  title: string;
  sourceContext: string;
  urlOrView: string;
  screenshot?: string;
  screenshotKey?: string;
  score: number; // 0..10
  verdict: "Strong Case Study" | "Solid Overview, Needs Depth" | "Needs Structure & Proof";
  hasProblemStatement: boolean;
  hasRoleOrProcess: boolean;
  hasMetricsOrOutcome: boolean;
  hasVisualProof: boolean;
  hasLiveOrRepoLink: boolean;
  externalLinks: Array<{ label: string; url: string; ok: boolean; status?: number }>;
  insideActionsTested: AuditedProjectInsideAction[];
  summary: string;
  whatWorked: string[];
  whatToImprove: string[];
  howToImprove: string[];
}

export interface ProjectAuditSummary {
  projectsFoundCount: number;
  projectsAuditedCount: number;
  insideScreensAudited: number;
  avgProjectScore: number;
  summary: string;
  projects: AuditedProjectItem[];
}

export interface ResumeIdentityMismatch {
  mismatch: boolean;
  kind: "wrong_person" | "wrong_domain" | "not_a_resume";
  portfolioIdentity: string;
  resumeIdentity: string;
  headline: string;
  reason: string;
  suggestion: string;
}

export interface ResumeReviewData {
  found: boolean;
  source:
    | "site_pdf"
    | "site_page"
    | "site_modal"
    | "user_provided"
    | "portfolio_fallback";
  resumeUrl?: string;
  extractedResumeText?: string;
  inSiteResumeNote?: string;
  identityMismatch?: ResumeIdentityMismatch;
  candidateRole: string;
  experienceLevelLabel: string;
  resumeScore: number;
  aiSkillsScore: number;
  summary: string;
  detectedSkills: string[];
  detectedAiTools: string[];
  skillComparison: ResumeSkillComparison[];
  aiUsageInsights: {
    verdict: string;
    adoptedPractices: string[];
    recommendedAiUpgrades: string[];
  };
  strengths: string[];
  improvements: string[];
  extractedCharCount: number;
  atsReview?: AtsMatchResult;
  sixDimensions?: {
    overall: number;
    atsParsing: number;
    jobMatch: number;
    technicalSkills: number;
    experienceImpact: number;
    projectsEvidence: number;
    presentationReadability: number;
    disclaimer: string;
  };
  parsingDiagnostics?: {
    status: "successful" | "partial" | "needs_review";
    extractableText: boolean;
    contactDetected: boolean;
    educationDetected: boolean;
    experienceDetected: boolean;
    skillsDetected: boolean;
    projectsDetected: boolean;
    warnings: string[];
    extractedPreview: string;
  };
  recruiterReview?: {
    verdict: string;
    roleClarity: string;
    whatWorks: string[];
    whatNeedsImprovement: string[];
    suggestedPriority: string;
    weakBulletsCount: number;
  };
  skillEvidenceMatrix?: Array<{
    skill: string;
    status: "demonstrated" | "mentioned" | "unclear" | "not_found";
    resumeEvidence: string;
    portfolioEvidence: string;
    statusNote: string;
  }>;
  jdStructured?: {
    requiredSkills: string[];
    preferredSkills: string[];
    responsibilities: string[];
    experienceRequirement?: string;
  };
  candidateBullets?: string[];
}

export interface MobileUxMetrics {
  smallTapTargetCount: number;
  totalTapTargets: number;
  smallTextNodes: number;
  horizontalOverflow: boolean;
}

export interface TargetElementBox {
  role: string;
  label: string;
  xPct: number;
  yPct: number;
}

export interface OverallScores {
  desktopScore: number; // 0..10
  mobileScore: number; // 0..10
  aiScore: number; // 0..9
  grade: "A" | "B" | "C" | "D";
}
export interface LinkHealthMetrics {
  totalChecked: number;
  brokenLinks: Array<{
    url: string;
    status: number;
    sourcePath?: string;
    anchorText?: string;
  }>;
  missingAltImages: number;
  totalImages: number;
}

export interface NoteComment {
  id: string;
  reportSlug: string;
  noteIndex: string;
  authorEmail: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export type FeedbackCategory =
  | "bug"
  | "feature"
  | "review_quality"
  | "ux"
  | "general";

export type FeedbackStatus = "new" | "reviewed" | "resolved";

export interface UserFeedbackRecord {
  id: string;
  userEmail: string | null;
  userName: string;
  category: FeedbackCategory;
  rating: number;
  message: string;
  imageUrl?: string;
  pageUrl?: string;
  reportSlug?: string;
  status: FeedbackStatus;
  adminNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledMonitor {
  id: string;
  ownerEmail: string;
  url: string;
  siteCategory: SiteCategory;
  reviewLevel?: ReviewLevel;
  authenticatedVisit?: boolean;
  targetRole: string;
  frequency: "daily" | "weekly";
  enabled: boolean;
  lastRunAt?: string;
  lastReportSlug?: string;
  lastAxeCount?: number;
  lastRegressionAt?: string;
  lastRegressionSummary?: string;
  createdAt: string;
}

export type LeaderboardDomain =
  | "ui-ux"
  | "fullstack"
  | "frontend"
  | "ai-ml"
  | "saas"
  | "mobile"
  | "student"
  | "other";

export interface LeaderboardDomainOption {
  id: LeaderboardDomain;
  label: string;
  shortLabel: string;
  description: string;
}

export interface LeaderboardPointBreakdownItem {
  key: string;
  label: string;
  points: number;
  maxPoints: number;
  reason: string;
}

export interface LeaderboardEntry {
  id: string;
  reportSlug: string;
  ownerEmail: string;
  ownerHandle: string;
  ownerName: string;
  ownerAvatarUrl?: string;
  domain: LeaderboardDomain;
  siteTitle: string;
  siteHost: string;
  targetUrl: string;
  heroImage: string;
  headline: string;
  roleTag: string;
  summaryNote?: string;
  linkedinUrl: string;
  githubUrl?: string;
  xUrl?: string;
  points: number;
  tier: "Flagship" | "Standout" | "Rising" | "Starter";
  breakdown: LeaderboardPointBreakdownItem[];
  grade: "A" | "B" | "C" | "D";
  desktopScore: number;
  mobileScore: number;
  aiScore: number;
  weekKey: string;
  publishedAt: string;
  updatedAt: string;
}

export interface UserSettings {
  language: string;
  density: "cozy" | "compact";
  reportViewMode?: ReportViewMode;
  defaultReviewLevel: ReviewLevel;
  defaultAuditDepth: "standard" | "full";
  defaultDomain: LeaderboardDomain;
  defaultTargetRole: string;
  defaultResumeUrl?: string;
  defaultResumeText?: string;
  emailOnAuditDone: boolean;
  emailOnComment: boolean;
  weeklyLeaderboardReminder: boolean;
}

export interface PublicUserProfile {
  email: string;
  handle: string;
  name: string;
  avatarUrl?: string;
  domain: LeaderboardDomain;
  headline: string;
  bio: string;
  linkedinUrl?: string;
  githubUrl?: string;
  websiteUrl?: string;
  skills: string[];
  followersCount: number;
  followingCount: number;
  totalPoints: number;
  bestPoints: number;
  leaderboardEntriesCount: number;
  reviewsCount: number;
  lastLeaderboardPostAt?: string;
  lastRankDigestAt?: string;
  settings?: UserSettings;
  joinedAt: string;
}

export interface ReportData {
  id: string;
  slug: string;
  isPublicSample?: boolean;
  ownerEmail: string;
  projectId?: string;
  visibility?: ReportVisibility;
  sharedWith?: string[];
  leaderboardDecision?: {
    status: "published" | "declined";
    entryId?: string;
    domain?: LeaderboardDomain;
    decidedAt: string;
  };
  targetUrl: string;
  siteTitle: string;
  siteNameFirst: string;
  siteNameLast: string;
  siteHost: string;
  siteCategory: SiteCategory;
  reviewLevel?: ReviewLevel;
  targetRole: string;
  focusQuestion: string;
  version: number;
  previousReportSlug?: string;
  createdAt: string;
  hero: {
    eyebrow: string;
    lead: string;
    intro: string;
    reviewerNote?: string;
    glance: Array<{
      focus: string;
      human: string;
      ai: string;
    }>;
    heroImage: string;
    fullPageImage?: string;
    pins: PinPoint[];
  };
  arrival: {
    eyebrow: string;
    heading: string;
    summary: string;
    devices: {
      desktop: DeviceTimeline;
      skip: DeviceTimeline;
      mobile: DeviceTimeline;
    };
  };
  review: {
    eyebrow: string;
    heading: string;
    rubricSubtitle: string;
    tasks: RubricTaskRow[];
    keyboardNote: string;
    notesHeading: string;
    notes: DesignNote[];
  };
  agents: {
    eyebrow: string;
    heading: string;
    summary: string;
    defaultMode: AgentModeKey;
    modes: Record<AgentModeKey, AgentModeData>;
    coverageNote: string;
  };
  prompt: {
    eyebrow: string;
    summary: string;
    promptText: string;
  };
  plan: {
    eyebrow: string;
    heading: string;
    subtitle: string;
    tasks: PlanTask[];
  };
  diagnostics: {
    axeDesktopViolations: number;
    axeMobileViolations: number;
    axeSummary: AxeViolationSummary[];
    mobileAxeSummary?: AxeViolationSummary[];
    analysisEngine: "gemini" | "openai" | "heuristic" | "sample";
    llmNote?: string;
    loadTimeMs: number;
    webVitals?: WebVitalsMetrics;
    seoOg?: SeoOgMetadata;
    linkHealth?: LinkHealthMetrics;
    uxSignals?: UxQualitySignals;
    mobileMetrics?: MobileUxMetrics;
    journeyPages?: string[];
    scores?: OverallScores;
    runtimeHealth?: RuntimeHealthMetrics;
    aiDiscovery?: AiDiscoverySignals;
    recommendedLlmsTxt?: string;
    recommendedJsonLd?: string;
    workerOrigin?: "render" | "vercel";
    storageBackend?: "mongodb" | "postgres" | "local";
    auditDurationMs?: number;
    enrichmentStatus?: "enriching" | "complete" | "skipped";
    securityAudit?: SecurityAuditResult;
    lcpAnalysis?: LcpAdvisorResult;
    a11yScorecard?: AccessibilityScorecard;
    benchmarking?: CategoryBenchmarkSummary;
    customScenarioResults?: CustomScenarioResult[];
    environmentManifest?: AuditEnvironmentManifest;
    auditCoverage?: AuditCoverageSummary;
    groupedRootCauses?: GroupedRootCause[];
    changeSnapshot?: WebsiteChangeSnapshot;
    changeDelta?: ChangeDeltaSummary;
    localizationAudit?: LocalizationAuditResult;
    technicalSeoAudit?: TechnicalSeoAuditResult;
    cookiePrivacyAudit?: CookiePrivacyAuditResult;
    iframeBlocked?: boolean;
    iframeBlockReason?: string;
    authenticatedVisit?: boolean;
    authVerification?: AuthVerificationResult;
    aToZAudit?: AtoZAuditSummary;
    resumeReview?: ResumeReviewData;
    loadingScreenReview?: LoadingScreenReview;
    projectReview?: ProjectAuditSummary;
    animationSuggestions?: AnimationSuggestion[];
  };
}

export interface AnimationSuggestion {
  id: string;
  where: string;
  animationType: string;
  trigger: string;
  durationAndEasing: string;
  howItWorks: string;
  whyItHelps: string;
  codeSnippet: string;
  previewEffect: "fade_rise" | "card_lift" | "dock_spring" | "crossfade" | "tactile_press";
}

export type BanScope = "full" | "leaderboard" | "account" | "ip" | "wifi" | "system";

export interface UserBanRecord {
  id: string;
  targetEmail?: string;
  ips: string[];
  wifiSubnets: string[];
  systemFingerprints: string[];
  deviceTokenIds: string[];
  scopes: BanScope[];
  banLeaderboard: boolean;
  reason: string;
  bannedBy: string;
  active: boolean;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserTelemetryRecord {
  email: string;
  name?: string;
  lastIp?: string;
  allIps: string[];
  lastWifiSubnet?: string;
  allWifiSubnets: string[];
  lastSystemFingerprint?: string;
  allSystemFingerprints: string[];
  lastDeviceTokenId?: string;
  allDeviceTokenIds: string[];
  lastUserAgent?: string;
  lastDeviceLabel?: string;
  lastSeenAt: string;
}

export interface ApiKeyRecord {
  id: string;
  prefix: string;
  ownerEmail: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface ReviewRequestRecord {
  id: string;
  ownerEmail: string;
  url: string;
  siteCategory: SiteCategory;
  reviewLevel?: ReviewLevel;
  auditDepth?: "standard" | "full";
  estimatedDurationSec?: number;
  queuePosition?: number;
  queueLane?: "quick" | "full";
  queueBackend?: "bullmq" | "worker-fifo" | "direct";
  dispatchStatus?: "pending" | "queued" | "dispatched" | "direct" | "cancelled";
  batchId?: string;
  projectId?: string;
  cancelledAt?: string;
  completionEmailSentAt?: string;
  resumeUrl?: string;
  authenticatedVisit?: boolean;
  auditMode?: AuditMode;
  simulationOptions?: AuditSimulationOptions;
  customScenarios?: CustomTestScenarioInput[];
  targetRole: string;
  focusQuestion: string;
  status: ReviewStatus;
  progressStage: string;
  completedStages?: string[];
  previewImageUrl?: string;
  errorMessage?: string;
  errorEasySummary?: string;
  reportSlug?: string;
  version: number;
  previousReportSlug?: string;
  guardianRunId?: string;
  journeyMonitorId?: string;
  guestTrialId?: string;
  recipeId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RedisMemoryMetrics {
  configured: boolean;
  connected: boolean;
  usedBytes: number;
  usedMb: number;
  limitMb: number;
  usedPct: number;
  warningLevel: "ok" | "elevated" | "high" | "critical";
}

export interface BullMqJobItem {
  id: string;
  queueName: string;
  lane: "quick" | "full";
  state: "waiting" | "active" | "delayed" | "failed";
  url: string;
  auditDepth: "standard" | "full";
  attemptsMade: number;
  maxAttempts: number;
  createdAt: string;
  ageSec: number;
  failedReason?: string;
  retryable?: boolean;
}

export interface BullMqControlCenterSnapshot {
  configured: boolean;
  connected: boolean;
  counts: {
    waiting: number;
    active: number;
    delayed: number;
    completed: number;
    failed: number;
  };
  oldestWaitingAgeSec: number;
  redisMemory: RedisMemoryMetrics;
  jobs: BullMqJobItem[];
}

export interface WorkerMetricsSnapshot {
  reachable: boolean;
  service?: string;
  bullmqEnabled?: boolean;
  concurrency?: number;
  activeJobs?: number;
  queuedQuick?: number;
  queuedFull?: number;
  maxQueueDepth?: number;
  rssMb?: number;
  heapUsedMb?: number;
  totalCompleted?: number;
  totalFailed?: number;
  avgDurationSec?: number | null;
  p95DurationSec?: number | null;
  wsConnections?: number;
  wsDisconnects?: number;
  uptimeSec?: number;
}

export interface AuditProjectRecord {
  id: string;
  ownerEmail: string;
  name: string;
  description?: string;
  primaryDomain?: string;
  siteCategory: SiteCategory;
  createdAt: string;
  updatedAt: string;
}

export interface BatchAuditRecord {
  id: string;
  ownerEmail: string;
  title: string;
  projectId?: string;
  siteCategory: SiteCategory;
  reviewLevel: ReviewLevel;
  auditDepth: "standard" | "full";
  targetRole: string;
  requestIds: string[];
  urls: string[];
  createdAt: string;
  updatedAt: string;
}

export type WebhookEventType = "audit.completed" | "audit.failed" | "audit.regression";

export interface UserWebhookRecord {
  id: string;
  ownerEmail: string;
  label: string;
  channel?: IntegrationChannel;
  targetUrl: string;
  secretPreview: string;
  secretHash?: string;
  signingSecret?: string;
  events: WebhookEventType[];
  enabled: boolean;
  lastDeliveredAt?: string;
  lastStatus?: number | null;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomTestStepInput {
  action: "click" | "fill" | "verify_text" | "navigate";
  target: string;
  value?: string;
}

export interface CustomTestScenarioInput {
  name: string;
  steps: CustomTestStepInput[];
}

export interface CustomScenarioStepResult {
  index: number;
  action: CustomTestStepInput["action"];
  target: string;
  value?: string;
  passed: boolean;
  detail: string;
  durationMs: number;
}

export interface CustomScenarioResult {
  name: string;
  passed: boolean;
  steps: CustomScenarioStepResult[];
  screenshotKey?: string;
  screenshot?: string;
}

export interface SecurityHeaderCheck {
  key: string;
  label: string;
  status: "pass" | "warn" | "missing";
  valuePreview?: string;
  whyItMatters: string;
  recommendedFix?: string;
}

export interface SecurityAuditResult {
  score: number; // 0..100
  grade: "A" | "B" | "C" | "D";
  httpsEnabled: boolean;
  mixedContentCount: number;
  mixedContentUrls: string[];
  thirdPartyHosts: string[];
  cookiesCheckedCount: number;
  cookieIssues: string[];
  checks: SecurityHeaderCheck[];
  suggestedNextConfig: string;
  disclaimer: string;
}

export interface LcpAdvisorResult {
  lcpMs: number;
  verdict: "good" | "needs_improvement" | "poor";
  elementTag?: string;
  elementSrc?: string;
  loadingAttr?: string | null;
  fetchPriority?: string | null;
  renderedSize?: { width: number; height: number };
  naturalSize?: { width: number; height: number };
  oversizedRatio?: number;
  transferKb?: number;
  renderBlockingCount: number;
  reasons: string[];
  recommendations: string[];
  suggestedSnippet?: string;
}

export interface AccessibilityScorecard {
  score: number; // 0..100
  grade: "A" | "B" | "C" | "D";
  missingAltImages: number;
  unlabeledButtonsCount: number;
  smallTapTargetCount: number;
  headingHierarchyValid: boolean;
  keyboardTabStops: number;
  axeViolationsCount: number;
  topIssues: Array<{ id: string; impact: string; description: string; nodes: number }>;
  coverageNote: string;
}

export interface CategoryBenchmarkSummary {
  category: SiteCategory;
  sampleSize: number;
  source: "live_cohort" | "baseline_reference";
  desktopPercentile: number;
  mobilePercentile: number;
  aiPercentile: number;
  categoryMedians: {
    desktopScore: number;
    mobileScore: number;
    aiScore: number;
    lcpMs: number;
  };
  headline: string;
}

export type AuditMode = "interactive" | "readonly" | "verified_owner";

export interface AuditSimulationOptions {
  slow4g?: boolean;
  zoom200?: boolean;
  darkMode?: boolean;
  reducedMotion?: boolean;
  tabletViewport?: boolean;
  locale?: string;
}

export interface AuditEnvironmentManifest {
  browserName: string;
  browserVersion: string;
  osPlatform: string;
  desktopViewport: string;
  mobileViewport: string;
  networkProfile: string;
  locale: string;
  timezone: string;
  engineVersion: string;
  auditMode: AuditMode;
  simulatedConditions: string[];
  cacheState: "fresh";
  capturedAt: string;
}

export interface AuditSkippedTarget {
  target: string;
  reason:
    | "auth_required"
    | "timeout"
    | "external_blocked"
    | "duplicate_route"
    | "readonly_mode"
    | "safety_limit";
  detail: string;
}

export interface AuditCoverageSummary {
  coveragePct: number;
  pagesDiscovered: number;
  pagesTested: number;
  pagesSkipped: number;
  controlsDiscovered: number;
  controlsTested: number;
  controlsSkipped: number;
  skippedItems: AuditSkippedTarget[];
  summary: string;
}

export interface GroupedRootCause {
  id: string;
  title: string;
  category: "mobile_tap" | "focus_a11y" | "dead_control" | "axe_rule" | "broken_link";
  severity: "high" | "medium" | "low";
  sharedSelector: string;
  affectedCount: number;
  affectedLabels: string[];
  affectedRoutes: string[];
  fixSummary: string;
  suggestedCode?: string;
}

export interface WebsiteChangeSnapshot {
  sectionCount: number;
  navLabels: string[];
  navHash: string;
  headingHash: string;
  ctaCount: number;
  heroImageSrc?: string;
  capturedAt: string;
}

export interface ChangeDeltaSummary {
  hasChanges: boolean;
  changes: string[];
  summary: string;
}

export interface LocalizationAuditResult {
  htmlLang?: string;
  dirAttr?: string;
  detectedScriptDirection: "ltr" | "rtl";
  directionMismatch: boolean;
  hreflangCount: number;
  hreflangs: string[];
  mixedLanguageSignals: string[];
  overflowIssuesCount: number;
  verdict: "pass" | "warn" | "fail";
  summary: string;
}

export interface TechnicalSeoAuditResult {
  titleLength: number;
  metaDescriptionPresent: boolean;
  metaDescriptionLength: number;
  canonicalUrl?: string;
  metaRobots?: string;
  noindexDetected: boolean;
  sitemapLinked: boolean;
  structuredDataCount: number;
  brokenInternalCount: number;
  score: number;
  grade: "A" | "B" | "C" | "D";
  checks: Array<{ label: string; status: "pass" | "warn" | "fail"; detail: string }>;
}

export interface CookiePrivacyAuditResult {
  consentBannerDetected: boolean;
  bannerSample?: string;
  acceptButtonFound: boolean;
  rejectOrManageFound: boolean;
  preConsentThirdPartyCount: number;
  thirdPartyHostsSample: string[];
  verdict: "good" | "review_needed";
  summary: string;
  disclaimer: string;
}

export interface VerifiedDomainRecord {
  id: string;
  ownerEmail: string;
  host: string;
  token: string;
  method: "dns_txt" | "well_known";
  verified: boolean;
  verifiedAt?: string;
  createdAt: string;
}

export interface FindingFeedbackRecord {
  id: string;
  reportSlug: string;
  userEmail: string;
  ruleId: string;
  findingTitle: string;
  accurate: boolean;
  reason?: string;
  engineVersion: string;
  createdAt: string;
}

export interface RumMetricSample {
  id: string;
  host: string;
  path: string;
  lcpMs?: number;
  cls?: number;
  inpMs?: number;
  deviceCategory: "desktop" | "mobile" | "tablet";
  createdAt: string;
}

export interface RumSummary {
  host: string;
  sampleCount: number;
  p75LcpMs?: number;
  p75Cls?: number;
  p75InpMs?: number;
  lastSampleAt?: string;
}

export type IntegrationChannel =
  | "webhook"
  | "slack"
  | "discord"
  | "teams"
  | "linear";

export interface AuditRecipeRecord {
  id: string;
  ownerEmail: string; // "system" for built-in recipes
  name: string;
  description: string;
  siteCategory: SiteCategory;
  reviewLevel: ReviewLevel;
  auditDepth: "standard" | "full";
  auditMode: AuditMode;
  simulationOptions?: AuditSimulationOptions;
  focusQuestion: string;
  targetRole: string;
  customScenarios?: CustomTestScenarioInput[];
  tags: string[];
  isPublic: boolean;
  createdAt: string;
}

export interface JourneyMonitorRecord {
  id: string;
  ownerEmail: string;
  name: string;
  url: string;
  siteCategory: SiteCategory;
  clientName?: string;
  frequency: "every_6h" | "daily" | "weekly";
  enabled: boolean;
  steps: CustomTestStepInput[];
  lastRunAt?: string;
  lastReportSlug?: string;
  lastPassed?: boolean;
  lastFailedStepIndex?: number;
  lastFailedStepLabel?: string;
  lastSummary?: string;
  createdAt: string;
}

export interface ChangeInboxItem {
  id: string;
  ownerEmail: string;
  host: string;
  url: string;
  reportSlug: string;
  previousReportSlug?: string;
  severity: "high" | "medium" | "info";
  category: "visual" | "dom" | "links" | "regression" | "journey";
  title: string;
  summary: string;
  beforeImage?: string;
  afterImage?: string;
  acknowledged: boolean;
  createdAt: string;
}

export interface ReleaseGuardianRun {
  id: string;
  ownerEmail: string;
  repo: string;
  branch: string;
  prNumber?: number;
  commitSha?: string;
  previewUrl: string;
  requestId?: string;
  baselineReportSlug?: string;
  reportSlug?: string;
  status: "running" | "passed" | "review_required" | "failed";
  mobileStatus: "passed" | "regression" | "pending";
  navStatus: "passed" | "regression" | "pending";
  a11yStatus: "passed" | "warning" | "pending";
  visualChanged: boolean;
  summary: string;
  markdownComment: string;
  createdAt: string;
  updatedAt: string;
}

export interface FleetClientAssignment {
  host: string;
  ownerEmail: string;
  clientName: string;
  updatedAt: string;
}

export interface GuestTrialRecord {
  id: string;
  ipHash: string;
  url: string;
  requestId: string;
  reportSlug?: string;
  claimedByEmail?: string;
  createdAt: string;
}

export interface ProductAnalyticsSnapshot {
  totalUsers: number;
  usersWithOneAudit: number;
  usersWithTwoPlusAudits: number;
  firstAuditCompletionPct: number;
  secondAuditRatePct: number;
  medianTimeToResultSec: number;
  weeklyActiveUsers: number;
  totalCompletedAudits: number;
  activeMonitorsCount: number;
  journeyMonitorsCount: number;
  guardianRunsCount: number;
  sharedOrPublicReportsCount: number;
  retention7dPct: number;
  retention30dPct: number;
  topCategories: Array<{ category: string; count: number }>;
}
