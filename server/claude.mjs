// Runs a side on the Claude Code CLI in print mode, signed in with the subscription cached by `claude` /login on
// this machine (we never touch those credentials):
//   claude -p <turn> --output-format stream-json --verbose [--resume <id>] --model <m> [--effort <e>] --system-prompt-file <f> --json-schema <schema>
// A side is on it when its model is written `cc:<model>[:<effort>]` (MODEL_HIM=cc:claude-opus-5-6:max); every
// other model stays on agy, so the world can keep its Gemini model while he is on Claude.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
// Leaves out what Claude Code attaches by itself: which model, where it runs, the signed-in account's email, today's date.
export const QUIET_MOD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cc-mods', 'quiet-engine');
// As the 宮侑 runtime had them: thinking on; no switching to another model when a reply is flagged; no summary of a
// conversation left idle, and no compacting it on its own (the engine renews conversations by size itself).
export const CLAUDE_SETTINGS = { alwaysThinkingEnabled: true, switchModelsOnFlag: false, awaySummaryEnabled: false, idleCompaction: false };
// No self-updates (a new version would change him under us); none of the reminders written for a coding assistant
// ("say in a few words what you're doing" after silent tool calls, a <total_tokens> line on every call).
export const CLAUDE_ENV = { DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_SILENT_TURN_REMINDER: '0', CLAUDE_CODE_TOTAL_TOKENS_REMINDER: 'off' };

// `cc:claude-opus-5-6:max` → { model: 'claude-opus-5-6', effort: 'max' }; anything else → null.
export function claudeModel(value) {
  const m = /^cc:([A-Za-z0-9._-]+)(?::([a-z]+))?$/.exec(String(value || '').trim());
  if (!m || (m[2] && !EFFORTS.has(m[2]))) return null;
  return { model: m[1], effort: m[2] || null };
}

export function parseClaudeEnvelope(stdout) {
  const text = String(stdout || '').trim();
  if (!text) throw new Error('claude printed nothing');
  // One JSON object a line (stream-json): the turn's messages, then the result; warnings and notices may come between.
  const objects = [];
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l.startsWith('{')) continue;
    try {
      objects.push(JSON.parse(l));
    } catch {
      // a notice that happens to start with a brace
    }
  }
  if (!objects.length) throw new Error(`claude printed no JSON: ${text.slice(0, 200)}`);
  const envelope = objects.findLast(o => o.type === 'result') || objects.at(-1);
  // What the model read on its last call in this conversation (a web search or the answer makes a turn several calls).
  // The result's own usage adds up every call of the turn, so a turn of three calls would count the conversation
  // three times over and renew it far too early (12/29: 92K reported, 40K read).
  const last = objects.findLast(o => o.type === 'assistant' && !o.parent_tool_use_id && o.message?.usage)?.message.usage;
  if (envelope.is_error) throw new Error(`claude: ${envelope.subtype || 'error'}${envelope.result ? `: ${String(envelope.result).slice(0, 300)}` : ''}`);
  let structured = envelope.structured_output;
  if (structured === undefined && typeof envelope.result === 'string') {
    try {
      structured = JSON.parse(envelope.result.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      structured = undefined;
    }
  }
  const u = envelope.usage || null;
  // The engine renews a conversation by the size of what the model read, which Claude splits into cached parts.
  const read = x => (x.input_tokens || 0) + (x.cache_read_input_tokens || 0) + (x.cache_creation_input_tokens || 0);
  const usage = u || last ? {
    input_tokens: read(last || u),
    output_tokens: u?.output_tokens || 0,
    thinking_tokens: u?.output_tokens_details?.thinking_tokens || 0,
    cache_read_tokens: u?.cache_read_input_tokens || 0,
  } : null;
  return {
    conversationId: envelope.session_id || null,
    status: envelope.subtype || null,
    response: envelope.result ?? null,
    structured,
    usage,
    durationSeconds: envelope.duration_ms != null ? envelope.duration_ms / 1000 : null,
    turns: envelope.num_turns ?? null,
    models: Object.keys(envelope.modelUsage || {}),
  };
}

// The agent file's text without its front matter: the side's instructions (card or scripts, and the notes).
function agentBody(workspace, agent) {
  const text = fs.readFileSync(path.join(workspace, '.agents', 'agents', `${agent}.md`), 'utf8');
  return text.replace(/^---\n[\s\S]*?\n---\n/, '');
}

export function claudeArgs({ prompt, conversationId, model, effort, systemPromptFile, schema, webSearch }) {
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', model];
  if (effort) args.push('--effort', effort);
  args.push('--system-prompt-file', systemPromptFile);
  if (schema) args.push('--json-schema', schema);
  // No tools of its own but the web search agy gives him; no settings, MCP servers (the account's claude.ai connectors
  // included), skills or commands from this machine.
  args.push('--tools', webSearch ? 'WebSearch' : '');
  if (webSearch) args.push('--allowedTools', 'WebSearch');
  args.push('--settings', JSON.stringify(CLAUDE_SETTINGS), '--setting-sources', '');
  args.push('--mcp-config', JSON.stringify({ mcpServers: {} }), '--strict-mcp-config', '--disable-slash-commands', '--no-chrome');
  args.push('--plugin-dir', QUIET_MOD);
  if (conversationId) args.push('--resume', conversationId);
  return args;
}

export function createClaudeRuntime(config, log = console, spawnImpl = spawn) {
  return {
    name: 'claude',
    run({ workspace, agent, prompt, conversationId, schemaFile, model: chosen }) {
      const picked = claudeModel(chosen);
      if (!picked) return Promise.reject(new Error(`not a Claude Code model: ${chosen}`));
      const systemPromptFile = path.join(workspace, '.claude-system-prompt.md');
      const body = agentBody(workspace, agent);
      if (!fs.existsSync(systemPromptFile) || fs.readFileSync(systemPromptFile, 'utf8') !== body) fs.writeFileSync(systemPromptFile, body, { mode: 0o600 });
      const args = claudeArgs({
        prompt, conversationId, model: picked.model, effort: picked.effort, systemPromptFile,
        schema: schemaFile ? fs.readFileSync(schemaFile, 'utf8') : null,
        webSearch: config.webSearch,
      });
      const env = { ...process.env, ...CLAUDE_ENV };
      delete env.CLAUDECODE;
      delete env.CLAUDE_CODE_ENTRYPOINT;
      return new Promise((resolve, reject) => {
        const child = spawnImpl(config.claudeBin, args, { cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '', stderr = '', killed = false;
        // claude has no time limit of its own in print mode.
        const timer = setTimeout(() => {
          killed = true;
          child.kill('SIGTERM');
          setTimeout(() => child.kill('SIGKILL'), 5000).unref();
        }, config.runTimeoutMs);
        child.stdout.on('data', d => (stdout += d));
        child.stderr.on('data', d => (stderr += d));
        child.on('error', error => {
          clearTimeout(timer);
          reject(new Error(error.code === 'ENOENT' ? `claude not found at ${config.claudeBin}` : error.message));
        });
        child.on('close', code => {
          clearTimeout(timer);
          if (stderr.trim()) log.warn?.(`[claude stderr] ${stderr.trim().slice(0, 2000)}`);
          if (killed) return reject(new Error(`claude stopped; took longer than ${config.runTimeoutMs} ms`));
          try {
            const result = parseClaudeEnvelope(stdout);
            if (code !== 0 && result.structured === undefined) throw new Error(`claude exited ${code}`);
            resolve(result);
          } catch (error) {
            reject(new Error(`${error.message}${code ? ` (exit ${code})` : ''}${stderr ? `: ${stderr.trim().slice(0, 300)}` : ''}`));
          }
        });
      });
    },
  };
}

// agy for every model, except `cc:` ones, which go to Claude Code.
export function routeByModel(agy, claude) {
  return {
    name: 'agy+claude',
    run: request => (claudeModel(request.model) ? claude.run(request) : agy.run(request)),
  };
}
