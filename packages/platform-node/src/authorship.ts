/**
 * Authorship from git (Phase 5a): classify commits by their metadata, then
 * blame only the files AI commits touched (no other file can have AI lines)
 * and project the AI commits onto today's lines.
 *
 * With `people`, every workspace file is blamed (in the same pass) and each
 * file's lines are counted by the person who last changed them: ownership.
 * Identities are grouped by email (git blame applies .mailmap); bots and lines
 * not committed yet are left out.
 *
 * Line ownership without names (`people` off, `ownership` on) counts the same
 * lines per identity but keeps no names: the Knowledge risk lens shows counts.
 *
 * History (on by default): one `git log --numstat` over the last 12 months
 * gives each file's commits and changed lines (the Hotspots and AI risk
 * lenses), and the full log gives each person's latest commit (who is still
 * active, for the Knowledge risk lens).
 *
 * Read-only: `git log`, `git log --no-walk --name-only` and `git blame`. Works
 * on a workspace that is a subfolder of the repository.
 */
import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { classifyCommit, NOTES_REF, overlayRanges, parseNote, projectNotes, rangesFromBlame, serializeNote, subjectOf, type AttributedCommit, type AuthorshipData, type AuthorshipNote, type AuthorshipRule, type BlameRun, type FileOwner } from '@codearchy/core';
import type { AuthorshipRange, FileHistory } from '@codearchy/protocol';

export interface GitAuthorshipOptions {
    /** Commits read from HEAD back (default 100 000). */
    maxCommits?: number;
    /** Files blamed at most (default 5 000); the rest stay `unknown`. */
    maxFiles?: number;
    concurrency?: number;
    /** Extra AI markers (an in-house agent's co-author line…). */
    rules?: AuthorshipRule[];
    /** People ownership: blame every workspace file (up to `maxFiles`) and count lines by who last changed them, with names. */
    people?: boolean;
    /** Count lines by who last changed them even without names (default true; the Knowledge risk lens). */
    ownership?: boolean;
    /** Read the last 12 months of changes per file (default true; the Hotspots lens). */
    history?: boolean;
    /** "Now" for the history window (default Date.now()). */
    now?: number;
    isCancelled?: () => boolean;
}

export type GitAuthorship = { ok: true; data: AuthorshipData; truncated: boolean } | { ok: false; reason: string };

function git(cwd: string, args: string[], maxBuffer = 512 * 1024 * 1024, env?: NodeJS.ProcessEnv): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile('git', args, { cwd, maxBuffer, windowsHide: true, encoding: 'utf8', ...(env ? { env } : {}) }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    });
}

/**
 * The environment for git commands that record a commit (a note is one, on the
 * notes ref): the user's own identity when git has one, else a neutral one,
 * so a machine without user.name / user.email can still write notes.
 */
async function committerEnv(root: string): Promise<NodeJS.ProcessEnv | undefined> {
    const known = await git(root, ['var', 'GIT_COMMITTER_IDENT']).then(() => true, () => false);
    if (known) return undefined;
    const id = { name: 'CodeArchy', email: 'codearchy@localhost' };
    return { ...process.env, GIT_AUTHOR_NAME: id.name, GIT_AUTHOR_EMAIL: id.email, GIT_COMMITTER_NAME: id.name, GIT_COMMITTER_EMAIL: id.email };
}

/** Runs git with `input` on stdin (for `cat-file --batch`). */
function gitStdin(cwd: string, args: string[], input: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const child = spawn('git', args, { cwd, windowsHide: true });
        const chunks: Buffer[] = [];
        child.stdout.on('data', (d: Buffer) => chunks.push(d));
        child.on('error', reject);
        child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks).toString('utf8')) : reject(new Error(`git ${args[0]} exited ${code}`))));
        child.stdin.end(input);
    });
}

/** CodeArchy's authorship notes (refs/notes/codearchy-authorship), by commit; empty when there are none. */
export async function readAuthorshipNotes(root: string): Promise<Map<string, AuthorshipNote>> {
    const notes = new Map<string, AuthorshipNote>();
    let list: string;
    try {
        list = await git(root, ['notes', `--ref=${NOTES_REF}`, 'list']);
    } catch {
        return notes;
    }
    const pairs = list
        .split('\n')
        .map((l) => l.trim().split(' '))
        .filter((p): p is [string, string] => p.length === 2 && isHash(p[0]!) && isHash(p[1]!));
    if (!pairs.length) return notes;
    // One `cat-file --batch` for every note blob: "<sha> blob <size>\n<content>\n" each.
    const out = await gitStdin(root, ['cat-file', '--batch'], pairs.map(([blob]) => blob).join('\n') + '\n');
    const buf = Buffer.from(out, 'utf8');
    let at = 0;
    for (const [, commit] of pairs) {
        const nl = buf.indexOf(10, at);
        if (nl < 0) break;
        const header = buf.subarray(at, nl).toString('utf8').split(' ');
        const size = Number(header[2]);
        if (header[1] !== 'blob' || !Number.isInteger(size)) {
            at = nl + 1;
            continue;
        }
        const note = parseNote(buf.subarray(nl + 1, nl + 1 + size).toString('utf8'));
        if (note) notes.set(commit, note);
        at = nl + 1 + size + 1;
    }
    return notes;
}

const RS = '\x1e';
const US = '\x1f';

export async function computeGitAuthorship(root: string, workspaceFiles: Iterable<string>, options: GitAuthorshipOptions = {}): Promise<GitAuthorship> {
    let prefix: string;
    try {
        prefix = (await git(root, ['rev-parse', '--show-prefix'])).trim();
    } catch {
        return { ok: false, reason: 'This folder is not in a git repository, so there is no history to attribute lines to.' };
    }
    let log: string;
    try {
        log = await git(root, ['log', `--max-count=${options.maxCommits ?? 100_000}`, `--format=%H${US}%ct${US}%an${US}%ae${US}%aE${US}%aN${US}%B${RS}`, 'HEAD']);
    } catch {
        return { ok: false, reason: 'The repository has no commits yet.' };
    }

    const commits = new Map<string, AttributedCommit>();
    /** Each identity's latest commit (by .mailmap'd email, else name), as blame names them. */
    const lastCommit = new Map<string, number>();
    let scanned = 0;
    for (const record of log.split(RS)) {
        const [hash, time, authorName, authorEmail, mappedEmail, mappedName, message] = record.replace(/^\n/, '').split(US);
        if (!hash || hash.length < 40) continue;
        scanned++;
        const who = (mappedEmail || mappedName || '').toLowerCase();
        if (who) lastCommit.set(who, Math.max(lastCommit.get(who) ?? 0, Number(time) * 1000));
        const attribution = classifyCommit({ authorName: authorName ?? '', authorEmail: authorEmail ?? '', message: message ?? '' }, options.rules);
        if (attribution) commits.set(hash, { ...attribution, time: Number(time) * 1000, subject: subjectOf(message ?? '') });
    }
    const notes = await readAuthorshipNotes(root).catch(() => new Map<string, AuthorshipNote>());
    const ownership = options.people || options.ownership !== false;
    const wantHistory = options.history !== false;
    const inWorkspace = new Set(workspaceFiles);
    // Followed through later renames (a moved file keeps its blame and its history).
    const renamed = commits.size || notes.size || wantHistory ? await renames(root) : new Map<string, string>();
    const history = wantHistory ? await fileHistory(root, prefix, inWorkspace, renamed, options.now ?? Date.now()).catch(() => undefined) : undefined;
    const empty = (): GitAuthorship => ({
        ok: true,
        data: { ranges: new Map(), commits, stats: { commits: scanned, aiCommits: commits.size, blamedFiles: 0, notedCommits: notes.size }, ...(history ? { history } : {}) },
        truncated: false,
    });
    if (commits.size === 0 && notes.size === 0 && !ownership) return empty();

    // The workspace files AI commits touched (git paths are relative to the repository root).
    const touched = new Set<string>();
    const hashes = [...commits.keys()];
    for (let i = 0; i < hashes.length; i += 200) {
        if (options.isCancelled?.()) return empty();
        const names = await git(root, ['log', '--no-walk=unsorted', '--name-only', '--format=', '-z', ...hashes.slice(i, i + 200)]);
        for (const raw of names.split('\0')) {
            const name = raw.trim() && current(raw.trim(), renamed);
            if (!name || !name.startsWith(prefix)) continue;
            const rel = name.slice(prefix.length);
            if (inWorkspace.has(rel)) touched.add(rel);
        }
    }
    // Files that notes speak about need blame too.
    for (const note of notes.values()) {
        for (const repoPath of Object.keys(note.files)) {
            const name = current(repoPath, renamed);
            if (name.startsWith(prefix) && inWorkspace.has(name.slice(prefix.length))) touched.add(name.slice(prefix.length));
        }
    }
    // Commits that only a note attributes: their time and subject, for the Inspector.
    const shown = new Map(commits);
    const noteOnly = [...notes.keys()].filter((h) => !commits.has(h));
    for (let i = 0; i < noteOnly.length; i += 200) {
        const info = await git(root, ['log', '--no-walk=unsorted', `--format=%H${US}%ct${US}%s${RS}`, ...noteOnly.slice(i, i + 200)]).catch(() => '');
        for (const record of info.split(RS)) {
            const [hash, time, subject] = record.trim().split(US);
            if (!hash || !isHash(hash)) continue;
            const agents = Object.values(notes.get(hash)?.files ?? {}).flat().map((r) => r.agent).filter((a): a is string => !!a);
            shown.set(hash, { agent: agents[0] ?? 'unknown-ai', evidence: 'authorship note', time: Number(time) * 1000, subject: (subject ?? '').slice(0, 120) });
        }
    }

    const maxFiles = options.maxFiles ?? 5000;
    // Files AI commits touched first (they need blame for AI lines), then, for ownership, every other file.
    const wanted = [...touched].sort();
    if (ownership) for (const f of [...inWorkspace].sort()) if (!touched.has(f)) wanted.push(f);
    const files = wanted.slice(0, maxFiles);
    const ranges = new Map<string, AuthorshipRange[]>();
    const owners = new Map<string, FileOwner[]>();
    const people = new People();
    let next = 0;
    const worker = async () => {
        while (next < files.length && !options.isCancelled?.()) {
            const file = files[next++]!;
            try {
                const out = await git(root, ['blame', '--incremental', '--', file], 64 * 1024 * 1024);
                const { runs, authors } = parseBlame(out);
                if (touched.has(file)) {
                    // Commit metadata says "this commit was AI-assisted"; a note says exactly which lines.
                    const r = overlayRanges(rangesFromBlame(runs, commits), projectNotes(runs, notes));
                    if (r.length) ranges.set(file, r);
                }
                if (ownership) {
                    const o = people.count(runs, authors);
                    if (o.length) owners.set(file, o);
                }
            } catch {
                // deleted, binary, untracked or unreadable: its lines stay unknown
            }
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 4) }, worker));
    const stats = { commits: scanned, aiCommits: commits.size, blamedFiles: files.length, notedCommits: notes.size, ...(options.people ? { people: people.size } : {}) };
    const data: AuthorshipData = {
        ranges,
        commits: shown,
        stats,
        ...(ownership ? { owners, lastCommit: people.keys().map((k) => lastCommit.get(k) ?? 0) } : {}),
        ...(options.people ? { people: people.names() } : ownership ? { anonymous: true } : {}),
        ...(history ? { history } : {}),
    };
    return { ok: true, data, truncated: wanted.length > files.length };
}

/** A commit's author, from blame's header lines. */
export interface BlameAuthor {
    name: string;
    mail: string;
    /** ms since the epoch. */
    time: number;
}

const NOT_COMMITTED = '0'.repeat(40);

/** People across the files blamed: one index per identity (email, else name), shown by their latest name. */
class People {
    private readonly ids = new Map<string, number>();
    private readonly shown: Array<{ name: string; time: number }> = [];
    private readonly keyOf: string[] = [];

    /** Each person's identity key (lower-case email, else name), by index. */
    keys(): string[] {
        return this.keyOf;
    }

    get size(): number {
        return this.shown.length;
    }

    names(): string[] {
        return this.shown.map((p) => p.name);
    }

    /** A file's lines by the person who last changed them (bots and lines not committed yet left out). */
    count(runs: BlameRun[], authors: Map<string, BlameAuthor>): FileOwner[] {
        const per = new Map<number, FileOwner>();
        for (const run of runs) {
            const a = authors.get(run.commit);
            if (!a || run.commit === NOT_COMMITTED || isBot(a)) continue;
            const person = this.id(a);
            const o = per.get(person);
            if (o) {
                o.lines += run.count;
                o.last = Math.max(o.last, a.time);
            } else per.set(person, { person, lines: run.count, last: a.time });
        }
        return [...per.values()];
    }

    private id(a: BlameAuthor): number {
        const key = (a.mail || a.name).toLowerCase();
        let id = this.ids.get(key);
        if (id === undefined) {
            id = this.shown.length;
            this.ids.set(key, id);
            this.keyOf.push(key);
            this.shown.push({ name: a.name || a.mail, time: a.time });
        } else if (a.time > this.shown[id]!.time && a.name) this.shown[id] = { name: a.name, time: a.time };
        return id;
    }
}

function isBot(a: BlameAuthor): boolean {
    return /\[bot\]/i.test(a.name) || /\[bot\]@/i.test(a.mail);
}

/** Where each renamed path ended up (old → newer), from one pass over the history's renames. */
async function renames(root: string): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    try {
        const out = await git(root, ['log', '-M', '--diff-filter=R', '--name-status', '--format=', '-z', 'HEAD']);
        // -z: "R100\0old\0new\0" per rename, newest commit first.
        const parts = out.split('\0');
        for (let i = 0; i + 2 < parts.length; i++) {
            const status = parts[i]!.trim();
            if (!status.startsWith('R')) continue;
            const from = parts[i + 1]!;
            const to = parts[i + 2]!;
            // Newest first: the first rename seen for a path is its latest; keep it.
            if (!map.has(from)) map.set(from, to);
            i += 2;
        }
    } catch {
        // no renames to follow
    }
    return map;
}

/**
 * Each workspace file's changes in the last 12 months: commits and lines
 * added + removed, in the last 90 days and the last 365, and its latest
 * change. One `git log --numstat -z` pass; old paths follow renames to
 * today's name. Merge commits are left out (their changes are their parents').
 */
export async function fileHistory(root: string, prefix: string, inWorkspace: ReadonlySet<string>, renamed: Map<string, string>, now: number): Promise<Map<string, FileHistory>> {
    const since = Math.floor((now - 365 * 86_400_000) / 1000);
    const out = await git(root, ['-c', 'core.quotePath=false', 'log', `--since=${since}`, '--no-merges', '-M', '--numstat', '-z', `--format=${RS}%ct`, 'HEAD']);
    return parseHistory(out, (p) => {
        const name = current(p, renamed);
        if (!name.startsWith(prefix)) return undefined;
        const rel = name.slice(prefix.length);
        return inWorkspace.has(rel) ? rel : undefined;
    }, now);
}

/** `git log --numstat -z --format=<RS>%ct` → per-file history (see fileHistory). */
export function parseHistory(out: string, resolve: (gitPath: string) => string | undefined, now: number): Map<string, FileHistory> {
    const result = new Map<string, FileHistory>();
    const d90 = now - 90 * 86_400_000;
    const d365 = now - 365 * 86_400_000;
    const tokens = out.split('\0');
    let time = 0;
    const add = (gitPath: string, lines: number) => {
        const rel = resolve(gitPath);
        if (!rel || time < d365) return;
        let h = result.get(rel);
        if (!h) result.set(rel, (h = { commits90: 0, commits365: 0, lines90: 0, lines365: 0 }));
        h.commits365++;
        h.lines365 += lines;
        if (time >= d90) {
            h.commits90++;
            h.lines90 += lines;
        }
        if (!h.lastChange || time > h.lastChange) h.lastChange = time;
    };
    for (let i = 0; i < tokens.length; i++) {
        let t = tokens[i]!;
        if (t.startsWith('\n')) t = t.slice(1);
        if (!t) continue;
        if (t.startsWith(RS)) {
            time = Number(t.slice(1)) * 1000 || 0;
            continue;
        }
        const parts = t.split('\t');
        if (parts.length !== 3) continue;
        // Binary files show "-": they count as a change, with no lines.
        const lines = (Number(parts[0]) || 0) + (Number(parts[1]) || 0);
        if (parts[2]) add(parts[2], lines);
        else {
            // A rename: "<added>\t<removed>\t\0<old>\0<new>".
            const to = tokens[i + 2];
            i += 2;
            if (to) add(to, lines);
        }
    }
    return result;
}

/** Follows a path through its renames to today's name (bounded, in case of cycles). */
function current(path: string, renamed: Map<string, string>): string {
    let p = path;
    for (let hops = 0; hops < 50; hops++) {
        const next = renamed.get(p);
        if (!next || next === p) break;
        p = next;
    }
    return p;
}

/**
 * `git blame --incremental`: a `<hash> <orig> <final> <count>` header per run,
 * then key lines, ending with `filename <path at that commit>`.
 */
export function parseIncrementalBlame(out: string): BlameRun[] {
    return parseBlame(out).runs;
}

/**
 * The runs, and each commit's author: the first run of a commit carries its
 * `author`, `author-mail` and `author-time` lines (later runs of it don't).
 */
export function parseBlame(out: string): { runs: BlameRun[]; authors: Map<string, BlameAuthor> } {
    const runs: BlameRun[] = [];
    const authors = new Map<string, BlameAuthor>();
    let commit: string | undefined;
    for (const line of out.split('\n')) {
        if (line.startsWith('filename ') && runs.length && runs[runs.length - 1]!.file === undefined) {
            runs[runs.length - 1]!.file = line.slice('filename '.length);
            continue;
        }
        if (commit && line.startsWith('author')) {
            const a = authors.get(commit) ?? { name: '', mail: '', time: 0 };
            if (line.startsWith('author ')) a.name = line.slice(7).trim();
            else if (line.startsWith('author-mail ')) a.mail = line.slice(12).trim().replace(/^<|>$/g, '');
            else if (line.startsWith('author-time ')) a.time = Number(line.slice(12)) * 1000 || 0;
            authors.set(commit, a);
            continue;
        }
        if (line.length < 46 || line.charCodeAt(40) !== 32) continue; // "<40 hex> 1 1 1" is the shortest
        const parts = line.split(' ');
        if (parts.length !== 4 || !isHash(parts[0]!)) continue;
        const orig = Number(parts[1]);
        const start = Number(parts[2]);
        const count = Number(parts[3]);
        if (Number.isInteger(start) && Number.isInteger(count) && Number.isInteger(orig)) {
            runs.push({ start, count, commit: parts[0]!, orig });
            commit = parts[0]!;
        }
    }
    return { runs, authors };
}

function isHash(s: string): boolean {
    if (s.length !== 40) return false;
    for (let i = 0; i < 40; i++) {
        const c = s.charCodeAt(i);
        if (!((c >= 48 && c <= 57) || (c >= 97 && c <= 102))) return false;
    }
    return true;
}

export interface NoteWriteResult {
    commit: string;
    /** Workspace files written to the note. */
    files: string[];
    /** Changed files left out because the working copy differs from the commit (lines wouldn't match). */
    skipped: string[];
}

/**
 * Writes what's known about a commit's changed files (the ledger's ranges,
 * from `rangesFor`) as its authorship note, merged with any note already
 * there. Only files whose working copy equals the commit's version are
 * written, so the line numbers are the commit's. Never pushes: sharing is
 * `git push origin refs/notes/codearchy-authorship`.
 */
export async function writeAuthorshipNote(
    root: string,
    rangesFor: (rel: string) => AuthorshipRange[],
    read: (rel: string) => Promise<string | undefined>,
    commit = 'HEAD'
): Promise<NoteWriteResult> {
    const sha = (await git(root, ['rev-parse', '--verify', `${commit}^{commit}`])).trim();
    const prefix = (await git(root, ['rev-parse', '--show-prefix'])).trim();
    const changed = (await git(root, ['show', '--name-only', '--format=', '-z', sha])).split('\0').filter(Boolean);
    const existing = (await readAuthorshipNotes(root)).get(sha);
    const files = new Map<string, AuthorshipRange[]>(Object.entries(existing?.files ?? {}));
    const written: string[] = [];
    const skipped: string[] = [];
    for (const repoPath of changed) {
        if (!repoPath.startsWith(prefix)) continue;
        const rel = repoPath.slice(prefix.length);
        const ranges = rangesFor(rel).filter((r) => r.origin !== 'unknown');
        if (!ranges.length) continue;
        const [now, then] = await Promise.all([read(rel), git(root, ['show', `${sha}:${repoPath}`], 64 * 1024 * 1024).catch(() => undefined)]);
        if (now === undefined || then === undefined || now !== then) {
            skipped.push(rel);
            continue;
        }
        files.set(repoPath, ranges);
        written.push(rel);
    }
    if (written.length) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codearchy-note-'));
        try {
            const file = path.join(dir, 'note.json');
            fs.writeFileSync(file, serializeNote(files));
            await git(root, ['notes', `--ref=${NOTES_REF}`, 'add', '-f', '-F', file, sha], undefined, await committerEnv(root));
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
    return { commit: sha, files: written, skipped };
}
