export * from './types';
export { FAILURE_REGISTRY, loadFailureRegistry } from './registry';
export { expandFailureRecord, expandFailureRegistry } from './variations';
export { legacySimulatedEngine } from './legacy-sim';
export { runLearningExam } from './exam';
export type { LearningExamResult } from './exam';
export {
  appendRecordsToRegistrySource,
  failureSignature,
  planDailyIngest,
  renderDailyLogMarkdown,
  renderRegistryEntry,
} from './daily';
export type {
  DailyFailureCandidate, DailyIngestPlan, RejectedCandidate,
} from './daily';
export { buildShadowReport, renderShadowReportMarkdown } from './shadow-report';
export type { ShadowReport, ShadowTurnRow, SeriousErrorKind } from './shadow-report';
export { detectFailures, DETECTOR_CAPTURE_ACTIONS } from './detector';
export type {
  CognitiveTurnSignal, DetectorFinding, DetectorOptions,
  DetectorRuleId, LegacyConversationSignal,
} from './detector';
export { runDailyShadowEval, renderDailyEvalMarkdown } from './daily-eval';
export type { DailyEvalInput, DailyEvalResult } from './daily-eval';
