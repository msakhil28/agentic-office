import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Store, migrate } from '../server/store.ts';
import { Office, BOSS_SCHEMA, isOwnerTopic, isDeferral } from '../server/office.ts';
import { claudeWindows, parseAgyUsage, parseCodexRateLimits, windowLabel } from '../server/limits.ts';
import { buildArgs, describeTool, type ClaudeRunner } from '../server/claude.ts';
import { listSkills, selectSkills, unquote } from '../server/skills.ts';
import { openOnHost } from '../server/files.ts';

const wait = async (fn: () => boolean) => {
  for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(fn(), 'condition not met');
};
function setup(run: ClaudeRunner) {
  const store = new Store(null);
  const office = new Office({ store, run, workspace: join(tmpdir(), 'office-test-ws'), permissionMode: 'acceptEdits' });
  return { store, office };
}
const worker = (summary = 'ok', cost = 0): ClaudeRunner => async (o) => (o.tools === '' ? { ok: true, costUsd: 0, structured: { reply: 'ok', delegations: [] } } : { ok: true, costUsd: cost, structured: { status: 'done', summary } });

test('YAML quotes in skill descriptions are decoded', () => {
  assert.equal(unquote("'the implementer''s view'"), "the implementer's view");
  assert.equal(unquote('"say \\"hi\\""'), 'say "hi"');
  assert.equal(unquote('plain text'), 'plain text');
});

test('owner topics and deferrals are recognised', () => {
  assert.ok(isOwnerTopic('Pricing: is PlateMate free?'));
  assert.ok(isOwnerTopic('Can we use this license?'));
  assert.ok(!isOwnerTopic('Which colour for the button?'));
  assert.ok(isDeferral('Pricing is a business decision only Akhil can make, so I can\'t confirm it.'));
  assert.ok(!isDeferral('Use blue.'));
});

test('a money question is escalated to the Inbox even when the PM would answer it', async () => {
  const run: ClaudeRunner = async (o) => {
    if (o.systemPrompt?.includes('TRIAGE MODE')) return { ok: true, costUsd: 0, structured: { action: 'answer', answer: 'Make it free.' } };
    if (o.tools === '') return { ok: true, costUsd: 0, structured: { reply: 'ok', delegations: [] } };
    return { ok: true, sessionId: 's', costUsd: 0, structured: { status: 'needs_input', summary: '', question: 'What pricing should we state?' } };
  };
  const { office, store } = setup(run);
  const a = office.hire({ title: 'Marketing Manager', jobDescription: 'x' });
  office.createTask(a.id, 'copy', 'x');
  await wait(() => store.state.questions.length === 1);
  assert.equal(store.state.questions[0].status, 'open');
  assert.equal(store.state.questions[0].answeredBy, undefined);
});

test('an "answer" that only defers to Akhil is escalated, not recorded as answered', async () => {
  const run: ClaudeRunner = async (o) => {
    if (o.systemPrompt?.includes('TRIAGE MODE')) return { ok: true, costUsd: 0, structured: { action: 'answer', answer: 'Only Akhil can decide this.' } };
    if (o.tools === '') return { ok: true, costUsd: 0, structured: { reply: 'ok', delegations: [] } };
    return { ok: true, sessionId: 's', costUsd: 0, structured: { status: 'needs_input', summary: '', question: 'Which colour scheme?' } };
  };
  const { office, store } = setup(run);
  const a = office.hire({ title: 'Software Engineer', jobDescription: 'x' });
  office.createTask(a.id, 'ui', 'x');
  await wait(() => store.state.questions.length === 1);
  assert.equal(store.state.questions[0].status, 'open');
});

test('@Name messages go straight to that agent without a Boss call', async () => {
  let bossCalls = 0;
  const run: ClaudeRunner = async (o) => {
    if (o.tools === '') { bossCalls++; return { ok: true, costUsd: 0, structured: { reply: 'ok', delegations: [] } }; }
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'fixed' } };
  };
  const { office, store } = setup(run);
  const a = office.hire({ name: 'Dev', title: 'Software Engineer', jobDescription: 'x' });
  await office.chat('@dev please fix the footer');
  assert.equal(store.state.tasks.length, 1);
  assert.equal(store.state.tasks[0].agentId, a.id);
  assert.equal(store.state.tasks[0].instructions, 'please fix the footer');
  await wait(() => store.state.tasks[0].status === 'done');
  assert.equal(bossCalls, 0);
  await office.chat('@nobody hello');
  assert.equal(store.state.tasks.length, 1, 'unknown names still go to the Boss');
});

test('the budget cap stops new tasks until it is raised', async () => {
  const { office, store } = setup(worker('ok', 0.1));
  const a = office.hire({ title: 'Dev', jobDescription: 'x' });
  office.setSettings({ budgetUsd: 0.05 });
  const t1 = office.createTask(a.id, 't1', 'x');
  const t2 = office.createTask(a.id, 't2', 'x');
  await wait(() => t1.status === 'done');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(t2.status, 'queued');
  assert.ok(store.state.chat.some((m) => m.text.includes('Budget of $0.05 reached')));
  office.setSettings({ budgetUsd: 5 });
  await wait(() => t2.status === 'done');
  assert.throws(() => office.setSettings({ budgetUsd: -1 }), /invalid budgetUsd/);
});

test('pause holds new tasks and resume releases them', async () => {
  const { office } = setup(worker());
  const a = office.hire({ title: 'Dev', jobDescription: 'x' });
  office.setSettings({ paused: true });
  const t = office.createTask(a.id, 't', 'x');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(t.status, 'queued');
  office.setSettings({ paused: false });
  await wait(() => t.status === 'done');
});

test('a wave that only applied answers gets no follow-up review', async () => {
  const run: ClaudeRunner = async (o) => {
    if (o.tools === '') return { ok: true, costUsd: 0, structured: { reply: 'ok', delegations: [] } };
    if (o.prompt.includes("Apply Akhil's answers")) return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'applied', subtasks: [{ key: 'a', agentId: dev, title: 'Tweak copy', instructions: 'x' }] } };
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'ok' } };
  };
  const { office, store } = setup(run);
  const pm = office.hire({ title: 'Project Manager', jobDescription: 'plans', kind: 'manager' });
  var dev = office.hire({ title: 'Software Engineer', jobDescription: 'x' }).id;
  office.createTask(pm.id, "Apply Akhil's answers", 'x');
  await wait(() => store.state.tasks.some((t) => t.title === 'Tweak copy' && t.status === 'done'));
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(!store.state.tasks.some((t) => t.review), 'no review task was created');
});

test('tool descriptions include the action and text of browser tools', () => {
  assert.equal(describeTool('mcp__claude-in-chrome__computer', { action: 'left_click' }), 'mcp__claude-in-chrome__computer left_click');
  assert.equal(describeTool('mcp__claude-in-chrome__javascript_tool', { text: 'document.title' }), 'mcp__claude-in-chrome__javascript_tool document.title');
});

test('openOnHost refuses programs, folders for open, and paths outside the workspace', () => {
  const ws = mkdtempSync(join(tmpdir(), 'open-ws-'));
  writeFileSync(join(ws, 'run.sh'), 'echo hi');
  assert.throws(() => openOnHost(ws, 'run.sh', 'open'), /can't be opened/);
  assert.throws(() => openOnHost(ws, '../etc/passwd', 'open'), /outside the workspace|not found/);
});

test('a plan with no dependsOn is ordered: spec, then build, QA, fix, retest', async () => {
  const ids: Record<string, string> = {};
  const run: ClaudeRunner = async (o) => {
    if (o.tools === '') return { ok: true, costUsd: 0, structured: { reply: 'ok', delegations: [] } };
    if (o.prompt.includes('GOAL')) return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'planned', subtasks: [
      { key: 'qa2', agentId: ids.qa, title: 'QA retest', instructions: 'x' },
      { key: 'fix', agentId: ids.dev, title: 'Fix QA bugs', instructions: 'x' },
      { key: 'qa', agentId: ids.qa, title: 'Browser QA', instructions: 'x' },
      { key: 'mk', agentId: ids.mk, title: 'Marketing pack', instructions: 'x' },
      { key: 'dev', agentId: ids.dev, title: 'Build prototype', instructions: 'x' },
      { key: 'spec', agentId: ids.pm2, title: 'One-page spec', instructions: 'x' },
    ] } };
    await new Promise((r) => setTimeout(r, 400));
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'ok' } };
  };
  const { office, store } = setup(run);
  const pm = office.hire({ title: 'Project Manager', jobDescription: 'plans', kind: 'manager' });
  ids.pm2 = office.hire({ title: 'Product Manager', jobDescription: 'spec' }).id;
  ids.dev = office.hire({ title: 'Software Engineer', jobDescription: 'code' }).id;
  ids.qa = office.hire({ title: 'QA Engineer', jobDescription: 'test' }).id;
  ids.mk = office.hire({ title: 'Marketing Manager', jobDescription: 'copy' }).id;
  office.createTask(pm.id, 'Launch', 'GOAL: launch it');
  await wait(() => store.state.tasks.length === 7);
  const by = (t: string) => store.state.tasks.find((x) => x.title === t)!;
  const titles = (t: string) => by(t).dependsOn.map((id) => store.state.tasks.find((x) => x.id === id)!.title).sort();
  assert.deepEqual(titles('One-page spec'), []);
  assert.deepEqual(titles('Build prototype'), ['One-page spec']);
  assert.deepEqual(titles('Marketing pack'), ['One-page spec']);
  assert.deepEqual(titles('Browser QA'), ['Build prototype']);
  assert.deepEqual(titles('Fix QA bugs'), ['Browser QA']);
  assert.deepEqual(titles('QA retest'), ['Fix QA bugs']);
});

test('after two routing reviews the next one is final and may not route more work', async () => {
  let dev = '';
  const run: ClaudeRunner = async (o) => {
    if (o.tools === '') return { ok: true, costUsd: 0, structured: { reply: 'ok', delegations: [] } };
    if (o.prompt.includes('FINAL REVIEW')) return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'Project complete: done' } };
    if (o.prompt.includes('GOAL') || o.prompt.includes('current wave of tasks has settled')) return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'more', subtasks: [{ key: 'k', agentId: dev, title: 'Polish', instructions: 'x' }] } };
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'ok' } };
  };
  const { office, store } = setup(run);
  const pm = office.hire({ title: 'Project Manager', jobDescription: 'plans', kind: 'manager' });
  dev = office.hire({ title: 'Software Engineer', jobDescription: 'x' }).id;
  office.createTask(pm.id, 'Launch', 'GOAL: go');
  await wait(() => store.state.tasks.filter((t) => t.review && t.status === 'done').length === 3);
  await new Promise((r) => setTimeout(r, 100));
  const reviews = store.state.tasks.filter((t) => t.review);
  assert.equal(reviews.length, 3);
  assert.ok(reviews[2].instructions.includes('FINAL REVIEW'));
  assert.ok(!reviews[1].instructions.includes('FINAL REVIEW'));
});

test('the Boss can change an agent\'s model and skills when Akhil asks', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-skills-'));
  const dir = join(home, '.claude', 'skills', 'pdf');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: pdf\ndescription: PDFs\n---\nbody');
  let seen = '';
  const run: ClaudeRunner = async (o) => {
    seen = o.prompt;
    return { ok: true, costUsd: 0, structured: { reply: 'Done.', delegations: [], agentChanges: [{ agentId: agentId, model: 'haiku', skills: ['pdf', 'nope'] }] } };
  };
  let agentId = '';
  const store = new Store(null);
  const office = new Office({ store, run, workspace: join(tmpdir(), 'office-test-ws'), permissionMode: 'acceptEdits', skillsHome: home });
  const a = office.hire({ title: 'Engineer', jobDescription: 'x' });
  agentId = a.id;
  await office.chat('give the engineer the pdf skill and use the haiku model');
  assert.match(seen, /AVAILABLE SKILLS[\s\S]*- pdf/);
  assert.equal(a.model, 'haiku');
  assert.deepEqual(a.skills, ['pdf']);
  assert.match(store.state.chat.at(-1)!.text, /not installed, skipped: nope/);
});

test('agents can run on different providers in one team', async () => {
  const used: string[] = [];
  const mk = (name: string): ClaudeRunner => async (o) => { if (o.tools !== '') used.push(`${name}:${o.model}`); return { ok: true, costUsd: 0, structured: o.tools === '' ? { reply: 'ok', delegations: [] } : { status: 'done', summary: 'ok' } }; };
  const store = new Store(null);
  const office = new Office({ store, run: mk('claude'), runOpenai: mk('openai'), runGemini: mk('gemini'), workspace: join(tmpdir(), 'office-test-ws'), permissionMode: 'acceptEdits' });
  const a = office.hire({ title: 'Engineer', jobDescription: 'x' });
  const b = office.hire({ title: 'Writer', jobDescription: 'x', provider: 'gemini', model: 'gemini-pro' });
  assert.equal(b.provider, 'gemini');
  assert.equal(b.geminiModel, 'gemini-pro');
  office.createTask(a.id, 'one', 'x');
  office.createTask(b.id, 'two', 'x');
  await wait(() => used.length === 2);
  assert.ok(used.some((u) => u.startsWith('claude:')));
  assert.ok(used.includes('gemini:gemini-pro'));
  office.setAgentProvider(b.id, 'claude');
  assert.equal(b.provider, undefined);
  assert.throws(() => office.setAgentProvider(b.id, 'azure'));
});

test('the Boss can hire agents (with provider, model, skills), avoid duplicates, and delegate to them in the same turn', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-hire-skills-'));
  const dir = join(home, '.claude', 'skills', 'audit');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: audit\ndescription: Security audit\n---\nbody');
  let bossSchema: any;
  let bossSystem = '';
  let seenPrompt = '';
  let turn = 0;
  const run: ClaudeRunner = async (o) => {
    if (o.tools === '') {
      bossSchema = o.schema;
      bossSystem = o.systemPrompt ?? '';
      seenPrompt = o.prompt;
      turn++;
      if (turn === 1) {
        return {
          ok: true,
          costUsd: 0,
          structured: {
            reply: 'Hired the requested roles.',
            hires: [
              { key: 'sec', name: 'Iris', title: 'Security Engineer', jobDescription: 'Audits security and auth.', provider: 'gemini', model: 'gemini-4-argon-high', skills: ['audit', 'missing-skill'] },
              { name: 'Nora', title: 'UX/UI Designer', team: 'Product', jobDescription: 'Designs interfaces and flows.' },
            ],
            delegations: [
              { agentId: 'sec', title: 'Audit auth flow', instructions: 'Check authentication.' },
            ],
          },
        };
      }
      return {
        ok: true,
        costUsd: 0,
        structured: {
          reply: 'Checking roster.',
          hires: [
            { key: 'sec-dup', name: 'Iris', title: 'Security Engineer', jobDescription: 'Duplicate hire.' },
          ],
          delegations: [],
        },
      };
    }
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'audited' } };
  };
  const store = new Store(null);
  const office = new Office({ store, run, runGemini: run, workspace: join(tmpdir(), 'office-test-ws'), permissionMode: 'acceptEdits', skillsHome: home });
  await office.chat('hire a Security Engineer on gemini and a UX/UI Designer, and have security audit auth');
  assert.ok(bossSchema?.properties?.hires, 'BOSS_SCHEMA exposes hires');
  assert.match(bossSystem, /hires/);
  assert.match(seenPrompt, /AVAILABLE SKILLS[\s\S]*- audit/);
  assert.equal(store.state.agents.length, 2);
  const sec = store.state.agents.find((a) => a.title === 'Security Engineer')!;
  const ux = store.state.agents.find((a) => a.title === 'UX/UI Designer')!;
  assert.equal(sec.name, 'Iris');
  assert.equal(sec.team, 'Engineering');
  assert.equal(sec.provider, 'gemini');
  assert.equal(sec.geminiModel, 'gemini-4-argon-high');
  assert.deepEqual(sec.skills, ['audit']);
  assert.equal(ux.name, 'Nora');
  assert.equal(ux.team, 'Product');
  assert.equal(store.state.tasks.length, 1);
  assert.equal(store.state.tasks[0].agentId, sec.id);
  await wait(() => store.state.tasks[0].status === 'done');
  assert.match(store.state.chat.find((m) => m.from === 'boss')!.text, /Hired \*\*Iris\*\*[\s\S]*not installed, skipped: missing-skill/);
  await office.chat('hire Iris again');
  assert.equal(store.state.agents.length, 2, 'duplicate hire is skipped');
  assert.match(store.state.chat.at(-1)!.text, /already on the team/);
});

test('selectSkills ranks relevant skills ahead of alphabetical cutoff and deduplicates by name', () => {
  const filler = Array.from({ length: 120 }, (_, i) => ({
    name: `aaa-skill-${String(i).padStart(3, '0')}`,
    description: 'Unrelated generic helper.',
    source: 'plugin: test',
    path: `/tmp/${i}/SKILL.md`,
  }));
  const relevant = [
    { name: 'swiftui-expert', description: 'Build SwiftUI views for Apple platforms.', source: 'plugin: ios', path: '/tmp/s1/SKILL.md' },
    { name: 'xcode-security-audit', description: 'Audit security settings and attack surface.', source: 'plugin: sec', path: '/tmp/s2/SKILL.md' },
    { name: 'xcode-security-audit', description: 'User override for security auditing.', source: 'user', path: '/tmp/s2u/SKILL.md' },
    { name: 'ux-accessibility', description: 'WCAG accessibility and interface design review.', source: 'plugin: ux', path: '/tmp/s3/SKILL.md' },
  ];
  const picked = selectSkills([...filler, ...relevant], 'Hire iOS Engineer, Security Engineer, and UX Designer', 10);
  const names = picked.map((s) => s.name);
  assert.equal(picked.length, 10);
  assert.ok(names.includes('swiftui-expert'), 'iOS alias surfaces swiftui skill');
  assert.ok(names.includes('xcode-security-audit'), 'security surfaces audit skill');
  assert.ok(names.includes('ux-accessibility'), 'UX surfaces accessibility/design skill');
  assert.equal(picked.filter((s) => s.name === 'xcode-security-audit').length, 1, 'duplicate names are collapsed');
  assert.equal(picked.find((s) => s.name === 'xcode-security-audit')!.source, 'user', 'user skill wins over plugin');
});

test('Boss still receives AVAILABLE SKILLS when hiring is approved in a short follow-up like "try now"', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-followup-skills-'));
  const dir = join(home, '.claude', 'skills', 'xcode-security');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: xcode-security\ndescription: Security audit for iOS\n---\nbody');
  let lastPrompt = '';
  const run: ClaudeRunner = async (o) => {
    lastPrompt = o.prompt;
    return { ok: true, costUsd: 0, structured: { reply: 'Proposed Security Engineer role.', delegations: [] } };
  };
  const store = new Store(null);
  const office = new Office({ store, run, workspace: join(tmpdir(), 'office-test-ws'), permissionMode: 'acceptEdits', skillsHome: home });
  await office.chat('should we hire a Security Engineer?');
  await office.chat('try now');
  assert.match(lastPrompt, /AVAILABLE SKILLS[\s\S]*- xcode-security/);
});

test('cross-harness skills discovery includes Antigravity and workspace skills, and inlines pinned skills for Gemini/OpenAI workers', async () => {
  const home = mkdtempSync(join(tmpdir(), 'office-cross-skills-'));
  const ws = mkdtempSync(join(tmpdir(), 'office-ws-skills-'));
  mkdirSync(join(home, '.gemini', 'config', 'plugins', 'firebase', 'skills', 'fb-auth'), { recursive: true });
  writeFileSync(join(home, '.gemini', 'config', 'plugins', 'firebase', 'skills', 'fb-auth', 'SKILL.md'), '---\nname: fb-auth\ndescription: Firebase Auth\n---\nFIREBASE-AUTH-BODY');
  mkdirSync(join(ws, '.agents', 'skills', 'ws-rule'), { recursive: true });
  writeFileSync(join(ws, '.agents', 'skills', 'ws-rule', 'SKILL.md'), '---\nname: ws-rule\ndescription: Workspace rule\n---\nWORKSPACE-RULE-BODY');

  const discovered = listSkills(home, ws);
  assert.ok(discovered.some((s) => s.name === 'fb-auth' && s.source === 'antigravity: firebase'));
  assert.ok(discovered.some((s) => s.name === 'ws-rule' && s.source === 'workspace'));

  let geminiSys = '';
  const run: ClaudeRunner = async () => ({ ok: true, costUsd: 0, structured: { status: 'done', summary: 'ok' } });
  const runGemini: ClaudeRunner = async (o) => {
    geminiSys = o.appendSystemPrompt ?? '';
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'ok' } };
  };
  const store = new Store(null);
  const office = new Office({ store, run, runGemini, workspace: ws, permissionMode: 'acceptEdits', skillsHome: home });
  const a = office.hire({ title: 'Mobile Engineer', jobDescription: 'x', provider: 'gemini', skills: ['fb-auth', 'ws-rule'] });
  office.createTask(a.id, 'auth', 'setup auth');
  await wait(() => store.state.tasks[0].status === 'done');
  assert.match(geminiSys, /FIREBASE-AUTH-BODY/);
  assert.match(geminiSys, /WORKSPACE-RULE-BODY/);
});

test('bossProvider override, automatic Boss rate-limit failover, AVAILABLE MODELS, effort, and fires', async () => {
  let claudeBossCalls = 0;
  let geminiBossCalls = 0;
  let bossPrompt = '';
  const runClaude: ClaudeRunner = async (o) => {
    if (o.tools === '') {
      claudeBossCalls++;
      return { ok: false, costUsd: 0, error: "You've hit your 5-hour limit · resets 8pm (America/New_York)" };
    }
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'ok' } };
  };
  const runGemini: ClaudeRunner = async (o) => {
    if (o.tools === '') {
      geminiBossCalls++;
      bossPrompt = o.prompt;
      return {
        ok: true,
        costUsd: 0,
        structured: {
          reply: 'Rebalanced team.',
          delegations: [],
          agentChanges: [{ agentId: keepId, effort: 'high' }],
          fires: [dropId],
        },
      };
    }
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'ok' } };
  };
  const store = new Store(null);
  const office = new Office({ store, run: runClaude, runGemini, workspace: join(tmpdir(), 'office-test-ws'), permissionMode: 'acceptEdits' });
  const keep = office.hire({ name: 'Dev', title: 'Software Engineer', jobDescription: 'code' });
  const drop = office.hire({ name: 'Temp', title: 'Temp Helper', jobDescription: 'temp' });
  const keepId = keep.id, dropId = drop.id;

  // Primary provider is Claude, which hits a 5-hour rate limit -> Boss automatically fails over to Gemini!
  await office.chat('update models and remove Temp');
  assert.equal(claudeBossCalls, 1);
  assert.equal(geminiBossCalls, 1);
  assert.match(bossPrompt, /AVAILABLE MODELS[\s\S]*gemini-4-neon-high/);
  assert.equal(keep.effort, 'high');
  assert.ok(!store.state.agents.some((a) => a.id === dropId), 'fired agent removed');
  assert.ok(store.state.chat.some((m) => m.from === 'system' && m.text.includes('Boss failed over from claude to gemini')));

  // Setting bossProvider explicitly routes Boss directly to Gemini without hitting Claude
  office.setSettings({ bossProvider: 'gemini' });
  await office.chat('status');
  assert.equal(claudeBossCalls, 1, 'Claude was not called when bossProvider is gemini');
  assert.equal(geminiBossCalls, 2);
});

test('Claude runner hardening flags, skill-change fresh resume, structured artifacts, and legacy Gemini migration', async () => {
  const args = buildArgs({ prompt: 'p', model: 'sonnet', cwd: '.', effort: 'high', permissionPrompts: 'none', maxBudgetUsd: 1.25, fallbackModel: 'haiku', autoCompact: 250000 });
  assert.ok(args.includes('--effort') && args[args.indexOf('--effort') + 1] === 'high');
  assert.ok(args.includes('--permission-prompts') && args[args.indexOf('--permission-prompts') + 1] === 'none');
  assert.ok(args.includes('--max-budget-usd') && args[args.indexOf('--max-budget-usd') + 1] === '1.25');
  assert.ok(args.includes('--fallback-model') && args[args.indexOf('--fallback-model') + 1] === 'haiku');

  // Legacy saved state migrates retired Gemini 3.8 / Argon models cleanly
  const migrated = migrate({
    settings: { provider: 'gemini', claudeModel: 'claude-sonnet-5-5', openaiModel: '', geminiModel: 'gemini-4-argon', bossGeminiModel: 'gemini-3.8-flash' },
    agents: [{ id: 'a1', name: 'A', title: 'Dev', team: 'Engineering', jobDescription: 'x', kind: 'worker', model: '', geminiModel: 'gemini-3.8-pro', skills: [], hiredAt: '' }],
    tasks: [], questions: [], chat: [], usage: { calls: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, byDay: {} },
  });
  assert.equal(migrated.settings.geminiModel, 'gemini-4-carbon-medium');
  assert.equal(migrated.settings.bossGeminiModel, 'gemini-4-hydrogen-medium');
  assert.equal(migrated.agents[0].geminiModel, 'gemini-4-carbon-medium');

  // Structured artifacts flow to dependent tasks, and changing skills while waiting_input starts a fresh session on resume
  const seenResumes: (string | undefined)[] = [];
  const seenPrompts: string[] = [];
  let callNum = 0;
  const run: ClaudeRunner = async (o) => {
    if (o.tools === '') return { ok: true, costUsd: 0, structured: { action: 'escalate', question: 'Confirm?' } };
    callNum++;
    seenResumes.push(o.resume);
    seenPrompts.push(o.prompt);
    if (callNum === 1) return { ok: true, sessionId: 'sess-1', costUsd: 0, structured: { status: 'needs_input', summary: '', question: 'Confirm?' } };
    if (callNum === 2) return { ok: true, sessionId: 'sess-2', costUsd: 0, structured: { status: 'done', summary: 'built', artifacts: ['./src/login.ts', 'docs/auth.md'] } };
    return { ok: true, costUsd: 0, structured: { status: 'done', summary: 'verified' } };
  };
  const store = new Store(null);
  const office = new Office({ store, run, workspace: join(tmpdir(), 'office-test-ws'), permissionMode: 'acceptEdits' });
  office.setSettings({ budgetUsd: 2.5 });
  const dev = office.hire({ title: 'Software Engineer', jobDescription: 'code', effort: 'high' });
  const qa = office.hire({ title: 'QA Engineer', jobDescription: 'test' });
  const [t1, t2] = office.createBatch([
    { key: 'b', agentId: dev.id, title: 'Build auth', instructions: 'x' },
    { key: 'q', agentId: qa.id, title: 'Verify auth', instructions: 'x', dependsOn: ['b'] },
  ]);
  await wait(() => store.state.questions.length === 1);
  // Pinning a new skill while paused invalidates the frozen session snapshot -> resumes fresh
  office.setAgentSkills(dev.id, ['new-skill']);
  office.answer(store.state.questions[0].id, 'Yes');
  await wait(() => t2.status === 'done');
  assert.equal(seenResumes[1], undefined, 'config change forced a fresh session instead of stale snapshot resume');
  assert.deepEqual(t1.artifacts, ['src/login.ts', 'docs/auth.md']);
  assert.match(seenPrompts[2], /\[files: src\/login\.ts, docs\/auth\.md\]/);
});

test('3D office module parses cleanly, resolves vendored Three.js addons, and exposes accessible HUD controls', () => {
  const root = join(import.meta.dirname, '..');
  const jsPath = join(root, 'public', 'office3d.js');
  const htmlPath = join(root, 'public', 'index.html');
  execFileSync(process.execPath, ['--check', jsPath]);

  const src = readFileSync(jsPath, 'utf8');
  const html = readFileSync(htmlPath, 'utf8');

  // Every `three/addons/...` import must exist inside node_modules/three/examples/jsm/
  const addonImports = [...src.matchAll(/from\s+['"]three\/addons\/([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(addonImports.length >= 3, 'imports OrbitControls, RoomEnvironment, and RoundedBoxGeometry');
  for (const rel of addonImports) {
    assert.ok(existsSync(join(root, 'node_modules', 'three', 'examples', 'jsm', rel)), `missing Three.js addon: ${rel}`);
  }

  // Preserves Window.Office3D integration contract, presets, themes, WCAG pause button, and offscreen pausing
  assert.match(src, /window\.Office3D\s*=\s*\{\s*el,\s*update(?:,\s*syncAppTheme)?\s*\}/);
  for (const cam of ['all', 'exec', 'studio', 'cafe']) assert.match(src, new RegExp(`data-cam="${cam}"`));
  assert.match(src, /data-act="theme"/);
  assert.match(src, /data-act="motion"/);
  assert.match(src, /contentvisibilityautostatechange/);
  assert.match(src, /IntersectionObserver/);
  assert.match(src, /a\.say !== 'zzz'/);
  assert.match(html, /content-visibility:auto/);
  assert.match(html, /meta name="color-scheme" content="light dark"/);
  assert.match(html, /id="limitsPanel"\s+popover="auto"/);
  assert.match(html, /id="themeBtn"/);
});

test('BOSS_SCHEMA never puts an empty string inside any enum (Gemini GenerateContent validation) and "default" resets effort/provider', async () => {
  const walk = (node: unknown, path = 'BOSS_SCHEMA') => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray((node as any).enum)) {
      for (const [i, v] of (node as any).enum.entries()) {
        assert.notEqual(v, '', `${path}.enum[${i}] must not be empty string`);
      }
    }
    for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`);
  };
  walk(BOSS_SCHEMA);

  let agentId = '';
  const run: ClaudeRunner = async () => ({
    ok: true,
    costUsd: 0,
    structured: {
      reply: 'Reset overrides.',
      delegations: [],
      agentChanges: [{ agentId, effort: 'default', provider: 'default' }],
    },
  });
  const { office } = setup(run);
  const a = office.hire({ name: 'Dev', title: 'Software Engineer', jobDescription: 'code', provider: 'gemini', effort: 'high' });
  agentId = a.id;
  assert.equal(a.provider, 'gemini');
  assert.equal(a.effort, 'high');
  await office.chat('reset Dev overrides');
  assert.equal(a.provider, undefined);
  assert.equal(a.effort, undefined);
});

test('multi-provider usage limits parsers handle Antigravity JSON, Codex rateLimits, and active/expired Claude windows', () => {
  const agy = parseAgyUsage(JSON.stringify({
    command: {
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { window: 'weekly', remaining_fraction: 0.91, reset_time: '2026-12-23T20:07:47Z' },
              { window: '5h', remaining_fraction: 0.69, reset_time: '2026-12-17T01:07:47Z' },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { window: '5h', remaining_fraction: 1, reset_time: '2026-12-17T02:55:26Z' },
              { window: 'weekly', remaining_fraction: 1, reset_time: '2026-12-23T21:55:26Z' },
            ],
          },
        ],
      },
    },
  }));
  assert.equal(agy.length, 2);
  assert.equal(agy[0].name, 'Gemini Models');
  assert.equal(agy[0].windows[0].label, '5 hour');
  assert.equal(agy[0].windows[0].usedPct, 31);
  assert.equal(agy[0].windows[1].label, 'Weekly');
  assert.equal(agy[0].windows[1].usedPct, 9);

  const codex = parseCodexRateLimits({
    rateLimits: { planType: 'free', primary: { usedPercent: 0, windowDurationMins: 43200, resetsAt: 1800050161 }, secondary: null },
  });
  assert.equal(codex.plan, 'ChatGPT Free');
  assert.equal(codex.groups[0].windows[0].label, '30 day');
  assert.equal(codex.groups[0].windows[0].usedPct, 0);
  assert.equal(windowLabel(10080), 'Weekly');
  assert.equal(windowLabel(300), '5 hour');

  const nowMs = 1_800_000_000_000;
  const active = claudeWindows({
    five_hour: { utilization: 0.99, resetsAt: 1_800_010_000 },
    seven_day: { utilization: 0.38, resetsAt: 1_800_300_000 },
  }, nowMs);
  assert.equal(active[0].usedPct, 99);
  assert.equal(active[0].resetsAt, 1_800_010_000_000);
  assert.equal(active[1].usedPct, 38);

  const expired = claudeWindows({
    five_hour: { utilization: 1, resetsAt: 1_799_999_000 },
    seven_day: { utilization: 0.38, resetsAt: 1_800_300_000 },
  }, nowMs);
  assert.equal(expired[0].usedPct, 0, 'expired 5h window resets to 0%');
  assert.equal(expired[0].resetsAt, undefined);
  assert.equal(expired[1].usedPct, 38);
});
