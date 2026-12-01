import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Workspace } from '../src/workspace.js';

/** A repository where one AI-assisted, untested file changes often, and a colleague stopped committing long ago. */
function repo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codearchy-risk-'));
    let n = 0;
    const as = (name: string, daysAgo: number, ...args: string[]) => {
        const date = new Date(Date.now() - daysAgo * 86_400_000 + n++ * 1000).toISOString();
        execFileSync('git', ['-c', `user.name=${name}`, '-c', `user.email=${name.toLowerCase()}@example.com`, '-c', 'commit.gpgsign=false', ...args], {
            cwd: dir,
            env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        });
    };
    const write = (file: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), text);
    };
    as('Ada', 0, 'init', '-q', '-b', 'main');
    write('src/legacy.ts', Array.from({ length: 30 }, (_, i) => `export const l${i} = ${i};`).join('\n') + '\n');
    write('src/api.ts', "import { l0 } from './legacy';\nexport const api = l0;\n");
    as('Cy', 500, 'add', '.');
    as('Cy', 500, 'commit', '-q', '-m', 'start');
    for (let i = 0; i < 4; i++) {
        fs.appendFileSync(path.join(dir, 'src/api.ts'), `export function handler${i}() {\n    return ${i};\n}\n`);
        as('Ada', 30 - i, 'commit', '-q', '-am', `handler ${i}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`);
    }
    return dir;
}

describe('codearchy risk', () => {
    it('ranks the riskiest files per kind with why and one action, never naming people', async () => {
        const dir = repo();
        const workspace = new Workspace(dir, { log: () => {} });
        try {
            const { report, markdown } = await workspace.riskReport();
            expect(report.kinds.ai!.map((i) => i.path)).toEqual(['src/api.ts']);
            expect(report.kinds.ai![0]).toMatchObject({ reason: expect.stringMatching(/^12 unreviewed AI lines of 14 · no test imports it directly/), action: 'Make sure a test covers it' });
            expect(report.kinds.hotspot!.map((i) => i.path)).toEqual(['src/api.ts']); // legacy.ts last changed 500 days ago
            expect(report.kinds.knowledge![0]).toMatchObject({ path: 'src/legacy.ts', reason: expect.stringMatching(/no commits in this repository for 16 months/) });
            expect(markdown).toMatch(/^# Top risks: /);
            expect(markdown).toMatch(/## AI risk[\s\S]*\| 1 \| `src\/api.ts` \|/);
            expect(markdown).not.toMatch(/Ada|Cy\b/);
            const only = await workspace.riskReport(['hotspot'], 'dir:src', 1);
            expect(Object.keys(only.report.kinds)).toEqual(['hotspot']);
            await expect(workspace.riskReport(undefined, 'dir:nope')).rejects.toThrow(/No part "dir:nope"/);
        } finally {
            workspace.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }, 60_000);
});
