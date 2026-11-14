'use strict';
// Grok Build CLI (`grok`), signed in per phone with the tester's own grok.com account (device-code login).
// Each step is one headless single-turn call: our system prompt, the screenshot inline, no tools.
// Each phone has its own GROK_HOME (its login) and an empty HOME, so nothing else on the server is read.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ACTIONS = ['tap_node', 'tap_target', 'tap', 'swipe', 'type', 'key', 'open_app', 'open_url', 'wait', 'schedule', 'ask_user', 'done'];
// Structured output keeps only the fields named here, so every action field is listed.
const int = { type: 'integer' }, str = { type: 'string' };
const SCHEMA = JSON.stringify({
  type: 'object', required: ['say', 'action'],
  properties: {
    say: str,
    action: {
      type: 'object', required: ['type'], additionalProperties: true,
      properties: { type: { type: 'string', enum: ACTIONS }, id: int, target: str, x: int, y: int, x1: int, y1: int, x2: int, y2: int,
        text: str, key: str, package: str, url: str, cron: str, task: str, question: str, answer: str },
    },
  },
});

/** Environment for a grok process: its own login, an empty home, and nothing from the server's secrets. */
function grokEnv(home) {
  const empty = path.join(home, 'home');
  fs.mkdirSync(empty, { recursive: true });
  return { PATH: process.env.PATH, GROK_HOME: home, HOME: empty, NO_COLOR: '1', TERM: 'dumb', LANG: 'C.UTF-8' };
}

/** Runs grok and returns { code, stdout, stderr }; kills it after timeoutMs. */
function runGrok(bin, args, home, timeoutMs, input) {
  return new Promise((resolve, reject) => {
    const work = path.join(home, 'work');
    fs.mkdirSync(work, { recursive: true });
    const child = spawn(bin, args, { cwd: work, env: grokEnv(home), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', error => { clearTimeout(timer); reject(Object.assign(new Error(`grok could not start: ${error.message}`), { code: 'ai_not_configured' })); });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) return reject(Object.assign(new Error('Grok took too long to answer'), { name: 'TimeoutError' }));
      resolve({ code, stdout, stderr });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

module.exports = function grokCli({ home, model, reasoning, bin = process.env.GROK_BIN || 'grok' }) {
  return {
    name: `grok-cli/${model}`,
    configured: fs.existsSync(path.join(home, 'auth.json')),
    async decide({ system, image, text }) {
      if (!fs.existsSync(path.join(home, 'auth.json'))) throw Object.assign(new Error('Sign in to Grok in the Model tab first'), { code: 'ai_not_configured' });
      const blocks = [{ type: 'text', text }];
      if (image) blocks.push({ type: 'image', mimeType: 'image/jpeg', data: image.toString('base64') });
      const prompt = JSON.stringify(blocks);
      // Linux caps one argument at 128 KiB; the downscaled screenshot is far below that.
      if (prompt.length > 120000) throw Object.assign(new Error('The screenshot is too large for Grok'), { code: 'ai_failed' });
      const args = ['--prompt-json', prompt, '--system-prompt-override', system, '--verbatim',
        '--tools', '', '--disallowed-tools', 'search_tool,use_tool', '--no-subagents', '--disable-web-search',
        '--max-turns', '1', '--json-schema', SCHEMA, '--output-format', 'json', '--no-auto-update'];
      if (model) args.push('-m', model);
      if (reasoning) args.push('--reasoning-effort', reasoning);
      try {
        const { code, stdout, stderr } = await runGrok(bin, args, home, 120000);
        let data = null;
        try { data = JSON.parse(stdout.slice(stdout.indexOf('{'))); } catch {}
        if (!data) throw Object.assign(new Error((stderr || stdout || `grok exited ${code}`).trim().split('\n').pop().slice(0, 300)), { code: 'ai_failed', status: /auth|sign in|login|expired/i.test(stderr) ? 401 : 500 });
        const answer = data.structuredOutput ? JSON.stringify(data.structuredOutput) : (data.text || '');
        if (!answer) throw Object.assign(new Error(`Grok gave no answer (${data.stopReason || 'unknown'})`), { code: 'ai_failed', status: 502 });
        const u = data.usage || {};
        const usage = { prompt_tokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0), prompt_tokens_details: { cached_tokens: u.cache_read_input_tokens || 0 },
          completion_tokens: u.output_tokens || 0, completion_tokens_details: { reasoning_tokens: u.reasoning_tokens || 0 } };
        return { text: answer, usage };
      } finally {
        // Headless calls are saved as sessions; this phone never resumes them.
        fs.rmSync(path.join(home, 'sessions'), { recursive: true, force: true });
      }
    },
  };
};

module.exports.grokEnv = grokEnv;
module.exports.runGrok = runGrok;
