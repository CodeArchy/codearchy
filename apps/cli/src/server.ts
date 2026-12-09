/**
 * The MCP server: CodeArchy's map as tools for the user's own agent.
 *
 * The agent (Claude Code, Codex, Gemini CLI, Copilot…) calls these under its
 * own subscription; CodeArchy makes no model calls here. The tools are the
 * ones grounded chat uses, plus `overview` as the place to start. All are
 * read-only.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ROLE_LABEL, runTool, TOOL_SPECS, ToolArgumentError, type ToolContext } from '@codearchy/ai';
import type { Snapshot, Workspace } from './workspace.js';

export interface ServerOptions {
    /** Offer read_code. Default true: the agent can usually read the files anyway. */
    allowCode?: boolean;
    version: string;
}

type Result = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

const KIND = z.enum(['package', 'component', 'module', 'symbol']);

export function createServer(workspace: Workspace, options: ServerOptions): McpServer {
    const allowCode = options.allowCode ?? true;
    const server = new McpServer(
        { name: 'codearchy', version: options.version },
        {
            instructions:
                "CodeArchy's architecture map of this workspace: packages, components, files and symbols, with summaries and the dependencies between them. " +
                'Use it first when the user asks about the codebase as a whole: an overview, its architecture or structure, what a part does, ' +
                'how parts depend on each other, what happens when a request comes in, or where the risk is. It answers from an index of the whole ' +
                'workspace, so it is faster and more complete than listing directories and reading files one by one. ' +
                'Start with overview, then search and get_node; use neighbors and explain_edge to see how parts depend on each other, ' +
                'and find_flows to see what happens when a request, command or job enters the system. ' +
                'find_risks shows where the risk is (unreviewed AI code, code only one person knows, hotspots), from git history. ' +
                'Node keys returned by one tool are the arguments for the others.',
        },
    );

    const run = async (name: string, args: Record<string, unknown>): Promise<Result> => {
        try {
            // Risk comes from git history, traced in the background after a build: wait for it.
            const snap = name === 'find_risks' ? await workspace.authorshipReady() : await workspace.snapshot();
            if (name === 'find_risks' && snap.authorshipStatus.state !== 'ready') {
                const why = snap.authorshipStatus.state === 'computing' ? 'git history is still being read; try again in a minute' : (snap.authorshipStatus.reason ?? 'no git history here');
                return { content: [{ type: 'text', text: JSON.stringify({ error: `Risk isn't available: ${why}` }) }], isError: true };
            }
            const ctx: ToolContext = {
                index: snap.index,
                search: snap.search,
                readFile: (p) => workspace.readFile(p),
                cardFor: snap.cardFor,
                flows: snap.flows,
                ...(snap.authorship ? { risks: snap.authorship.risk } : {}),
                linesRead: 0, // the per-call cap applies; the agent can read files itself anyway
                touched: new Set(),
                actions: [],
            };
            return { content: [{ type: 'text', text: await runTool(name, args, ctx, allowCode) }] };
        } catch (err) {
            const message = err instanceof ToolArgumentError ? err.message : `The tool failed: ${err instanceof Error ? err.message : String(err)}`;
            return { content: [{ type: 'text', text: JSON.stringify({ error: message }) }], isError: true };
        }
    };
    const readOnly = { readOnlyHint: true, openWorldHint: false } as const;

    server.registerTool(
        'overview',
        {
            title: 'Architecture overview',
            description:
                'The system at a glance: its top-level parts (packages and components) with their keys and summaries, who wrote the code ' +
                '(lines written by AI tools, reviewed or not, by people, or unknown) and how many people hold it (bus factor), and index stats. Start here.',
            annotations: readOnly,
        },
        async () => {
            try {
                return { content: [{ type: 'text', text: JSON.stringify(await overview(await workspace.authorshipReady(OVERVIEW_WAIT_MS))) }] };
            } catch (err) {
                return { content: [{ type: 'text', text: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) }], isError: true };
            }
        },
    );
    server.registerTool(
        'search',
        {
            title: 'Search the map',
            description: TOOL_SPECS.search!.description,
            inputSchema: { query: z.string().describe('Words to look for, e.g. "auth session"'), kind: KIND.optional().describe('Only this kind of node') },
            annotations: readOnly,
        },
        (args) => run('search', args),
    );
    server.registerTool(
        'get_node',
        {
            title: 'Describe a node',
            description: TOOL_SPECS.get_node!.description,
            inputSchema: { key: z.string().describe('A node key from another tool') },
            annotations: readOnly,
        },
        (args) => run('get_node', args),
    );
    server.registerTool(
        'neighbors',
        {
            title: 'Dependencies of a node',
            description: TOOL_SPECS.neighbors!.description,
            inputSchema: {
                key: z.string(),
                direction: z.enum(['in', 'out', 'both']).optional(),
                depth: z.number().int().min(1).max(2).optional(),
            },
            annotations: readOnly,
        },
        (args) => run('neighbors', args),
    );
    server.registerTool(
        'explain_edge',
        {
            title: 'Explain a dependency',
            description: TOOL_SPECS.explain_edge!.description,
            inputSchema: { source: z.string(), target: z.string() },
            annotations: readOnly,
        },
        (args) => run('explain_edge', args),
    );
    server.registerTool(
        'find_flows',
        {
            title: 'Entrypoints and flows',
            description: TOOL_SPECS.find_flows!.description,
            inputSchema: {
                query: z.string().optional().describe('Words in the route, command or file, e.g. "login" or "POST orders"'),
                kind: z.enum(['http', 'ui', 'cli', 'event', 'job', 'main']).optional(),
                id: z.string().optional().describe('A flow id from a previous find_flows call: trace it'),
            },
            annotations: readOnly,
        },
        (args) => run('find_flows', args),
    );
    server.registerTool(
        'find_risks',
        {
            title: 'Where the risk is',
            description: TOOL_SPECS.find_risks!.description,
            inputSchema: {
                kind: z.enum(['ai', 'knowledge', 'hotspot']).optional().describe('Which risk (default "ai")'),
                scope: z.string().optional().describe('A node key to look inside (default: the whole system)'),
                key: z.string().optional().describe("A node key: explain that node's risk instead of listing"),
            },
            annotations: readOnly,
        },
        (args) => run('find_risks', args),
    );
    if (allowCode) {
        server.registerTool(
            'read_code',
            {
                title: 'Read source lines',
                description: TOOL_SPECS.read_code!.description,
                inputSchema: { path: z.string(), startLine: z.number().int().min(1), endLine: z.number().int().min(1) },
                annotations: readOnly,
            },
            (args) => run('read_code', args),
        );
    }
    return server;
}

async function overview(snap: Snapshot) {
    const { index } = snap;
    const root = index.hierarchy.nodes[0]!;
    const rootCard = await snap.cardFor(root.key);
    const parts = await Promise.all(
        index
            .childrenOf(0)
            .slice(0, 60)
            .map(async (i) => {
                const n = index.hierarchy.nodes[i]!;
                const card = await snap.cardFor(n.key);
                return {
                    key: n.key,
                    kind: n.kind,
                    name: n.name,
                    ...(n.path ? { path: n.path } : {}),
                    files: n.modules,
                    ...(n.role ? { role: ROLE_LABEL[n.role.role] } : {}),
                    ...(card ? { summary: card.purpose } : {}),
                };
            }),
    );
    return {
        system: { key: root.key, name: root.name, files: root.modules, ...(rootCard ? { summary: rootCard.purpose } : {}) },
        parts,
        ...(index.childrenOf(0).length > 60 ? { moreParts: index.childrenOf(0).length - 60 } : {}),
        authorship: authorshipSummary(snap),
        index: { files: snap.files, languages: snap.languages, builtAt: new Date(snap.builtAt).toISOString(), buildMs: snap.buildMs },
        note: 'Summaries here are built from docs, names and structure (no AI).',
    };
}

/** How long overview waits for git history before answering without authorship. */
const OVERVIEW_WAIT_MS = 20_000;

/** Who wrote the whole workspace, from evidence only, and how many people hold it. Never names a person. */
function authorshipSummary(snap: Snapshot) {
    const status = snap.authorshipStatus;
    if (status.state === 'computing') return { state: 'computing', note: 'Git history is still being read; ask again in a minute' };
    if (!snap.authorship) return { state: 'unavailable', note: status.reason ?? 'No git history here' };
    const a = snap.authorship.describe(snap.index.hierarchy.nodes[0]!.key);
    if (!a) return { state: 'unavailable', note: 'No authorship for this workspace' };
    const { ai, reviewed, human, unknown } = a.counts;
    const lines = ai + reviewed + human + unknown;
    const pct = (x: number) => (lines ? `${Math.round((x / lines) * 1000) / 10}%` : '0%');
    const k = a.risk?.knowledge;
    return {
        lines,
        writtenByAI: { lines: ai + reviewed, share: pct(ai + reviewed), notReviewed: ai, reviewedByPeople: reviewed, byTool: a.byAgent },
        writtenByPeople: { lines: human, share: pct(human) },
        unknown: { lines: unknown, share: pct(unknown) },
        ...(k
            ? {
                  ownership: {
                      people: k.people,
                      busFactor: k.busFactor,
                      heldByInactivePeople: `${Math.round(k.inactiveShare * 1000) / 10}%`,
                      note: `Bus factor: the fewest people who together hold more than half the lines. Inactive: no commits for ${a.risk!.settings.inactiveMonths}+ months. Names are left out.`,
                  },
              }
            : {}),
        evidence: 'Agent logs, authorship notes, co-author trailers and AI commit markers; lines without evidence are unknown.',
        next: 'find_risks shows where: kind "ai" (unreviewed AI code), "knowledge" (bus factor), "hotspot"',
    };
}
