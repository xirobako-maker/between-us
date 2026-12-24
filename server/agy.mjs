// Runs the unmodified Antigravity CLI in headless mode, the way Google's terms allow:
//   agy -p <turn> --output-format json [--conversation <id>] --json-schema <file> --settings <file>
// The CLI keeps the conversation (scoped to the working directory) and signs in with the
// credentials cached by `agy login`. We never touch those credentials.
import { spawn } from 'node:child_process';

export function parseEnvelope(stdout) {
  const text = String(stdout || '').trim();
  if (!text) throw new Error('agy printed nothing');
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    // Some builds print diagnostics before the JSON; take the last JSON object.
    const start = text.lastIndexOf('\n{');
    envelope = JSON.parse(start >= 0 ? text.slice(start + 1) : text);
  }
  if (envelope.error) throw new Error(`agy: ${typeof envelope.error === 'string' ? envelope.error : JSON.stringify(envelope.error)}`);
  let structured = envelope.structured_output;
  if (structured === undefined && typeof envelope.response === 'string') {
    const raw = envelope.response.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    try {
      structured = JSON.parse(raw);
    } catch {
      structured = undefined;
    }
  }
  return {
    conversationId: envelope.conversation_id || null,
    status: envelope.status || null,
    response: envelope.response ?? null,
    structured,
    usage: envelope.usage || null,
    durationSeconds: envelope.duration_seconds ?? null,
    turns: envelope.num_turns ?? null,
  };
}

export function createAgyRuntime(config, log = console) {
  return {
    name: 'agy',
    run({ workspace, agent, prompt, conversationId, schemaFile, settingsFile, model }) {
      const args = ['-p', prompt, '--output-format', 'json', '--disable-slash-commands', '--print-timeout', `${Math.ceil(config.runTimeoutMs / 1000)}s`];
      if (agent) args.push('--agent', agent);
      if (schemaFile) args.push('--json-schema', schemaFile);
      if (settingsFile) args.push('--settings', settingsFile);
      if (conversationId) args.push('--conversation', conversationId);
      if (model) args.push('--model', model);
      return new Promise((resolve, reject) => {
        const child = spawn(config.agyBin, args, { cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '', stderr = '';
        // Backstop in case --print-timeout does not end the process.
        const timer = setTimeout(() => {
          child.kill('SIGTERM');
          setTimeout(() => child.kill('SIGKILL'), 5000).unref();
        }, config.runTimeoutMs + 30_000);
        child.stdout.on('data', d => (stdout += d));
        child.stderr.on('data', d => (stderr += d));
        child.on('error', error => {
          clearTimeout(timer);
          reject(new Error(error.code === 'ENOENT' ? `agy not found at ${config.agyBin}` : error.message));
        });
        child.on('close', (code, signal) => {
          clearTimeout(timer);
          if (stderr.trim()) log.warn?.(`[agy stderr] ${stderr.trim().slice(0, 2000)}`);
          if (signal) return reject(new Error(`agy stopped (${signal}); took longer than ${config.runTimeoutMs} ms?`));
          try {
            const result = parseEnvelope(stdout);
            if (code !== 0 && result.structured === undefined) throw new Error(`agy exited ${code}`);
            resolve(result);
          } catch (error) {
            reject(new Error(`${error.message}${code ? ` (exit ${code})` : ''}${stderr ? `: ${stderr.trim().slice(0, 300)}` : ''}`));
          }
        });
      });
    },
  };
}
