import type { LinkEdge } from '../shared/types';
import type { BrainExplanation, BrainExplanationInput, BrainInfo, BrainPacket, BrainRequest, BrainEntry } from '../shared/brain';

export function inspectBrain(root: string): BrainInfo;
export function buildPacket(root: string, input: BrainRequest, modelScript?: string): Promise<BrainPacket>;
export function addEntry(root: string, input: BrainEntry): { path: string };
export function seedExample(root: string, template: string): string;
export function brainRelationships(contents: ReadonlyMap<string, string>): LinkEdge[];
export function explainPacket(input: BrainExplanationInput, modelScript: string): Promise<BrainExplanation>;
