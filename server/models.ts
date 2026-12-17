import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The Antigravity CLI (`agy`). The old Gemini CLI is retired and is not supported. Override the path with AGY_BIN. */
export function resolveAgyBin(): string {
  if (process.env.AGY_BIN) return process.env.AGY_BIN;
  const installed = join(homedir(), '.gemini', 'bin', 'agy');
  return existsSync(installed) ? installed : 'agy';
}

/**
 * Normalizes model ids for `agy --model` so shorthand and retired family names
 * map cleanly onto current Antigravity CLI model ids without corrupting orchestrator or Claude-via-Antigravity ids.
 */
export function normalizeAgyModel(model: string): string {
  if (!model) return '';
  const trimmed = model.trim();
  if (/^gemini-pro-orchestrator(?:-(?:neon|argon))?$/.test(trimmed)) return trimmed;
  if (/^claude-(?:opus|sonnet)-5-5-(?:low|medium|high)$/.test(trimmed)) return trimmed;
  const current = trimmed.match(/^gemini-4-(neon|carbon|hydrogen)(?:-(low|medium|high|xhigh))?$/i);
  if (current) {
    const family = current[1].toLowerCase();
    let level = (current[2] ?? 'medium').toLowerCase();
    if (family === 'carbon' && level === 'xhigh') level = 'high';
    return `gemini-4-${family}-${level}`;
  }
  const argon = trimmed.match(/^gemini-4-argon(?:-(low|medium|high|xhigh))?$/i);
  if (argon) {
    const level = (argon[1] ?? 'medium').toLowerCase();
    return `gemini-4-carbon-${level === 'xhigh' ? 'high' : level}`;
  }
  const legacyFlash = trimmed.match(/^gemini-3\.8-flash(?:-(low|medium|high|xhigh))?$/i);
  if (legacyFlash) return `gemini-4-hydrogen-${(legacyFlash[1] ?? 'medium').toLowerCase()}`;
  if (/orchestrator/i.test(trimmed)) return /neon/i.test(trimmed) ? 'gemini-pro-orchestrator-neon' : /argon/i.test(trimmed) ? 'gemini-pro-orchestrator-argon' : 'gemini-pro-orchestrator';
  if (/neon/i.test(trimmed)) return 'gemini-4-neon-medium';
  if (/carbon|pro/i.test(trimmed)) return 'gemini-4-carbon-medium';
  if (/hydrogen|flash/i.test(trimmed)) return 'gemini-4-hydrogen-medium';
  return trimmed;
}

export type ModelChoice = { id: string; name: string };
export type ModelCatalog = { models: ModelChoice[]; source: string; note?: string };

const aliases: ModelChoice[] = [
  { id: 'sonnet', name: 'Sonnet (latest)' },
  { id: 'opus', name: 'Opus (latest)' },
  { id: 'fable', name: 'Fable (latest)' },
  { id: 'haiku', name: 'Haiku (latest)' },
];

const geminiAliases: ModelChoice[] = [
  { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
  { id: 'gemini-4-neon-xhigh', name: 'Gemini 4 Neon (XHigh)' },
  { id: 'gemini-4-neon-medium', name: 'Gemini 4 Neon (Medium)' },
  { id: 'gemini-4-neon-low', name: 'Gemini 4 Neon (Low)' },
  { id: 'gemini-4-carbon-medium', name: 'Gemini 4 Carbon (Medium)' },
  { id: 'gemini-4-carbon-high', name: 'Gemini 4 Carbon (High)' },
  { id: 'gemini-4-carbon-low', name: 'Gemini 4 Carbon (Low)' },
  { id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' },
  { id: 'gemini-4-hydrogen-xhigh', name: 'Gemini 4 Hydrogen (XHigh)' },
  { id: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' },
  { id: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low)' },
  { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
  { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' },
  { id: 'gemini-pro-orchestrator-argon', name: 'Orchestrator (Argon)' },
  { id: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)' },
  { id: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5 (Medium)' },
  { id: 'claude-opus-5-5-low', name: 'Claude Opus 5.5 (Low)' },
  { id: 'claude-sonnet-5-5-high', name: 'Claude Sonnet 5.5 (High)' },
  { id: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
  { id: 'claude-sonnet-5-5-low', name: 'Claude Sonnet 5.5 (Low)' },
];

export const BUILTIN_MODELS = { claude: aliases, gemini: geminiAliases };

function unique(models: ModelChoice[]): ModelChoice[] {
  const seen = new Set<string>();
  return models.filter((m) => m.id && !seen.has(m.id) && (seen.add(m.id), true));
}

/** The Anthropic Models API requires an API key; Claude Code OAuth is separate. */
export async function claudeModels(): Promise<ModelCatalog> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { models: aliases, source: 'Claude CLI aliases', note: 'Set ANTHROPIC_API_KEY to load the full Anthropic API model catalog. Claude CLI aliases always point to its latest models.' };
  try {
    const models: ModelChoice[] = [];
    let after = '';
    do {
      const url = new URL('https://api.anthropic.com/v1/models');
      url.searchParams.set('limit', '1000');
      if (after) url.searchParams.set('after_id', after);
      const res = await fetch(url, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`Anthropic Models API returned ${res.status}`);
      const page = await res.json() as any;
      if (!Array.isArray(page.data)) throw new Error('Invalid Anthropic model response');
      models.push(...page.data.filter((m: any) => typeof m.id === 'string').map((m: any) => ({ id: m.id, name: m.display_name || m.id })));
      const next = page.has_more && typeof page.last_id === 'string' ? page.last_id : '';
      if (next === after) break;
      after = next;
    } while (after);
    return { models: unique([...aliases, ...models]), source: 'Anthropic Models API' };
  } catch (e: any) {
    return { models: aliases, source: 'Claude CLI aliases', note: `Could not load the Anthropic catalog: ${e.message}` };
  }
}

/** Query the same local Codex sign-in used to run OpenAI agents. */
export function openaiModels(): Promise<ModelCatalog> {
  return new Promise((resolve) => {
    const bin = process.env.CODEX_BIN || 'codex';
    const child = spawn(bin, ['app-server', '--listen', 'stdio://'], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
    const models: ModelChoice[] = [];
    let buffer = '', done = false;
    const finish = (note?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      resolve({ models: unique(models), source: 'Codex app server', ...(note ? { note } : {}) });
    };
    const send = (id: number, method: string, params: object) => child.stdin?.write(JSON.stringify({ id, method, params }) + '\n');
    const timer = setTimeout(() => finish('Codex model listing timed out.'), 12000);
    child.on('error', (e) => finish(`Could not start Codex: ${e.message}`));
    child.on('close', () => finish(models.length ? undefined : 'Codex model listing is unavailable. Check that the Codex CLI is signed in.'));
    child.stdout?.on('data', (chunk) => {
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        let message: any;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1) {
          if (message.error) return finish('Codex app server initialization failed.');
          child.stdin?.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
          send(2, 'model/list', {});
        } else if (message.id >= 2) {
          if (message.error) return finish('Codex model listing failed.');
          const page = message.result;
          if (!Array.isArray(page?.data)) return finish('Invalid Codex model response.');
          models.push(...page.data.filter((m: any) => !m.hidden && typeof m.model === 'string').map((m: any) => ({ id: m.model, name: m.displayName || m.model })));
          if (page.nextCursor) send(message.id + 1, 'model/list', { cursor: page.nextCursor });
          else finish();
        }
      }
    });
    send(1, 'initialize', { clientInfo: { name: 'agent_office', title: 'Agent Office', version: '0.1.0' }, capabilities: {} });
  });
}

export function parseAgyModelsOutput(raw: string): ModelChoice[] {
  const clean = raw.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  const parsed: ModelChoice[] = [];
  for (const seg of clean.split(/[\r\n]+/)) {
    const m = seg.match(/^\s*([\w.-]+)(?:\t|\s{2,})(.+?)\s*$/);
    if (m && (m[1].startsWith('gemini-') || m[1].startsWith('claude-'))) {
      parsed.push({ id: m[1], name: m[2] });
    }
  }
  return unique(parsed);
}

/** Models offered by the Antigravity CLI (`agy models`, tab/space-separated "id  name"); falls back to the built-in list only on failure. */
export async function geminiModels(): Promise<ModelCatalog> {
  try {
    const child = spawn(resolveAgyBin(), ['models'], { stdio: ['ignore', 'pipe', 'ignore'], env: process.env });
    let buf = '';
    child.stdout?.on('data', (d) => (buf += d));
    const models = await new Promise<ModelChoice[]>((resolve) => {
      const timer = setTimeout(() => { child.kill(); resolve([]); }, 5000);
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0 || !buf.trim()) return resolve([]);
        resolve(parseAgyModelsOutput(buf));
      });
      child.on('error', () => { clearTimeout(timer); resolve([]); });
    });
    if (models.length) return { models, source: 'Antigravity CLI' };
  } catch {}
  return { models: geminiAliases, source: 'Antigravity models', note: 'Could not run "agy models"; showing the built-in list.' };
}

let lastResolved: { claude: ModelCatalog; openai: ModelCatalog; gemini: ModelCatalog } | undefined;
export function cachedModelsSnapshot() {
  return lastResolved;
}

let cached: { at: number; value: Promise<{ claude: ModelCatalog; openai: ModelCatalog; gemini: ModelCatalog }> } | undefined;
export function listModels(refresh = false) {
  if (!refresh && cached && Date.now() - cached.at < 5 * 60_000) return cached.value;
  const value = Promise.all([claudeModels(), openaiModels(), geminiModels()]).then(([claude, openai, gemini]) => {
    lastResolved = { claude, openai, gemini };
    return lastResolved;
  });
  cached = { at: Date.now(), value };
  return value;
}
