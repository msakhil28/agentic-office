import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Topic files live in <workspace>/memory/*.md; each agent's private notes in <workspace>/memory/agents/<id>.md. */
export const TOPIC_DIR = 'memory';
export const AGENT_NOTES_DIR = 'memory/agents';
/** Most characters of retrieved topic entries that go into a task prompt (separate from the MEMORY.md tail cap). */
export const TOPIC_PROMPT_CAP = 1500;
/** Most characters of an agent's own notes (the newest end of its file) that go into its task prompt. */
export const AGENT_NOTES_PROMPT_CAP = 1000;

/** Marks memory/ as the office's own folder, so a project's unrelated memory/ folder is never read into prompts. */
export const TOPIC_MARKER = '.office-memory';

export const AGENT_NOTES_TEMPLATE = '# Private notes\n\nShort bullets about your own role-specific learnings. Not shown to other agents.\n\n';

/**
 * Creates memory/ (with the marker) and memory/agents/ (git-ignored, so agent notes never end up in commits).
 * A memory/ folder that existed before without the marker belongs to the project: it is left unmarked and not read.
 */
export function ensureMemoryDirs(workspace: string): void {
  try {
    const dir = join(workspace, TOPIC_DIR);
    if (!existsSync(dir)) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, TOPIC_MARKER), 'Topic memory for the Agentic office. Move this file out to stop the office reading this folder.\n'); }
    mkdirSync(join(workspace, AGENT_NOTES_DIR), { recursive: true });
    const ignore = join(workspace, AGENT_NOTES_DIR, '.gitignore');
    if (!existsSync(ignore)) writeFileSync(ignore, '# private agent notes stay out of git\n*\n');
  } catch {
    // read-only folder: agents just work without it
  }
}

const STOPWORDS = new Set((
  'the and for are but not you your with this that these those from have has had was were will would should could can may might ' +
  'into onto over under about after before then than there their they them its our out any all each some such only also just ' +
  'use used using how what when where which while who why does did done get got let make made one two new per via'
).split(' '));

/** Lowercase words of 3+ letters/digits, minus stopwords. */
export function keywords(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w.length >= 3 && !STOPWORDS.has(w)) out.add(w);
  return out;
}

export interface MemoryEntry {
  /** Source file name, e.g. decisions.md. */
  file: string;
  /** The bullet or paragraph as written. */
  text: string;
  /** Nearest heading above it, used only for scoring. */
  heading: string;
}

const BULLET = /^\s*[-*•]\s+/;

/** Splits Markdown into bullets (with their indented continuation lines) and paragraphs, remembering the heading above each. */
export function splitEntries(text: string, file = ''): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  let heading = '', cur: string[] = [], curIsBullet = false;
  const flush = () => {
    const t = cur.join('\n').trim();
    if (t) entries.push({ file, text: t, heading });
    cur = []; curIsBullet = false;
  };
  for (const line of text.split('\n')) {
    if (/^#{1,6}\s/.test(line)) { flush(); heading = line.replace(/^#+\s*/, '').trim(); continue; }
    if (!line.trim()) { flush(); continue; }
    if (BULLET.test(line)) { flush(); cur = [line]; curIsBullet = true; continue; }
    if (curIsBullet && /^\s/.test(line)) { cur.push(line); continue; }
    if (curIsBullet) flush();
    cur.push(line);
  }
  flush();
  return entries;
}

const entryWords = (e: MemoryEntry) => keywords(`${e.heading}\n${e.text}`);

/**
 * Sum of the query keywords that appear in the entry (or its heading), each weighted by how rare it is across
 * all entries (`weight`, default 1 each). Without weights it is the number of distinct matching keywords.
 */
export function scoreEntry(entry: MemoryEntry, query: Set<string>, weight?: Map<string, number>): number {
  const words = entryWords(entry);
  let n = 0;
  for (const q of query) if (words.has(q)) n += weight?.get(q) ?? 1;
  return n;
}

/**
 * Rarity weight per query word: log((N + 1) / (df + 1)) + 1. With 4+ entries, a word found in more than half of
 * them is too generic to pick entries and gets weight 0.
 */
export function queryWeights(entries: MemoryEntry[], query: Set<string>): Map<string, number> {
  const df = new Map<string, number>();
  for (const e of entries) for (const w of entryWords(e)) if (query.has(w)) df.set(w, (df.get(w) ?? 0) + 1);
  const n = entries.length, out = new Map<string, number>();
  for (const q of query) {
    const d = df.get(q) ?? 0;
    out.set(q, n >= 4 && d > n / 2 ? 0 : Math.log((n + 1) / (d + 1)) + 1);
  }
  return out;
}

const norm = (s: string) => s.replace(BULLET, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Highest-scoring entries first (rare words count more; ties keep file and document order); zero-score entries are dropped. */
export function rankEntries(entries: MemoryEntry[], query: Set<string>): MemoryEntry[] {
  const weight = queryWeights(entries, query);
  return entries
    .map((e, i) => ({ e, i, s: scoreEntry(e, query, weight) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.e);
}

/** Reads the .md files directly inside <workspace>/memory (not agent notes). Empty when the folder is missing or not the office's (no marker). */
export function readTopicEntries(workspace: string): MemoryEntry[] {
  try {
    const dir = join(workspace, TOPIC_DIR);
    if (!existsSync(join(dir, TOPIC_MARKER))) return [];
    const out: MemoryEntry[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!e.isFile() || !e.name.toLowerCase().endsWith('.md')) continue;
      try { out.push(...splitEntries(readFileSync(join(dir, e.name), 'utf8'), e.name)); } catch { /* unreadable file */ }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Topic entries most relevant to `query`, as prompt lines labelled with their file, within `cap` characters.
 * Entries already present in `tail` (the MEMORY.md text going into the same prompt) are skipped.
 */
export function topicNote(workspace: string, query: string, tail = '', cap = TOPIC_PROMPT_CAP): string {
  try {
    const q = keywords(query);
    if (!q.size) return '';
    const seen = new Set(splitEntries(tail).map((e) => norm(e.text)));
    const lines: string[] = [];
    let used = 0;
    for (const e of rankEntries(readTopicEntries(workspace), q)) {
      const body = norm(e.text);
      if (seen.has(body)) continue;
      let line = `- [${e.file}] ${e.text.replace(BULLET, '').replace(/\s+/g, ' ').trim()}`;
      if (line.length > cap) line = line.slice(0, Math.max(0, cap - 3)) + '...';
      if (used + line.length + 1 > cap) continue;
      lines.push(line);
      used += line.length + 1;
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

/** Path of an agent's private notes, relative to the workspace. Ids only contain [\w-]; anything else is replaced. */
export const agentNotesRel = (agentId: string): string => `${AGENT_NOTES_DIR}/${agentId.replace(/[^\w-]/g, '_')}.md`;

/** Creates the agent's notes file if it does not exist (never overwrites). */
export function ensureAgentNotes(workspace: string, agentId: string): void {
  try {
    const file = join(workspace, agentNotesRel(agentId));
    if (existsSync(file)) return;
    ensureMemoryDirs(workspace);
    writeFileSync(file, AGENT_NOTES_TEMPLATE, { flag: 'wx' });
  } catch {
    // read-only folder or a concurrent create: the agent just works without notes
  }
}

/** Newest `cap` characters of the agent's own notes ('' when none). */
export function readAgentNotes(workspace: string, agentId: string, cap = AGENT_NOTES_PROMPT_CAP): string {
  try {
    const text = readFileSync(join(workspace, agentNotesRel(agentId)), 'utf8').replace(AGENT_NOTES_TEMPLATE, '').trim();
    return text.length > cap ? '...' + text.slice(-cap) : text;
  } catch {
    return '';
  }
}

/** Moves a departing agent's notes into .trash/ so a later agent never inherits them (nothing is deleted). */
export function trashAgentNotes(workspace: string, agentId: string): void {
  try {
    const file = join(workspace, agentNotesRel(agentId));
    if (!existsSync(file)) return;
    mkdirSync(join(workspace, '.trash'), { recursive: true });
    let dest = join(workspace, '.trash', `agent-notes-${agentId.replace(/[^\w-]/g, '_')}.md`);
    if (existsSync(dest)) dest = dest.replace(/\.md$/, `-${Date.now()}.md`);
    renameSync(file, dest);
  } catch {
    // best effort
  }
}

/** Today as YYYY-MM-DD in local time (toISOString would give the UTC date). */
const localDate = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const topicSlug = (name: unknown): string =>
  String(name ?? '').toLowerCase().replace(/\.md$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'archive';

/**
 * Moves the older bullets of MEMORY.md into memory/<topic>.md, keeping the newest bullets that fit in `keepChars`
 * (the newest bullet is always kept, however long). Headings, paragraphs and the header stay where they are.
 * Content is only moved, never dropped: the topic file is written before MEMORY.md is replaced, and the move is
 * redone if an agent edited MEMORY.md while it was being worked out.
 */
export function archiveMemory(workspace: string, memoryFile: string, topic: unknown, keepChars: number): { topic: string; moved: number; kept: number } {
  const path = join(workspace, memoryFile);
  const slug = topicSlug(topic);
  for (let attempt = 0; attempt < 3; attempt++) {
    let before: string;
    try { before = readFileSync(path, 'utf8'); } catch { return { topic: slug, moved: 0, kept: 0 }; }
    // segments: a bullet with its indented continuation lines, or any other single line
    const segs: { text: string; bullet: boolean }[] = [];
    for (const line of before.split('\n')) {
      const last = segs[segs.length - 1];
      if (!BULLET.test(line) && line.trim() && /^\s/.test(line) && last?.bullet) last.text += '\n' + line.replace(/\s+$/, '');
      else segs.push({ text: line.replace(/\s+$/, ''), bullet: BULLET.test(line) });
    }
    const first = segs.findIndex((x) => x.bullet);
    const bullets = segs.flatMap((x, i) => (x.bullet ? [i] : []));
    if (first < 0) return { topic: slug, moved: 0, kept: 0 };
    let size = segs.slice(first).reduce((n, x) => n + (x.bullet ? 0 : x.text.length + 1), 0), keepFrom = bullets.length;
    while (keepFrom > 0 && (keepFrom === bullets.length || size + segs[bullets[keepFrom - 1]].text.length + 1 <= keepChars)) size += segs[bullets[--keepFrom]].text.length + 1;
    if (keepFrom === 0) return { topic: slug, moved: 0, kept: bullets.length };
    const moving = new Set(bullets.slice(0, keepFrom));
    const old = [...moving].map((i) => segs[i].text);
    const after = segs.filter((_, i) => !moving.has(i)).map((x) => x.text).join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '') + '\n';
    mkdirSync(join(workspace, TOPIC_DIR), { recursive: true });
    const dest = join(workspace, TOPIC_DIR, `${slug}.md`);
    const existing = existsSync(dest) && readFileSync(dest, 'utf8').trim();
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, after);
    // checked last, right before the swap, so an append by an agent meanwhile is never overwritten
    try { if (readFileSync(path, 'utf8') !== before) continue; } catch { continue; } // edited meanwhile: start over
    appendFileSync(dest, `${existing ? '\n' : `# ${slug}\n\n`}## Archived from ${memoryFile} on ${localDate()}\n\n${old.join('\n')}\n`);
    renameSync(tmp, path);
    return { topic: slug, moved: old.length, kept: bullets.length - old.length };
  }
  try { mkdirSync(join(workspace, '.trash'), { recursive: true }); renameSync(`${path}.tmp-${process.pid}`, join(workspace, '.trash', `MEMORY.md.unsaved-${Date.now()}`)); } catch { /* no leftover */ }
  throw new Error('MEMORY.md keeps changing; try again');
}
