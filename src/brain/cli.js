import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildPacket, inspectBrain } from './engine.js';

const usage = `Shared Brain
  npm run brain -- lint --vault PATH
  npm run brain -- context --vault PATH --role ID --prompt "TASK" [--budget BYTES]
      [--previous FILE] [--save-manifest FILE] [--rate 0.5|0.65|0.8] [--json]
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
    const result = await buildPacket(values.vault, {
      role: values.role,
      task: values.prompt === '-' ? readFileSync(0, 'utf8') : values.prompt,
      budget: values.budget === undefined ? undefined : Number(values.budget),
      previous: values.previous ? JSON.parse(readFileSync(values.previous, 'utf8')) : undefined,
      rate: values.rate === undefined ? undefined : Number(values.rate),
    }, modelScript);
    if (values['save-manifest']) {
      writeFileSync(values['save-manifest'], JSON.stringify(result.manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    process.stdout.write(values.json ? JSON.stringify(result, null, 2) + '\n' : result.markdown);
  } else {
    throw new Error(usage);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
