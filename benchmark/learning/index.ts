export * from './types';
export { FAILURE_REGISTRY, loadFailureRegistry } from './registry';
export { expandFailureRecord, expandFailureRegistry } from './variations';
export { legacySimulatedEngine } from './legacy-sim';
export { runLearningExam } from './exam';
export type { LearningExamResult } from './exam';
export { buildShadowReport, renderShadowReportMarkdown } from './shadow-report';
export type { ShadowReport, ShadowTurnRow, SeriousErrorKind } from './shadow-report';
