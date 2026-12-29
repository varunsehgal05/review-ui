import type { UserSettings } from "@/types/review";

export const DEFAULT_USER_SETTINGS: UserSettings = {
  language: "en",
  density: "cozy",
  reportViewMode: "expert",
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
