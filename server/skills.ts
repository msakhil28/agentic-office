import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename, dirname } from 'node:path';

export interface Skill {
  name: string;
  description: string;
  source: string;
  path: string;
}

/** Strips YAML quotes and decodes their escapes: '' inside single quotes, \" and \\ inside double quotes. */
export function unquote(v: string): string {
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'").trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1).replace(/\\(["\\])/g, '$1').trim();
  return v.trim();
}

export function parseFrontmatter(text: string): Record<string, string> {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const out: Record<string, string> = {};
  if (!m) return out;
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^[>|][+-]?$/.test(v)) {
      v = '';
      while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) v += ` ${lines[++i].trim()}`;
    }
    out[kv[1]] = unquote(v);
  }
  return out;
}

function findSkillFiles(dir: string, depth = 0, acc: string[] = []): string[] {
  if (depth > 8 || !existsSync(dir)) return acc;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (e === 'node_modules' || e === '.git') continue;
    const p = join(dir, e);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) findSkillFiles(p, depth + 1, acc);
    else if (e === 'SKILL.md') acc.push(p);
  }
  return acc;
}

/** Lists skills installed across workspace, Claude Code, and Antigravity (`~/.gemini/config`). */
export function listSkills(home = homedir(), workspace?: string): Skill[] {
  const roots: [string, string][] = [
    ...(workspace ? [[join(workspace, '.claude', 'skills'), 'workspace'], [join(workspace, '.agents', 'skills'), 'workspace']] as [string, string][] : []),
    [join(home, '.claude', 'skills'), 'user'],
    [join(home, '.gemini', 'config', 'skills'), 'antigravity'],
    [join(home, '.claude', 'plugins'), 'plugin'],
    [join(home, '.gemini', 'config', 'plugins'), 'antigravity-plugin'],
  ];
  const seen = new Map<string, Skill>();
  for (const [root, kind] of roots) {
    for (const file of findSkillFiles(root)) {
      let fm: Record<string, string>;
      try {
        fm = parseFrontmatter(readFileSync(file, 'utf8'));
      } catch {
        continue;
      }
      const dir = dirname(file);
      const name = fm.name || basename(dir);
      const claudePlugin = kind === 'plugin' ? file.match(/plugins\/(?:cache|marketplaces)\/([^/]+)/)?.[1] : undefined;
      const agyPlugin = kind === 'antigravity-plugin' ? file.match(/config\/plugins\/([^/]+)/)?.[1] : undefined;
      const source = claudePlugin ? `plugin: ${claudePlugin}` : agyPlugin ? `antigravity: ${agyPlugin}` : kind;
      if (!seen.has(`${source}/${name}`)) seen.set(`${source}/${name}`, { name, description: fm.description ?? '', source, path: file });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const SKILL_STOPWORDS = new Set((
  'the and for are but not you your with this that these those from have has had was were will would should could can may might ' +
  'into onto over under about after before then than there their they them its our out any all each some such only also just ' +
  'use used using how what when where which while who why does did done get got let make made one two three four new per via ' +
  'now try add yes please need needs want give set best more approved role roles hire hires hiring agent agents team roster model models skill skills boss akhil'
).split(' '));

const ROLE_ALIASES: Record<string, string[]> = {
  ios: ['swift', 'swiftui', 'xcode', 'apple', 'uikit'],
  mobile: ['ios', 'swift', 'swiftui', 'xcode', 'android', 'mobile'],
  iphone: ['ios', 'swift', 'swiftui', 'xcode'],
  android: ['kotlin', 'gradle', 'android'],
  ux: ['design', 'accessibility', 'frontend', 'wcag', 'ui', 'interface'],
  ui: ['design', 'accessibility', 'frontend', 'css', 'ux', 'interface'],
  designer: ['design', 'ux', 'ui', 'accessibility', 'frontend'],
  security: ['security', 'audit', 'attack', 'auth', 'vulnerability', 'privacy'],
  appsec: ['security', 'audit', 'attack', 'vulnerability'],
  compliance: ['compliance', 'regulatory', 'audit', 'policy', 'privacy', 'legal', 'risk'],
  aviation: ['compliance', 'regulatory', 'safety', 'audit', 'policy'],
  legal: ['legal', 'contract', 'compliance', 'privacy', 'policy'],
  qa: ['test', 'testing', 'verification', 'playwright', 'audit'],
  devops: ['deploy', 'docker', 'release', 'cloud', 'infra'],
  release: ['deploy', 'release', 'changelog', 'publish'],
  marketing: ['seo', 'copy', 'content', 'campaign', 'brand', 'ads'],
  sales: ['account', 'outreach', 'prospect', 'crm', 'deal'],
  data: ['sql', 'analytics', 'metrics', 'data'],
};

function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length >= 2 && !SKILL_STOPWORDS.has(w)) out.add(w);
  }
  return out;
}

const sourceRank = (source: string): number =>
  source === 'workspace' ? 3 : source === 'user' || source === 'antigravity' ? 2 : 1;

/**
 * Picks up to `cap` unique skills most relevant to `query` (e.g. a Boss request + recent chat),
 * using IDF-weighted keyword matching so specialized roles are not drowned out by alphabetical truncation.
 */
export function selectSkills(skills: Skill[], query: string, cap = 100): Skill[] {
  const byName = new Map<string, Skill>();
  for (const s of skills) {
    const prev = byName.get(s.name);
    if (!prev || sourceRank(s.source) > sourceRank(prev.source)) byName.set(s.name, s);
  }
  const unique = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (unique.length <= cap) return unique;

  const baseTerms = tokenize(query);
  const terms = new Set(baseTerms);
  for (const t of baseTerms) for (const alias of ROLE_ALIASES[t] ?? []) terms.add(alias);
  if (!terms.size) return unique.slice(0, cap);

  const lowerQuery = query.toLowerCase();
  const hasExactName = (name: string) => {
    const n = name.toLowerCase();
    if (!lowerQuery.includes(n)) return false;
    const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9-])${escaped}(?:$|[^a-z0-9-])`).test(lowerQuery);
  };
  const docs = unique.map((s) => ({
    skill: s,
    nameWords: tokenize(s.name),
    descWords: tokenize(s.description),
  }));
  const df = new Map<string, number>();
  for (const d of docs) {
    const all = new Set([...d.nameWords, ...d.descWords]);
    for (const w of all) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const N = docs.length;
  const idf = (w: string) => Math.log(1 + N / (df.get(w) ?? N));

  const scored = docs.map((d) => {
    let score = hasExactName(d.skill.name) ? 100 : 0;
    for (const q of terms) {
      const w = baseTerms.has(q) ? idf(q) : idf(q) * 0.6;
      if (d.nameWords.has(q)) score += w * 3;
      else if (q.length >= 4 && [...d.nameWords].some((nw) => nw.startsWith(q) || q.startsWith(nw))) score += w * 1.5;
      if (d.descWords.has(q)) score += w;
      else if (q.length >= 4 && [...d.descWords].some((dw) => dw.startsWith(q))) score += w * 0.4;
    }
    return { skill: d.skill, score };
  });

  scored.sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
  return scored.slice(0, cap).map((x) => x.skill);
}
