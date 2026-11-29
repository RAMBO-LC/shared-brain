import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildPacket, explainPacket, inspectBrain } from './engine.js';

const usage = `Shared Brain
  npm run brain -- lint --vault PATH
  npm run brain -- context --vault PATH --role ID --prompt "TASK" [--budget BYTES]
      [--previous FILE] [--save-manifest FILE] [--rate 0.5|0.65|0.8] [--json]
      [--ranking balanced|task|role] [--link-depth 0|1|2] [--max-passages N] [--no-sources] [--no-handoffs]
  npm run brain -- explain --packet FILE [--temperature N] [--top-p N] [--max-output-tokens N]
  Use --prompt - to read standard input.`;

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      vault: { type: 'string', default: '.' },
      role: { type: 'string' },
      prompt: { type: 'string' },
      budget: { type: 'string' },
      previous: { type: 'string' },
      'save-manifest': { type: 'string' },
      rate: { type: 'string' },
      ranking: { type: 'string' },
      'link-depth': { type: 'string' },
      'max-passages': { type: 'string' },
      'no-sources': { type: 'boolean' },
      'no-handoffs': { type: 'boolean' },
      packet: { type: 'string' },
      temperature: { type: 'string' },
      'top-p': { type: 'string' },
      'max-output-tokens': { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help || !positionals.length) {
    console.log(usage);
  } else if (positionals.length === 1 && positionals[0] === 'lint') {
    const { roles, issues } = inspectBrain(values.vault);
    if (values.json) console.log(JSON.stringify({ roles, issues }, null, 2));
    else if (issues.length) for (const issue of issues) console.log(issue.id + ': ' + issue.message);
    else console.log('Vault passes lint. ' + roles.length + ' roles.');
    process.exitCode = issues.length ? 1 : 0;
  } else if (positionals.length === 1 && positionals[0] === 'context') {
    const modelScript = fileURLToPath(new URL('../../scripts/compress_prose.py', import.meta.url));
    const customized = ['ranking', 'link-depth', 'max-passages', 'no-sources', 'no-handoffs']
      .some(key => values[key] !== undefined);
    const result = await buildPacket(values.vault, {
      role: values.role,
      task: values.prompt === '-' ? readFileSync(0, 'utf8') : values.prompt,
      budget: values.budget === undefined ? undefined : Number(values.budget),
      previous: values.previous ? JSON.parse(readFileSync(values.previous, 'utf8')) : undefined,
      rate: values.rate === undefined ? undefined : Number(values.rate),
      retrieval: customized ? {
        ranking: values.ranking ?? 'balanced',
        linkDepth: Number(values['link-depth'] ?? 1),
        maxPassages: Number(values['max-passages'] ?? 100),
        includeSources: !values['no-sources'],
        includeHandoffs: !values['no-handoffs'],
      } : undefined,
    }, modelScript);
    if (values['save-manifest']) {
      writeFileSync(values['save-manifest'], JSON.stringify(result.manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    process.stdout.write(values.json ? JSON.stringify(result, null, 2) + '\n' : result.markdown);
  } else if (positionals.length === 1 && positionals[0] === 'explain' && values.packet) {
    const packet = JSON.parse(readFileSync(values.packet, 'utf8'));
    if (!packet?.compression || !Array.isArray(packet.included) || !Array.isArray(packet.reused)) {
      throw new Error('Use a JSON packet produced by the context command.');
    }
    const modelScript = fileURLToPath(new URL('../../scripts/explain_packet.py', import.meta.url));
    const result = await explainPacket({
      included: packet.included.length,
      reused: packet.reused.length,
      modelSaved: packet.compression.modelSaved,
      trimmedBytes: packet.compression.original - packet.compression.reduced,
      packetBytes: packet.used,
      sources: [...packet.included.slice(0, 4).map(item => 'Sent: ' + item.title),
        ...packet.reused.slice(0, 4).map(item => 'Reused: ' + item.title)],
      temperature: Number(values.temperature ?? 0),
      topP: Number(values['top-p'] ?? 0.9),
      maxOutputTokens: Number(values['max-output-tokens'] ?? 100),
    }, modelScript);
    console.log(values.json ? JSON.stringify(result, null, 2) : result.summary);
  } else {
    throw new Error(usage);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
