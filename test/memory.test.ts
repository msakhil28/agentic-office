process.env.ANSWER_BATCH_MS = '0';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/store.ts';
import { Office, MEMORY_PROMPT_CAP } from '../server/office.ts';
import type { RunOptions } from '../server/claude.ts';
import { keywords, splitEntries, rankEntries, topicNote, archiveMemory, readAgentNotes, ensureMemoryDirs, TOPIC_MARKER, TOPIC_PROMPT_CAP, AGENT_NOTES_PROMPT_CAP } from '../server/memory.ts';

const ws = () => mkdtempSync(join(tmpdir(), 'office-mem-'));
const topic = (dir: string, name: string, text: string) => { ensureMemoryDirs(dir); writeFileSync(join(dir, 'memory', name), text); };

test('keywords drop stopwords, short words and case', () => {
  assert.deepEqual([...keywords('The Deploy of API to AWS, using the staging URL!')].sort(), ['api', 'aws', 'deploy', 'staging', 'url']);
});

test('entries are split into bullets and paragraphs and scored by keyword overlap', () => {
  const e = splitEntries('# Deploy\n- Staging deploy uses vercel\n  with the preview flag\n- Unrelated colour palette\n\nPlain paragraph about databases\n', 'd.md');
  assert.equal(e.length, 3);
  assert.match(e[0].text, /preview flag/);
  const ranked = rankEntries(e, keywords('fix the vercel staging deploy'));
  assert.equal(ranked[0], e[0]);
  assert.ok(!ranked.includes(e[1]) || ranked.indexOf(e[1]) > 0);
  assert.equal(rankEntries(e, keywords('zebra')).length, 0, 'zero-score entries are dropped');
  // the heading counts toward the score
  assert.ok(rankEntries(e, keywords('deploy')).includes(e[1]));
});

test('topicNote ranks, labels with the source file and respects the cap', () => {
  const dir = ws();
  topic(dir, 'commands.md', '- Run tests with npm test\n- Lint with npm run lint and fix the lint warnings\n');
  topic(dir, 'decisions.md', '- We chose postgres for the database\n- Lint warnings are errors in CI\n');
  const out = topicNote(dir, 'fix lint warnings', '');
  const lines = out.split('\n');
  assert.match(lines[0], /^- \[commands\.md\] Lint with npm run lint/, 'two matching words rank first');
  assert.match(lines[1], /^- \[decisions\.md\] Lint warnings are errors/);
  assert.ok(!out.includes('postgres'));
  const small = topicNote(dir, 'fix lint warnings', '', 60);
  assert.ok(small.length <= 60, `capped, got ${small.length}`);
  topic(dir, 'big.md', Array.from({ length: 200 }, (_, i) => `- lint fact number ${i} with some padding text`).join('\n'));
  assert.ok(topicNote(dir, 'lint', '').length <= TOPIC_PROMPT_CAP);
});

test('topic entries already shown in the MEMORY.md tail are skipped', () => {
  const dir = ws();
  topic(dir, 'decisions.md', '- Use pnpm for installs\n- Use vitest for unit tests\n');
  const out = topicNote(dir, 'pnpm vitest installs', '# Shared memory\n- Use pnpm for installs\n');
  assert.ok(!out.includes('pnpm'));
  assert.match(out, /vitest/);
});

test('a missing, empty or unreadable memory/ folder gives nothing and never throws', () => {
  const dir = ws();
  assert.equal(topicNote(dir, 'anything useful here', ''), '');
  ensureMemoryDirs(dir);
  assert.equal(topicNote(dir, 'anything useful here', ''), '');
  writeFileSync(join(dir, 'memory', 'notes.txt'), '- not markdown lint');
  mkdirSync(join(dir, 'memory', 'sub.md'));
  assert.equal(topicNote(dir, 'lint', ''), '');
  assert.equal(topicNote('/definitely/not/here', 'lint', ''), '');
  assert.equal(readAgentNotes(dir, 'agent_x'), '');
});

test('agent notes: only the newest part is read, and agent A never reaches agent B', async () => {
  const dir = ws();
  const prompts: Record<string, string[]> = {};
  const run = async (o: RunOptions) => {
    if (o.tools !== '') (prompts[o.prompt.match(/Task from the Boss.*?: (\S+)/)?.[1] ?? '?'] ??= []).push(o.prompt);
    return { ok: true, structured: { status: 'done', report: 'ok' }, costUsd: 0 };
  };
  const office = new Office({ store: new Store(null), run, workspace: dir, permissionMode: 'acceptEdits' });
  assert.ok(existsSync(join(dir, 'memory', 'agents')), 'memory/agents is created with the workspace');
  const a = office.hire({ name: 'Dev', title: 'Software Engineer', team: 'Engineering', jobDescription: 'x' });
  const b = office.hire({ name: 'Dev', title: 'Software Engineer', team: 'Engineering', jobDescription: 'x' }); // same name
  office.createTask(a.id, 'taskA', 'first');
  await new Promise((r) => setTimeout(r, 50));
  const fileA = join(dir, 'memory', 'agents', `${a.id}.md`);
  assert.ok(existsSync(fileA), 'notes are created lazily on first task');
  writeFileSync(fileA, readFileSync(fileA, 'utf8') + '- SECRET-A prefers tabs\n');
  office.createTask(a.id, 'taskA2', 'again');
  office.createTask(b.id, 'taskB', 'other');
  await new Promise((r) => setTimeout(r, 100));
  assert.match(prompts.taskA2[0], /private notes[\s\S]*SECRET-A prefers tabs/);
  assert.ok(!prompts.taskB[0].includes('SECRET-A'));
  assert.match(prompts.taskB[0], /private notes/, 'B still told where to write');
  // old notes can't be inherited: firing moves them to .trash and a same-named hire has a new id
  office.fire(a.id);
  assert.ok(!existsSync(fileA));
  assert.ok(readdirSync(join(dir, '.trash')).some((f) => f.includes(a.id)));
  const c = office.hire({ name: 'Dev', title: 'Software Engineer', team: 'Engineering', jobDescription: 'x' });
  office.createTask(c.id, 'taskC', 'new');
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(!prompts.taskC[0].includes('SECRET-A'));
});

test('agent notes prompt is capped to the newest characters', () => {
  const dir = ws();
  mkdirSync(join(dir, 'memory', 'agents'), { recursive: true });
  writeFileSync(join(dir, 'memory', 'agents', 'a1.md'), '- OLD\n' + '- filler line\n'.repeat(300) + '- NEWEST\n');
  const n = readAgentNotes(dir, 'a1');
  assert.ok(n.length <= AGENT_NOTES_PROMPT_CAP + 3);
  assert.ok(n.includes('NEWEST') && !n.includes('OLD'));
});

test('task prompts combine the MEMORY.md tail with topic entries, deduped and not requiring MEMORY.md', async () => {
  const dir = ws();
  const prompts: string[] = [];
  const run = async (o: RunOptions) => { if (o.tools !== '') prompts.push(o.prompt); return { ok: true, structured: { status: 'done', report: 'ok' }, costUsd: 0 }; };
  const office = new Office({ store: new Store(null), run, workspace: dir, permissionMode: 'acceptEdits' });
  const a = office.hire({ name: 'D', title: 'Software Engineer', team: 'Engineering', jobDescription: 'x' });
  topic(dir, 'commands.md', '- Deploy staging with make stage\n- Build docs with make docs\n');
  writeFileSync(join(dir, 'MEMORY.md'), readFileSync(join(dir, 'MEMORY.md'), 'utf8') + '- Build docs with make docs\n');
  office.createTask(a.id, 'Deploy to staging', 'build docs and deploy');
  await new Promise((r) => setTimeout(r, 50));
  assert.match(prompts[0], /Related older notes from memory\/[\s\S]*\[commands\.md\] Deploy staging with make stage/);
  assert.equal((prompts[0].match(/Build docs with make docs/g) ?? []).length, 1, 'already in the tail, so not repeated');
  assert.ok(MEMORY_PROMPT_CAP === 2000 && TOPIC_PROMPT_CAP === 1500 && AGENT_NOTES_PROMPT_CAP === 1000);
});

test('archiveMemory moves older bullets into a topic file and loses nothing', () => {
  const dir = ws();
  const bullets = Array.from({ length: 40 }, (_, i) => `- fact ${i} ${'x'.repeat(40)}`);
  writeFileSync(join(dir, 'MEMORY.md'), '# Shared memory\n\nIntro line.\n\n' + bullets.join('\n') + '\n');
  const r = archiveMemory(dir, 'MEMORY.md', 'Old Facts!', 500);
  assert.equal(r.topic, 'old-facts');
  assert.ok(r.moved > 0 && r.moved + r.kept === 40);
  const mem = readFileSync(join(dir, 'MEMORY.md'), 'utf8'), arch = readFileSync(join(dir, 'memory', 'old-facts.md'), 'utf8');
  assert.ok(mem.includes('Intro line.') && mem.includes('fact 39') && !mem.includes('fact 0 '));
  assert.ok(arch.includes('fact 0 ') && !arch.includes('fact 39'));
  for (const b of bullets) assert.ok(mem.includes(b) || arch.includes(b), `kept ${b}`);
  const again = archiveMemory(dir, 'MEMORY.md', 'old-facts', 500);
  assert.equal(again.moved, 0);
  writeFileSync(join(dir, 'MEMORY.md'), mem + '- fact 99 ' + 'y'.repeat(600) + '\n');
  archiveMemory(dir, 'MEMORY.md', 'old-facts', 500);
  assert.equal((readFileSync(join(dir, 'memory', 'old-facts.md'), 'utf8').match(/^# old-facts/gm) ?? []).length, 1, 'appends, no second title');
});

test('archiveMemory keeps an oversized newest bullet, leaves headings in place, and tolerates a missing file', () => {
  const dir = ws();
  assert.deepEqual(archiveMemory(dir, 'MEMORY.md', 'x', 500), { topic: 'x', moved: 0, kept: 0 }, 'missing file is not an error');
  const big = '- BIG ' + 'z'.repeat(900);
  writeFileSync(join(dir, 'MEMORY.md'), `# Shared memory\n\n- old one\n\n## Section heading\n\n- old two\n  continued line\n${big}\n`);
  const r = archiveMemory(dir, 'MEMORY.md', 'a', 500);
  const mem = readFileSync(join(dir, 'MEMORY.md'), 'utf8'), arch = readFileSync(join(dir, 'memory', 'a.md'), 'utf8');
  assert.equal(r.moved, 2);
  assert.ok(mem.includes(big), 'newest bullet stays even though it exceeds the cap');
  assert.ok(mem.includes('## Section heading') && !arch.includes('Section heading'), 'headings are not archived');
  assert.ok(arch.includes('- old two\n  continued line') && arch.includes('- old one') && !arch.includes('BIG'));
});

test('a memory/ folder the project already had is never read, and agent notes are git-ignored', () => {
  const dir = ws();
  mkdirSync(join(dir, 'memory'));
  writeFileSync(join(dir, 'memory', 'design.md'), '- lint rules for the memory allocator\n');
  ensureMemoryDirs(dir);
  assert.ok(!existsSync(join(dir, 'memory', TOPIC_MARKER)), 'a foreign folder is not marked');
  assert.equal(topicNote(dir, 'lint rules', ''), '');
  assert.match(readFileSync(join(dir, 'memory', 'agents', '.gitignore'), 'utf8'), /^\*$/m);
  const fresh = ws();
  ensureMemoryDirs(fresh);
  assert.ok(existsSync(join(fresh, 'memory', TOPIC_MARKER)));
});

test('dedup against the tail compares whole entries, not substrings', () => {
  const dir = ws();
  topic(dir, 'decisions.md', '- Use pnpm\n');
  assert.match(topicNote(dir, 'pnpm', '- Use pnpm workspaces for the monorepo\n'), /\[decisions\.md\] Use pnpm$/);
  assert.equal(topicNote(dir, 'pnpm', '- Use pnpm\n'), '');
});

test('generic words found in most entries do not pull entries in; rare words rank first', () => {
  const e = splitEntries('- test file layout\n- test runner config\n- test fixtures live here\n- test data cleanup\n- staging deploy test\n', 'x.md');
  assert.equal(rankEntries(e, keywords('test')).length, 0, 'a word in most entries is ignored');
  const r = rankEntries(e, keywords('test staging'));
  assert.equal(r.length, 1);
  assert.match(r[0].text, /staging/);
});
