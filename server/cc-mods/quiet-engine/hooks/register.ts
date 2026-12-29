import type { Register } from 'claude-code';

// The notes Claude Code adds to a session by itself are written for a coding assistant. A side here gets its own time
// and situation in each turn, so none of these four go in (same as the 宮侑 runtime's mod of 10/17 and 10/28).
// The CLI's identity block ahead of the system prompt is not among them: it is sent with every request, outside what
// a mod composes (prompt.compose does not run with --system-prompt-file; 12/29, checked on 2.1.358).
export const register: Register = (on) => {
  // Which model: "You are powered by the model named … Assistant knowledge cutoff is …"
  on('prompt.attachment', { type: 'model' }, () => ({ text: null }));
  // Where it runs: working directory, platform, shell
  on('prompt.attachment', { type: 'environment' }, () => ({ text: null }));
  // The signed-in account: "The user's email address is …"
  on('prompt.attachment', { type: 'session_context' }, () => ({ text: null }));
  // Today's real date
  on('prompt.attachment', { type: 'date' }, () => ({ text: null }));
};
