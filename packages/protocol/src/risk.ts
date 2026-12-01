/**
 * Risk lenses: where risk sits in the code, from facts in the graph and git
 * history (never invented by AI). Three kinds:
 *
 *   ai         unreviewed AI-written lines, raised by recent churn, no test
 *              reaching them and no active owner (test files count half)
 *   knowledge  lines only one person knows, or whose main authors have not
 *              committed in this repository for a while (bus factor)
 *   hotspot    code that changes often and is big: changes in the last 12
 *              months × lines
 *
 * Every score explains itself: the factors and the evidence behind them come
 * with it. Lenses show a rank within the current view, not a precise number.
 * People's names appear only when people ownership is on, and never go to AI.
 */

export type RiskKind = 'ai' | 'knowledge' | 'hotspot';

export const RISK_KINDS: readonly RiskKind[] = ['ai', 'knowledge', 'hotspot'];

/** A file's change history (git log over the last 12 months). */
export interface FileHistory {
    /** Commits that changed the file in the last 90 days / 12 months. */
    commits90: number;
    commits365: number;
    /** Lines added plus lines removed in the last 90 days / 12 months. */
    lines90: number;
    lines365: number;
    /** The latest commit that changed it (ms since the epoch), if within 12 months. */
    lastChange?: number;
}

/** How the AI risk score is weighted, and when an owner counts as inactive. */
export interface RiskSettings {
    /** Months without a commit in this repository after which a person counts as inactive (default 6). */
    inactiveMonths: number;
    /** How much each factor raises the AI risk score (0 turns it off). Defaults: 0.5 each. */
    weights: { churn: number; tests: number; owner: number };
}

export const DEFAULT_RISK_SETTINGS: RiskSettings = { inactiveMonths: 6, weights: { churn: 0.5, tests: 0.5, owner: 0.5 } };

export type AiRiskFactorId = 'aiShare' | 'unreviewed' | 'churn' | 'untested' | 'ownerless';

/** One factor of the AI risk score, 0–1, with what it is made of. */
export interface RiskFactor {
    id: AiRiskFactorId;
    label: string;
    /** 0–1; undefined when it can't be known here (no ownership data). */
    value?: number;
    /** The evidence in words: "320 of 410 lines", "no test file imports it directly". */
    detail: string;
}

/** A person whose lines are at risk. `name` only when people ownership is on. */
export interface RiskPerson {
    name?: string;
    /** Whole percent of the part's traced lines. */
    share: number;
    lines: number;
    /** Their latest commit in this repository (ms), when known. */
    lastCommit?: number;
    inactive: boolean;
}

/** Ordinal rank within the current view: 5 is the riskiest fifth. */
export type RiskLevel = 1 | 2 | 3 | 4 | 5;

/** What a view node carries for the risk lenses (small: one per card). */
export interface NodeRiskSummary {
    /** Ranking scores (absolute, in "lines at risk"); 0 = nothing to flag. */
    scores: Record<RiskKind, number>;
    /** Rank within the view's nodes with a score above 0. */
    levels: Partial<Record<RiskKind, RiskLevel>>;
    /** Unchanged AI lines (not reviewed or changed by a person since). */
    unreviewedAi: number;
    lines: number;
    /** No test file imports it directly (modules), or the share of its code files no test imports directly (containers). */
    untested: number;
    /** Commits that changed it in 12 months (containers: file changes, summed over their files). */
    commits365: number;
    lines90: number;
    /** Knowledge: the fewest people who hold more than half the lines (0 when unknown). */
    busFactor: number;
    /** Share (0–1) of traced lines held by people inactive for `inactiveMonths`. */
    inactiveShare: number;
    /** The top holder's share when one person holds more than half (whole percent). */
    topShare?: number;
}

/** One entry of the Top risks list: a file, why, and one thing to do about it. */
export interface RiskItem {
    key: string;
    path: string;
    kind: RiskKind;
    /** The ranking score (lines at risk). */
    score: number;
    /** Why, in one line: "240 unreviewed AI lines · no test imports it directly". */
    reason: string;
    /** One suggested action: "Make sure a test covers it", "Review these 240 AI-written lines", "Assign an owner". */
    action: string;
}

/** The Inspector's "Why is this risky?" for one node. */
export interface NodeRisk {
    key: string;
    lines: number;
    settings: RiskSettings;
    ai: {
        score: number;
        /** 0–1: share of the lines that are unreviewed AI lines, raised by the factors. */
        density: number;
        factors: RiskFactor[];
        unreviewedLines: number;
    };
    /** Undefined when line ownership isn't known (no git blame here). */
    knowledge?: {
        score: number;
        busFactor: number;
        people: number;
        /** The people holding the most lines (at most 5), most first. */
        owners: RiskPerson[];
        /** Lines held by people inactive for `settings.inactiveMonths`. */
        inactiveLines: number;
        inactiveShare: number;
        /** Names are left out (people ownership is off). */
        anonymous: boolean;
    };
    hotspot: {
        score: number;
        commits90: number;
        commits365: number;
        lines90: number;
        lines365: number;
        lastChange?: number;
    };
    /** Containers: the riskiest files inside, per kind (at most 10 each). */
    top?: Record<RiskKind, RiskItem[]>;
}
