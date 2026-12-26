export type SiteCategory = "portfolio" | "saas" | "landing" | "webapp" | "other";

export type ReviewStatus = "New" | "Reviewing" | "Completed" | "Failed" | "Declined";

export type GradeLevel = 0 | 1 | 2;

export type AgentModeKey = "raw" | "nojs" | "rendered" | "interactive";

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
}

export interface AgentFact {
  label: string;
  found: boolean;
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

export type ReportVisibility = "private" | "authenticated" | "public";

export interface ReportData {
  id: string;
  slug: string;
  isPublicSample?: boolean;
  ownerEmail: string;
  visibility?: ReportVisibility;
  sharedWith?: string[];
  targetUrl: string;
  siteTitle: string;
  siteNameFirst: string;
  siteNameLast: string;
  siteHost: string;
  siteCategory: SiteCategory;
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
    analysisEngine: "gemini" | "openai" | "heuristic" | "sample";
    loadTimeMs: number;
  };
}

export interface ReviewRequestRecord {
  id: string;
  ownerEmail: string;
  url: string;
  siteCategory: SiteCategory;
  targetRole: string;
  focusQuestion: string;
  status: ReviewStatus;
  progressStage: string;
  errorMessage?: string;
  reportSlug?: string;
  version: number;
  previousReportSlug?: string;
  createdAt: string;
  updatedAt: string;
}
