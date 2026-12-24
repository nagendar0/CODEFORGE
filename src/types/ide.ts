export type LanguageCategory = 'systems' | 'general';

export type ExecutionMode = 'compiled' | 'interpreted';

export type RuntimeAvailability =
  | 'ready'
  | 'installed'
  | 'not_installed'
  | 'detection_failed';

export type ExecutionStatus =
  | 'idle'
  | 'compiling'
  | 'running'
  | 'succeeded'
  | 'compile_error'
  | 'runtime_error'
  | 'timed_out'
  | 'terminated';

export type ThemeMode = 'dark' | 'midnight' | 'high-contrast' | 'light';

export interface PlatformInstallGuide {
  windows: string;
  linux: string;
  macos: string;
  notes?: string;
}

export interface LanguageDefinition {
  id: string;
  name: string;
  shortName: string;
  category: LanguageCategory;
  extension: string;
  defaultFilename: string;
  monacoLanguage: string;
  executionMode: ExecutionMode;
  aliases: string[];
  runtimeLabel: string;
  binaries: string[];
  defaultTimeoutMs: number;
  supportsFormatting: boolean;
  builtin?: boolean;
  starterCode: string;
  sampleInput: string;
  installGuide: PlatformInstallGuide;
}

export interface RuntimeStatus {
  languageId: string;
  status: RuntimeAvailability;
  detectedBinary: string | null;
  resolvedPath: string | null;
  version: string | null;
  customPath: string | null;
  missingDependency: string | null;
  checkedAt: string;
  errorMessage?: string | null;
}

export interface RuntimeInstallResult {
  languageId: string;
  success: boolean;
  alreadyInstalled?: boolean;
  action?: 'install' | 'uninstall';
  method: string;
  logs: string;
  errorMessage: string | null;
  runtime: RuntimeStatus;
  downloadUrl?: string | null;
  downloadFilename?: string | null;
  osLabel?: string | null;
}

export interface RuntimeProgressState {
  languageId: string;
  action: 'install' | 'uninstall';
  percent: number;
  stage: string;
}

export interface ExecutionRequest {
  jobId: string;
  languageId: string;
  code: string;
  stdin: string;
  timeoutMs?: number;
  customCompilerPath?: string;
}

export interface ExecutionResult {
  jobId: string;
  languageId: string;
  status: ExecutionStatus;
  phase: 'compile' | 'run' | 'validation';
  stdout: string;
  stderr: string;
  compileOutput: string;
  exitCode: number | null;
  durationMs: number;
  compileDurationMs: number;
  truncated: boolean;
  runtimeUsed: string | null;
  errorMessage: string | null;
}

export interface DebugVariable {
  name: string;
  value: string;
  type: string;
  changed?: boolean;
}

export interface DebugCallFrame {
  functionName: string;
  line: number;
  depth?: number;
}

export interface DebugStep {
  stepIndex: number;
  line: number;
  event: 'line' | 'call' | 'return' | 'exception';
  functionName: string;
  locals: DebugVariable[];
  callStack?: DebugCallFrame[];
  stdout: string;
  stderr: string;
}

export interface DebugTraceResult {
  jobId: string;
  languageId: string;
  status: ExecutionStatus;
  steps: DebugStep[];
  totalSteps: number;
  truncatedTrace: boolean;
  stdout: string;
  stderr: string;
  compileOutput: string;
  exitCode: number | null;
  durationMs: number;
  runtimeUsed: string | null;
  errorMessage: string | null;
}

export interface SnippetFolder {
  id: string;
  name: string;
  createdAt: string;
}

export interface Snippet {
  id: string;
  title: string;
  languageId: string;
  code: string;
  stdin: string;
  description: string;
  tags: string[];
  folderId: string | null;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
}

export interface SnippetBackupPayload {
  version: number;
  exportedAt: string;
  folders: SnippetFolder[];
  snippets: Snippet[];
  settings?: AppSettings;
}

export interface AppSettings {
  theme: ThemeMode;
  fontSize: number;
  fontFamily: string;
  fontLigatures: boolean;
  tabSize: number;
  wordWrap: boolean;
  autosave: boolean;
  vimMode?: boolean;
  defaultLanguage: string;
  defaultTimeoutMs: number;
  customPaths: Record<string, string>;
  customStarterCode?: Record<string, string>;
  snippetStoragePath: string;
  updateFeedUrl?: string;
}

export type AppUpdateStatus = 'up_to_date' | 'update_available' | 'error';

export interface AppUpdateCheckResult {
  status: AppUpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  message: string;
  releaseNotes: string | null;
  downloadUrl: string | null;
  publishedAt: string | null;
  source: string;
  checkedAt: string;
}

export interface SystemStorageInfo {
  databasePath: string;
  tempDirectory: string;
  tempEntryCount: number;
  tempSizeBytes: number;
  platform: string;
  arch: string;
  backendKind: 'tauri' | 'local-node' | 'browser-builtin';
}

export interface TestCaseItem {
  id: string;
  name: string;
  stdin: string;
  expectedOutput: string;
}

export interface TestCaseRunResult {
  caseId: string;
  status: ExecutionStatus;
  passed: boolean;
  stdout: string;
  stderr: string;
  compileOutput: string;
  durationMs: number;
  errorMessage: string | null;
}

export interface RunHistoryEntry {
  id: string;
  tabId: string;
  timestamp: string;
  languageId: string;
  status: ExecutionStatus;
  verdict: 'AC' | 'WA' | 'TLE' | 'RE' | 'CE';
  durationMs: number;
  compileDurationMs: number;
  exitCode: number | null;
  code: string;
  stdin: string;
  stdout: string;
  stderr: string;
  compileOutput: string;
  errorMessage: string | null;
  runtimeUsed: string | null;
  caseSummary?: { passed: number; total: number } | null;
}

export type OutputCheckerMode = 'exact' | 'token' | 'float_1e6' | 'float_1e9';

export interface EditorTab {
  id: string;
  index: number;
  languageId: string;
  title?: string;
  isScratchpad?: boolean;
  code: string;
  stdin: string;
  savedCodeSnapshot: string;
  activeSnippetId: string | null;
  result: ExecutionResult | null;
  debugTrace?: DebugTraceResult | null;
  breakpoints?: number[];
  inputMode?: 'stdin' | 'testcases';
  checkerMode?: OutputCheckerMode;
  caseTimeoutMs?: number;
  testCases?: TestCaseItem[];
  testCaseResults?: TestCaseRunResult[];
}

export type DownloadTargetId = 'win' | 'macos' | 'linux' | 'source';

export interface DownloadPackageDescriptor {
  id: DownloadTargetId;
  osLabel: string;
  filename: string;
  mimeType: string;
  version: string;
  formats: string;
  requirements: string;
  sizeBytes: number;
  sha256: string;
  launchSteps: string[];
  installMode?: 'app' | 'archive';
  directBinaryUrl?: string;
}
