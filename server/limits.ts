import { spawn } from 'node:child_process';
import { resolveAgyBin } from './models.ts';
import type { PlanLimits } from './types.ts';

/** One quota window, e.g. "5 hour" at 31% used. `resetsAt` is epoch milliseconds. */
export type UsageWindow = { label: string; usedPct: number; resetsAt?: number };
export type UsageGroup = { name: string; windows: UsageWindow[] };
/** Plan quota for one provider. `ok: false` means the figures could not be read; `note` says why. */
export type ProviderLimits = { ok: boolean; plan?: string; note?: string; updatedAt?: string; groups: UsageGroup[] };
export type LimitsReport = { fetchedAt: string; claude: ProviderLimits; gemini: ProviderLimits; codex: ProviderLimits };

const pct = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));

/** "5 hour", "Weekly", "30 day" from a window length in minutes. */
export function windowLabel(mins: number): string {
  if (mins === 10080) return 'Weekly';
  if (mins % 1440 === 0) return `${mins / 1440} day`;
  if (mins % 60 === 0) return `${mins / 60} hour`;
  return `${mins} min`;
}

/** Claude windows come from the rate_limit_event of the latest Claude call (utilization 0..1, resetsAt in seconds). Expired windows reset to 0%. */
export function claudeWindows(l?: PlanLimits, nowMs = Date.now()): UsageWindow[] {
  const out: UsageWindow[] = [];
  if (l?.five_hour) {
    const exp = l.five_hour.resetsAt * 1000 <= nowMs;
    out.push({ label: '5 hour', usedPct: exp ? 0 : pct(l.five_hour.utilization * 100), ...(exp ? {} : { resetsAt: l.five_hour.resetsAt * 1000 }) });
  }
  if (l?.seven_day) {
    const exp = l.seven_day.resetsAt * 1000 <= nowMs;
    out.push({ label: 'Weekly', usedPct: exp ? 0 : pct(l.seven_day.utilization * 100), ...(exp ? {} : { resetsAt: l.seven_day.resetsAt * 1000 }) });
  }
  return out;
}

/** Parses `agy usage --json`: groups of buckets with `remaining_fraction` and `reset_time`. */
export function parseAgyUsage(raw: string): UsageGroup[] {
  const data = JSON.parse(raw)?.command?.data;
  if (!Array.isArray(data?.groups)) throw new Error('unexpected agy usage output');
  return data.groups.map((g: any) => ({
    name: String(g.name ?? 'Models'),
    windows: (Array.isArray(g.buckets) ? g.buckets : [])
      .filter((b: any) => typeof b.remaining_fraction === 'number')
      .map((b: any) => ({
        label: b.window === '5h' ? '5 hour' : b.window === 'weekly' ? 'Weekly' : String(b.name ?? b.window ?? 'Limit').replace(/ Limit Remaining$/i, ''),
        usedPct: pct((1 - b.remaining_fraction) * 100),
        resetsAt: Date.parse(b.reset_time) || undefined,
      }))
      // 5 hour first, then weekly, like the CLIs show them.
      .sort((a: UsageWindow, b: UsageWindow) => (a.label === '5 hour' ? -1 : b.label === '5 hour' ? 1 : 0)),
  }));
}

const PLAN_NAMES: Record<string, string> = { free: 'ChatGPT Free', go: 'ChatGPT Go', plus: 'ChatGPT Plus', pro: 'ChatGPT Pro', team: 'ChatGPT Team', business: 'ChatGPT Business', enterprise: 'ChatGPT Enterprise', edu: 'ChatGPT Edu' };

/** Parses the Codex app-server `account/rateLimits/read` result (usedPercent 0..100, resetsAt in seconds). */
export function parseCodexRateLimits(result: any): { plan?: string; groups: UsageGroup[] } {
  const rl = result?.rateLimits;
  if (!rl) throw new Error('unexpected Codex rate limit response');
  const windows: UsageWindow[] = [];
  for (const w of [rl.primary, rl.secondary]) {
    if (w && typeof w.usedPercent === 'number') windows.push({ label: w.windowDurationMins ? windowLabel(w.windowDurationMins) : 'Limit', usedPct: pct(w.usedPercent), resetsAt: w.resetsAt ? w.resetsAt * 1000 : undefined });
  }
  const plan = rl.planType ? PLAN_NAMES[rl.planType] ?? `ChatGPT ${rl.planType[0].toUpperCase()}${rl.planType.slice(1)}` : undefined;
  return { plan, groups: windows.length ? [{ name: 'Codex', windows }] : [] };
}

/** Runs a CLI and returns stdout, or throws on a non-zero exit / timeout. */
function run(bin: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${bin} timed out`)); }, timeoutMs);
    child.stdout?.on('data', (d) => (out += d));
    child.stderr?.on('data', (d) => (err += d));
    child.on('error', (e: any) => { clearTimeout(timer); reject(new Error(e.code === 'ENOENT' ? `${bin} is not installed` : e.message)); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(err.trim().split('\n').pop() || `${bin} exited with ${code}`)); });
  });
}

async function geminiLimits(): Promise<ProviderLimits> {
  try {
    return { ok: true, groups: parseAgyUsage(await run(resolveAgyBin(), ['usage', '--json'], 15000)), updatedAt: new Date().toISOString() };
  } catch (e: any) {
    return { ok: false, groups: [], note: `Could not read Antigravity usage: ${e.message}` };
  }
}

/** Asks the local Codex app server (the same sign-in the agents use) for its rate limits. */
function codexLimits(): Promise<ProviderLimits> {
  return new Promise((resolve) => {
    const child = spawn(process.env.CODEX_BIN || 'codex', ['app-server', '--listen', 'stdio://'], { stdio: ['pipe', 'pipe', 'ignore'], env: process.env });
    let buffer = '', done = false;
    const finish = (r: ProviderLimits) => { if (done) return; done = true; clearTimeout(timer); child.kill(); resolve(r); };
    const fail = (note: string) => finish({ ok: false, groups: [], note });
    const send = (msg: object) => child.stdin?.write(JSON.stringify(msg) + '\n');
    const timer = setTimeout(() => fail('Codex usage timed out.'), 12000);
    child.on('error', (e: any) => fail(e.code === 'ENOENT' ? 'Codex CLI is not installed.' : `Could not start Codex: ${e.message}`));
    child.on('close', () => fail('Codex usage is unavailable. Check that the Codex CLI is signed in.'));
    child.stdout?.on('data', (chunk) => {
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        let m: any;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1) {
          if (m.error) return fail('Codex app server initialization failed.');
          send({ method: 'initialized', params: {} });
          send({ id: 2, method: 'account/rateLimits/read', params: {} });
        } else if (m.id === 2) {
          if (m.error) return fail(`Codex usage failed: ${m.error.message ?? 'not signed in'}`);
          try { finish({ ok: true, ...parseCodexRateLimits(m.result), updatedAt: new Date().toISOString() }); } catch (e: any) { fail(e.message); }
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agent_office', title: 'Agent Office', version: '0.1.0' }, capabilities: {} } });
  });
}

/** Claude plan name from `claude auth status` (e.g. "Claude Pro"); cached because it rarely changes. */
let claudePlan: { at: number; value?: string } | undefined;
async function claudePlanName(): Promise<string | undefined> {
  if (claudePlan && Date.now() - claudePlan.at < 10 * 60_000) return claudePlan.value;
  let value: string | undefined;
  try {
    const s = JSON.parse(await run(process.env.CLAUDE_BIN || 'claude', ['auth', 'status'], 8000));
    const t = String(s.subscriptionType || s.planTier || '');
    value = t ? `Claude ${t[0].toUpperCase()}${t.slice(1)}` : s.authMethod === 'apiKey' ? 'API key' : undefined;
  } catch {}
  claudePlan = { at: Date.now(), value };
  return value;
}

let cache: { at: number; value: Promise<Omit<LimitsReport, 'claude'> & { claudePlan?: string }> } | undefined;
const TTL = 60_000;

/**
 * Plan usage for every provider. Antigravity and Codex are asked directly (cached for a minute);
 * Claude has no quota command, so its windows come from the latest Claude call in this session.
 */
export async function readLimits(claude: PlanLimits | undefined, refresh = false): Promise<LimitsReport> {
  if (refresh || !cache || Date.now() - cache.at > TTL) {
    const value = Promise.all([geminiLimits(), codexLimits(), claudePlanName()]).then(([gemini, codex, plan]) => ({ fetchedAt: new Date().toISOString(), gemini, codex, claudePlan: plan }));
    cache = { at: Date.now(), value };
  }
  const { claudePlan: plan, ...rest } = await cache.value;
  const windows = claudeWindows(claude);
  return {
    ...rest,
    claude: windows.length
      ? { ok: true, plan, updatedAt: claude?.updatedAt, groups: [{ name: 'Claude', windows }] }
      : plan
        ? { ok: true, plan, groups: [{ name: 'Claude', windows: [{ label: '5 hour', usedPct: 0 }, { label: 'Weekly', usedPct: 0 }] }], note: 'Exact percentages update on the next Claude task.' }
        : { ok: false, plan, groups: [], note: 'Claude reports its limits with each call; they appear after the next Claude task.' },
  };
}
