export type CheckStatus = 'pass' | 'warn' | 'fail' | 'info';
export type TaskStatus = 'running' | 'passed' | 'warning' | 'failed' | 'skipped' | 'deferred';
export type RecoveryProfile = 'quick' | 'standard' | 'deep';
export type ThemePreference = 'system' | 'light' | 'dark';

export interface CheckResult {
  id: string;
  name: string;
  status: CheckStatus;
  detail: string;
  recommendation?: string;
  category: string;
  testedAt: string;
  meta?: Record<string, unknown>;
}

export interface TriageCorrelation {
  id: string;
  severity: 'ok' | 'warn' | 'critical';
  weight?: number;
  confidence: 'high' | 'medium' | 'low';
  category: string;
  i18n_key?: string;
  i18n_params?: Record<string, string | number>;
  title: string;
  summary: string;
  evidence: string[];
}

export interface TriageAction {
  id: string;
  i18n_key?: string;
  title: string;
  detail: string;
  actionType?: 'link' | 'repair' | 'copy' | 'update' | 'profile';
  actionTarget?: string;
}

export interface TriageResult {
  primaryDiagnosis: {
    id: string;
    i18n_key?: string;
    i18n_params?: Record<string, string | number>;
    title: string;
    summary: string;
    severity: 'ok' | 'warn' | 'critical';
    confidence: 'high' | 'medium' | 'low';
    category: string;
  };
  correlations: TriageCorrelation[];
  recommendedProfile: RecoveryProfile;
  actionPlan: TriageAction[];
  error1132Assessment: string;
  trend?: {
    baselineScore: number | null;
    consecutiveCleanRuns: number;
    regressionCount: number;
  };
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Settings {
  notifications: boolean;
  diagnosticsAtLaunch: boolean;
  automaticZoomUpdates: boolean;
  reduceMotion: boolean;
  automaticSafeMaintenance: boolean;
  maintenanceConsent: boolean;
  advancedResetEnabled: boolean;
  startZoomAfterCare: boolean;
  closeZoomFirst: boolean;
  autoDeviceTest: boolean;
  recoveryProfile: RecoveryProfile;
  minimizeToTray: boolean;
  settingsVersion: number;
  language: string | null;
  reportsInEnglish: boolean;
  theme: ThemePreference;
  backgroundMonitoring: boolean;
  logRetentionDays: number;
  windowBounds?: WindowBounds | null;
  history: Array<{ at: string; type: string; label: string; [k: string]: unknown }>;
  backups: Array<{ id: string; type: 'cache' | 'deep'; at: string; label: string; moved: Array<{ from: string; to: string }> }>;
  deviceTests?: Record<string, { status: 'pass' | 'fail'; detail: string; at: string }>;
}

export interface ReportSummaryItem {
  id: string;
  started_at: string;
  finished_at: string | null;
  outcome: string | null;
  readiness_score: number | null;
  task_count: number;
}

export interface DiagnosticReport {
  schema_version: number;
  run_id: string;
  profile: string;
  app_version: string;
  started_at: string;
  finished_at: string | null;
  outcome: string | null;
  system: Record<string, unknown>;
  zoom: Record<string, unknown> | null;
  readiness_score: number | null;
  baseline_readiness_score: number | null;
  post_readiness_score: number | null;
  checks: CheckResult[];
  post_checks: CheckResult[];
  tasks: Array<{ id: string; label: string; status: TaskStatus; detail: string; elapsed_ms: number; started_at: string }>;
  changes: Array<{ action_id?: string; action: string; detail: string; backup_id?: string }>;
  deferred: string[];
  triage: TriageResult | null;
  network?: Record<string, unknown> | null;
  network_quality?: { latency_ms: number | null; jitter_ms: number | null; download_mbps: number | null; loss_pct?: number } | null;
  device_tests?: Record<string, { status: 'pass' | 'fail'; detail: string; at: string }>;
}
