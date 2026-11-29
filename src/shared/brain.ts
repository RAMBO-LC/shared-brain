export type BrainRate = 0.5 | 0.65 | 0.8;
export interface BrainManifest {
  version: 1;
  vault: string;
  role: string;
  passages: { id: string; revision: string; digest: string; rate?: BrainRate }[];
}
export interface BrainRetrieval {
  ranking: 'balanced' | 'task' | 'role';
  linkDepth: 0 | 1 | 2;
  maxPassages: number;
  includeSources: boolean;
  includeHandoffs: boolean;
}
export interface BrainRequest {
  role: string;
  task: string;
  focusPath?: string;
  budget?: number;
  previous?: BrainManifest;
  retrieval?: BrainRetrieval;
  rate?: BrainRate;
}
export interface BrainIssue { id: string; message: string }
export interface BrainRole { id: string; title: string; path: string; status: string }
export interface BrainInfo { roles: BrainRole[]; teamPath: string | null; issues: BrainIssue[] }
export interface BrainCitation {
  id: string;
  path: string;
  title: string;
  heading: string;
  bytes: number;
  reasons: string[];
  modelCompressed?: boolean;
}
export interface BrainPacket {
  role: string;
  budget: number;
  used: number;
  markdown: string;
  included: BrainCitation[];
  reused: BrainCitation[];
  skipped: (BrainCitation & { reason: string })[];
  invalidated: string[];
  compression: { original: number; reduced: number; removed: { path: string; saved: number }[]; modelSaved: number; reusedBytes: number };
  manifest: BrainManifest;
}
export type BrainEntry =
  | { kind: 'team' }
  | { kind: 'role'; title: string; parent: string }
  | { kind: 'handoff'; title: string; from: string; to: string; summary: string };

export interface BrainExplanationInput {
  included: number;
  reused: number;
  trimmedBytes: number;
  modelSaved: number;
  packetBytes: number;
  sources: string[];
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
}
export interface BrainExplanation { model: string; summary: string }
