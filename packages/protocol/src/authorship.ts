/**
 * Authorship: which code an AI wrote, from evidence (doc 07). Every line is
 * `ai` (inserted by an agent and unchanged since), `reviewed` (AI-inserted,
 * later changed by a human), `human` (positive evidence of a person), or
 * `unknown` (no evidence either way: the honest default for old history).
 *
 * The AI side is aggregates only. Ownership (who last changed today's lines,
 * from git blame) does name people, as git itself does; hosts can turn it off
 * (VS Code: codearchy.authorship.people), and it is never sent to AI models.
 */

import type { NodeRisk } from './risk.js';

export type AuthorshipOrigin = 'ai' | 'reviewed' | 'human' | 'unknown';

/** How sure an attribution is: from a log or live capture, declared by a commit, or inferred. */
export type AuthorshipConfidence = 'verified' | 'declared' | 'inferred' | 'heuristic';

/** Lines per origin. */
export interface AuthorshipCounts {
    ai: number;
    reviewed: number;
    human: number;
    unknown: number;
}

/** A run of lines with one attribution (1-based, inclusive). */
export interface AuthorshipRange {
    start: number;
    end: number;
    origin: AuthorshipOrigin;
    /** The AI tool: claude-code, copilot, cursor, codex, gemini-cli, aider, devin… */
    agent?: string;
    confidence?: AuthorshipConfidence;
    /** The commit the evidence comes from (full hash). */
    commit?: string;
}

/** An AI commit behind some of a node's lines. */
export interface AuthorshipCommit {
    hash: string;
    agent: string;
    /** Commit time, ms since the epoch. */
    time: number;
    /** First line of the message. */
    subject: string;
    /** How the commit was recognised: `Co-authored-by: Claude`, `bot author`… */
    evidence: string;
    /** Lines in this node still attributed to it. */
    lines: number;
}

/** The Inspector's Authorship section, and the per-file gutter's source. */
export interface NodeAuthorship {
    key: string;
    counts: AuthorshipCounts;
    /** AI and reviewed lines per agent. */
    byAgent: Record<string, number>;
    /** Files with the most AI lines (for containers). */
    topFiles: Array<{ path: string; ai: number; lines: number }>;
    /** AI lines still present, by the week their commit landed (oldest first, ms of each week's Monday). */
    weekly: Array<{ week: number; ai: number }>;
    commits: AuthorshipCommit[];
    /** A module: its ranges (only the attributed ones; the rest are unknown). */
    ranges?: AuthorshipRange[];
    /** Who holds today's lines (from git blame), when people ownership is on. */
    ownership?: NodeOwnership;
    /** The risk lenses' evidence ("Why is this risky?") and, for containers, the Top risks inside. */
    risk?: NodeRisk;
}

/** A person's share of a part's lines today: the lines whose last change is theirs (git blame). */
export interface PersonShare {
    name: string;
    lines: number;
    /** Whole percent of the part's lines traced to people. */
    share: number;
    /** When they last changed a line that is still here (ms since the epoch). */
    lastChange: number;
}

/** Who owns a part: its lines by the person who last changed them. Bots and uncommitted lines are left out. */
export interface NodeOwnership {
    /** Lines traced to a person. */
    lines: number;
    /** People with lines here. */
    people: number;
    /** The main owners, most lines first (at most 8). */
    owners: PersonShare[];
    /** The fewest people who together hold more than half the lines ("only one person knows this" at 1). */
    busFactor: number;
    /** The latest change to a line still here. */
    lastChange?: number;
}

/** A view node's main owner (the Ownership lens). */
export interface NodeOwner {
    name: string;
    /** Whole percent of the node's lines. */
    share: number;
    people: number;
    busFactor: number;
}

/** What the engine knows about authorship in this workspace. */
export interface AuthorshipStatus {
    state: 'ready' | 'computing' | 'unavailable';
    /** Why it's unavailable (no git history here, git missing…). */
    reason?: string;
    /** Commits read, and how many carried AI markers. */
    commits?: number;
    aiCommits?: number;
    /** Files whose lines were traced to commits (only files AI commits touched need it). */
    blamedFiles?: number;
    /** Commits with a CodeArchy authorship note (refs/notes/codearchy-authorship). */
    notedCommits?: number;
    /** People with lines in the workspace (when people ownership is on). */
    people?: number;
    /** Whole-workspace counts. */
    counts?: AuthorshipCounts;
    /** Files with change history from the last 12 months (the Hotspots and risk lenses need it). */
    historyFiles?: number;
    /** Line ownership is known (git blame on every file), with or without names: the Knowledge risk lens. */
    lineOwnership?: boolean;
}

/** Display names for the tool ids authorship records. */
export const AGENT_NAMES: Readonly<Record<string, string>> = {
    'claude-code': 'Claude Code',
    copilot: 'GitHub Copilot',
    cursor: 'Cursor',
    codex: 'OpenAI Codex',
    antigravity: 'Antigravity',
    'gemini-cli': 'Gemini',
    aider: 'Aider',
    devin: 'Devin',
    jules: 'Jules',
    windsurf: 'Windsurf',
    openhands: 'OpenHands',
    'amazon-q': 'Amazon Q',
    cline: 'Cline',
    'mastra-code': 'Mastra Code',
    opencode: 'OpenCode',
    amp: 'Amp',
    kiro: 'Kiro',
    junie: 'Junie',
    augment: 'Augment',
    continue: 'Continue',
    factory: 'Factory',
    pi: 'Pi',
    coderabbit: 'CodeRabbit',
    greptile: 'Greptile',
    qodo: 'Qodo',
    cubic: 'cubic',
    ellipsis: 'Ellipsis',
    codeflash: 'Codeflash',
    'open-swe': 'Open SWE',
    'unknown-ai': 'an AI tool',
};

/** `claude-code` → `Claude Code` (unknown ids as they are). */
export function agentName(id: string): string {
    return AGENT_NAMES[id] ?? id;
}

/** "What this branch adds, and who wrote it": lines added since the branch left its base. */
export interface BranchReport {
    /** The ref compared against, and the commit where the branch left it. */
    base: string;
    mergeBase: string;
    head: string;
    /** Commits on the branch. */
    commits: number;
    /** Added lines (committed on the branch, or not committed yet) by origin. */
    added: AuthorshipCounts;
    /** Of those, not committed yet. */
    uncommitted: number;
    /** AI and reviewed lines per tool. */
    byAgent: Record<string, number>;
    /** Per part of the system (nearest component or package), most added first. */
    byPart: Array<{ key: string; name: string; added: AuthorshipCounts }>;
    /** Per file, most added first. */
    files: Array<{ path: string; added: AuthorshipCounts; status: 'added' | 'modified' }>;
    /** Dependencies between parts that the branch introduces. */
    newDependencies: Array<{ from: string; to: string; fromName: string; toName: string; via: Array<{ from: string; to: string }> }>;
    /** Files removed on the branch. */
    deleted: string[];
}
