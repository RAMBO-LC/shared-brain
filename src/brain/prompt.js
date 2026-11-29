import { createHash } from 'node:crypto';
import { VaultError } from './vault.js';

export const hashText = text => createHash('sha256').update(text).digest('hex');
export const sizeOf = text => Buffer.byteLength(text);
const hash = /^[a-f0-9]{64}$/;
const id = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function readManifest(manifest, role, vault) {
  if (manifest == null) return [];
  if (manifest.version !== 1 || manifest.role !== role || manifest.vault !== vault || !Array.isArray(manifest.passages) || manifest.passages.length > 2000) {
    throw new VaultError('Use a version 1 manifest for the same vault, role, and retained conversation.');
  }
  for (const item of manifest.passages) {
    if (!item || typeof item.id !== 'string' || item.id.length > 100 || !id.test(item.id) ||
        typeof item.revision !== 'string' || !hash.test(item.revision) ||
        typeof item.digest !== 'string' || !hash.test(item.digest) ||
        (item.rate !== undefined && ![0.5, 0.65, 0.8].includes(item.rate))) {
      throw new VaultError('Invalid previous passage in manifest.');
    }
  }
  return manifest.passages;
}

export function promptParts(prompt) {
  const blocks = prompt.trim().split(/((?:\r?\n[ \t]*){2,})/);
  let fence = '';
  return blocks.map((text, index) => {
    if (index % 2) return { text, eligible: false };
    const lines = text.split(/\r?\n/);
    let protectedBlock = Boolean(fence);
    for (const line of lines) {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (!marker) continue;
      protectedBlock = true;
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = '';
    }
    const eligible = !protectedBlock && lines.every(line =>
      !/^(?:\s*(?:[#>]|[-*+]\s|\d+[.)]\s|\|)|\t| {4})/.test(line));
    return { text, eligible };
  });
}

// An exact standalone block can be referenced when the same bytes are available.
export function compressPrompt(prompt, evidence) {
  const blocks = promptParts(prompt);
  const sources = new Map();
  for (const item of evidence) {
    for (const block of promptParts(item.text)) {
      if (block.eligible && block.text.length >= 80 && !sources.has(block.text)) sources.set(block.text, item.path);
    }
  }
  const removed = [];
  const replacements = blocks.map((block, index) => {
    const path = index > 0 && block.eligible && sources.get(block.text);
    if (!path) return block.text;
    const replacement = '[Exact context from ' + path + ']';
    const saved = sizeOf(block.text) - sizeOf(replacement);
    if (saved <= 0) return block.text;
    removed.push({ path, saved });
    return replacement;
  });
  return { text: replacements.join(''), removed };
}
