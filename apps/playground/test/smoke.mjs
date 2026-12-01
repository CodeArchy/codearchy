#!/usr/bin/env node
/**
 * Playground smoke test in Chromium, Firefox and WebKit: load the sample,
 * check the numbers against the golden graph, drive the Map (drill, expand,
 * inspect, explain an edge, keyboard, ⌘K, Navigator), expand the hierarchy, search,
 * open a file, then
 * reload and check that the OPFS index makes the second run parse nothing.
 *
 *   pnpm --filter @codearchy/playground test:e2e [-- chromium,firefox,webkit]
 * (test:e2e builds first; run test/smoke.mjs directly to reuse dist/.)
 */
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';
import { GOLDEN_POLYGLOT } from '@codearchy/conformance';
import { zipSync } from 'fflate';
import { serve } from '../scripts/serve.mjs';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
// The fixture as a GitHub-style zip (everything under one top folder, which the engine strips).
const fixture = JSON.parse(fs.readFileSync(path.join(dist, 'fixture.json'), 'utf8'));
const zipBase64 = Buffer.from(zipSync(Object.fromEntries(Object.entries(fixture).map(([p, text]) => [`polyglot-main/${p}`, new TextEncoder().encode(text)])))).toString('base64');
const { url, close } = await serve(dist);
const engines = { chromium, firefox, webkit };
const wanted = (process.argv[2] ?? 'chromium,firefox,webkit').split(',');
let failed = 0;

const stat = (page, key) => page.locator(`[data-stat="${key}"]`).textContent();

/**
 * Clicks a point on an edge's path that the edge itself is on top at, once
 * the layout has settled. (A forced click at the bounding box's centre can
 * miss a curved path, or land while the layout is still animating.)
 */
async function clickEdge(page, id) {
    const pointOn = () =>
        page.evaluate((edgeId) => {
            const edge = [...document.querySelectorAll('.react-flow__edge')].find((e) => e.getAttribute('data-id') === edgeId);
            const path = edge?.querySelector('.react-flow__edge-interaction') ?? edge?.querySelector('path');
            const ctm = path?.getScreenCTM();
            if (!path || !ctm) return undefined;
            const length = path.getTotalLength();
            for (const f of [0.4, 0.5, 0.3, 0.6, 0.2, 0.7]) {
                const p = path.getPointAtLength(length * f);
                const x = ctm.a * p.x + ctm.c * p.y + ctm.e;
                const y = ctm.b * p.x + ctm.d * p.y + ctm.f;
                if (document.elementFromPoint(x, y)?.closest('.react-flow__edge')?.getAttribute('data-id') === edgeId) return { x, y };
            }
            return undefined;
        }, id);
    const deadline = Date.now() + 30_000;
    for (;;) {
        const a = await pointOn();
        await page.waitForTimeout(150);
        const b = await pointOn();
        if (a && b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) return page.mouse.click(b.x, b.y);
        if (Date.now() > deadline) throw new Error(`no stable, visible point on edge ${id}`);
    }
}

for (const name of wanted) {
    // WebKit's default context behaves like Private Browsing (no OPFS sync access).
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), `codearchy-playground-${name}-`));
    const browser = name === 'webkit' ? undefined : await engines[name].launch();
    const context = browser ? await browser.newContext() : await engines[name].launchPersistentContext(profile);
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const started = Date.now();
    try {
        await page.goto(url);
        await page.click('#load-sample');
        await page.waitForSelector('body[data-state="ready"]');
        assert.equal(await stat(page, 'files'), String(GOLDEN_POLYGLOT.files.length), 'files');
        assert.equal(await stat(page, 'edges'), String(GOLDEN_POLYGLOT.edges.length), 'edges');
        assert.equal(await stat(page, 'symbols'), String(GOLDEN_POLYGLOT.symbols), 'symbols');
        const storage = await stat(page, 'storage');

        // Map (the default tab): @codearchy/ui's CodeArchyMap over the engine worker.
        const mapNode = (key) => page.locator(`.react-flow__node[data-id="${key}"]`);
        const crumb = () => page.locator('.ca-breadcrumb').textContent();
        await mapNode('pkg:rust').waitFor();
        // One canvas: double-click expands in place (the breadcrumb doesn't change).
        await mapNode('pkg:.').dblclick();
        await mapNode('dir:web/src').waitFor();
        assert.doesNotMatch(await crumb(), /›/, 'still the system canvas');
        await mapNode('dir:web/src').locator('.ca-expand').click();
        await mapNode('mod:web/src/index.ts').click();
        // The Inspector's lists are tabs, each with its count.
        await page.locator('.ca-inspector-tabs').getByRole('tab', { name: /^Uses\s*4$/ }).click();
        await page.locator('.ca-inspector h3', { hasText: 'Depends on (4)' }).waitFor();
        await page.locator('.ca-inspector-tabs').getByRole('tab', { name: 'Overview' }).click();
        // Selection traces flow: its dependencies animate in the dependency's direction; the rest fades.
        // (A new node's edges are drawn once the node has rendered, so wait for all four.)
        await page.waitForFunction(() => document.querySelectorAll('.react-flow__edge.animated.ca-edge-out').length === 4);
        assert.match(await page.locator('.ca-legend').textContent(), /uses 4/);
        await page.waitForFunction(() => document.querySelectorAll('.react-flow__edge.ca-faded').length > 0); // unrelated edges fade
        await clickEdge(page, 'mod:web/src/index.ts->mod:web/src/esm.ts');
        await page.locator('.ca-inspector', { hasText: 'Dependency' }).locator('h2', { hasText: 'index.ts → esm.ts' }).waitFor();
        // Double-clicking an expanded node's header collapses it, in place.
        await mapNode('dir:web/src').locator('.ca-container-head').dblclick();
        await mapNode('mod:web/src/index.ts').waitFor({ state: 'detached' });
        // "Show only this" is the explicit way into a separate view; Backspace comes back.
        await mapNode('pkg:rust').click();
        await page.getByRole('button', { name: 'Show only this' }).click();
        await mapNode('dir:rust/src').waitFor();
        assert.match(await crumb(), /rusty-core$/);
        await page.locator('.ca-root').focus();
        await page.keyboard.press('Backspace');
        await mapNode('pkg:.').waitFor();
        // Search reveals in place: the path expands on this canvas.
        await page.keyboard.press('Control+k');
        await page.locator('.ca-search input').fill('OrderSer');
        await page.locator('.ca-search li', { hasText: 'OrderService' }).first().waitFor();
        await page.keyboard.press('Enter');
        await mapNode('mod:cs/Orders/OrderService.cs').waitFor();
        assert.doesNotMatch(await crumb(), /›/, 'revealed on the system canvas');
        await page.locator('.ca-navigator [data-key="pkg:rust"]').click();
        await page.locator('.ca-inspector[data-key="pkg:rust"]').waitFor();

        // Lenses and the Matrix: badges carry the value as text; matrix cells explain on click.
        await page.selectOption('.ca-lens select', 'health');
        await mapNode('pkg:rust').locator('.ca-lens-badge').waitFor();
        assert.match(await mapNode('pkg:rust').locator('.ca-lens-badge').textContent(), /no issues|in cycles|hub|orphan/);
        await page.selectOption('.ca-lens select', 'tests');
        assert.match(await mapNode('pkg:rust').locator('.ca-lens-badge').textContent(), /% tested|tests only/);
        await page.locator('.ca-inspector .ca-icard-title', { hasText: 'Health & tests' }).waitFor();
        // Reveal web/src's files (they depend on each other), then the Matrix of this view.
        await page.locator('.ca-root').focus();
        await page.keyboard.press('Control+k');
        await page.locator('.ca-search input').fill('esm');
        await page.locator('.ca-search li', { hasText: 'esm.ts' }).first().waitFor();
        await page.keyboard.press('Enter');
        await mapNode('mod:web/src/index.ts').waitFor();
        await page.click('.ca-segmented button:has-text("Matrix")');
        await page.locator('.ca-matrix-cell').first().click();
        await page.locator('.ca-inspector', { hasText: 'Dependency' }).waitFor();
        // Flows: the entrypoints (the fixture's Go main), its trace in swimlanes, a step in the Inspector, back to the Map.
        await page.click('.ca-segmented button:has-text("Flows")');
        await page.locator('.ca-flow-item', { hasText: 'main' }).first().click();
        await page.locator('.ca-flow-head h2', { hasText: 'main' }).waitFor();
        await page.locator('.ca-lane-head').first().waitFor();
        await page.locator('.ca-step-main', { hasText: 'main' }).first().click();
        await page.locator('.ca-inspector[data-key="mod:go/cmd/server/main.go"]').waitFor();
        await page.getByRole('button', { name: 'Show on map' }).click();
        await mapNode('mod:go/cmd/server/main.go').waitFor();
        // Architecture: the system in layers, from the index and flows; a part opens on the map.
        await page.click('.ca-segmented button:has-text("Architecture")');
        await page.locator('.ca-arch-head h2').waitFor();
        assert.ok((await page.locator('.ca-arch-part').count()) >= 4, 'main parts drawn');
        const firstPart = page.locator('.ca-arch-part').first();
        const partName = await firstPart.getAttribute('aria-label');
        await firstPart.dblclick();
        await page.locator('.ca-segmented button[aria-pressed="true"]', { hasText: 'Map' }).waitFor();
        assert.ok(partName, 'parts are labelled for screen readers');
        // Panels resize from their edges (keyboard too), and hide from the toolbar.
        const navEdge = page.getByRole('separator', { name: 'Navigator width' });
        const before = Number(await navEdge.getAttribute('aria-valuenow'));
        await navEdge.focus();
        await page.keyboard.press('ArrowRight');
        assert.strictEqual(Number(await navEdge.getAttribute('aria-valuenow')), before + 16);
        await page.keyboard.press('Enter'); // back to the default
        await page.getByRole('button', { name: 'Hide the side panel' }).click();
        await page.locator('.ca-side').waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: 'Show the side panel' }).click();
        await page.locator('.ca-side').waitFor();
        // Tours: Start Here plays over the canvas and follows its steps into Flows; "Add to tour" builds a draft.
        await page.click('.ca-segmented button:has-text("Tours")');
        const startHere = page.locator('.ca-tour-card', { hasText: 'Start here' });
        await startHere.getByRole('button', { name: /^(Start|Resume|Replay)$/ }).click();
        const player = page.locator('.ca-tour-player');
        await player.locator('h3', { hasText: 'The big picture' }).waitFor();
        await player.getByRole('button', { name: 'Next' }).click();
        await player.locator('h3', { hasText: 'Where things start' }).waitFor();
        await page.locator('.ca-flow-head h2', { hasText: 'main' }).waitFor(); // the step switched the canvas to Flows
        await player.getByRole('button', { name: 'Close the tour' }).click();
        // Walking a flow stays on its sequence, with each call highlighted in turn.
        await page.click('.ca-segmented button:has-text("Tours")');
        await page.locator('.ca-tour-flow', { hasText: 'main' }).first().getByRole('button', { name: 'Walk through' }).click();
        await player.locator('.ca-tour-player-title', { hasText: 'Walk through main' }).waitFor();
        await page.locator('.ca-flow-head h2', { hasText: 'main' }).waitFor();
        await player.getByRole('button', { name: 'Next' }).click();
        await page.locator('.ca-step.ca-on').first().waitFor();
        await player.getByRole('button', { name: 'Close the tour' }).click();
        await page.click('.ca-segmented button:has-text("Map")');
        await mapNode('pkg:rust').click();
        await page.locator('.ca-inspector[data-key="pkg:rust"]').getByRole('button', { name: 'Add to tour' }).click();
        const add = page.getByRole('dialog', { name: 'Add to tour' });
        await add.getByLabel('Tour title').fill('Rust core');
        await add.getByLabel(/What should a newcomer notice/).fill('The Rust package holds the engine.');
        await add.getByRole('button', { name: 'Add step' }).click();
        await page.click('.ca-segmented button:has-text("Tours")');
        const draftCard = page.locator('.ca-tour-card', { hasText: 'Rust core' });
        await draftCard.getByRole('button', { name: 'Play' }).click();
        await player.locator('h3', { hasText: 'rusty-core' }).waitFor();
        await page.locator('.ca-inspector[data-key="pkg:rust"]').waitFor();
        await player.getByRole('button', { name: 'Close the tour' }).click();
        await page.click('.ca-segmented button:has-text("Tours")');
        await draftCard.getByRole('button', { name: 'Discard' }).click();
        await draftCard.waitFor({ state: 'detached' });
        await page.click('.ca-segmented button:has-text("Map")');
        await page.selectOption('.ca-lens select', 'dependencies');
        await page.click('#tab-tree');

        // Hierarchy (the default tab): packages open under the system; a click collapses and re-expands.
        const rustPkg = page.locator('.tree [data-key="pkg:rust"]');
        const rustSrc = page.locator('.tree [data-key="dir:rust/src"]');
        assert.equal(await rustPkg.locator('.name').textContent(), 'rusty-core');
        await rustSrc.waitFor();
        await rustPkg.click();
        await rustSrc.waitFor({ state: 'detached' });
        await page.locator('.tree [data-key="pkg:rust"]').click();
        await rustSrc.waitFor();

        // View (projector): drill into the root package, see its port stubs, expand in place, explain an edge.
        await page.click('#tab-view');
        await page.click('button[data-action="drill"][data-key="pkg:."]');
        await page.locator('.view tr[data-key="dir:web/src"]').waitFor();
        await page.locator('.view td', { hasText: '@poly/shared' }).first().waitFor();
        await page.click('button[data-action="expand"][data-key="dir:web/src"]');
        await page.locator('.view tr[data-key="mod:web/src/index.ts"]').waitFor();
        await page.locator('.view h3 + div td', { hasText: 'index.ts' }).first().click();
        await page.locator('#detail h2', { hasText: '→' }).waitFor();

        await page.click('#tab-unresolved');
        await page.locator('#list td', { hasText: 'react' }).first().waitFor();

        await page.click('#tab-search');
        await page.fill('#filter', 'OrderSer');
        await page.locator('#list td', { hasText: 'cs/Orders/OrderService.cs' }).first().click();
        await page.locator('#detail h2', { hasText: 'cs/Orders/OrderService.cs' }).waitFor();

        await page.click('#tab-files');
        await page.fill('#filter', 'rb/bin');
        await page.locator('#list td', { hasText: 'rb/bin/run.rb' }).click();
        await page.locator('#detail a', { hasText: 'rb/lib/billing.rb' }).waitFor();

        // A .zip dropped on the page: same files, edges and symbols as the sample.
        await page.evaluate((b64) => {
            const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
            const dt = new DataTransfer();
            dt.items.add(new File([bytes], 'polyglot-main.zip', { type: 'application/zip' }));
            document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        }, zipBase64);
        await page.waitForFunction(() => /indexed polyglot-main/.test(document.getElementById('status').textContent));
        assert.equal(await stat(page, 'files'), String(GOLDEN_POLYGLOT.files.length), 'zip: files');
        assert.equal(await stat(page, 'edges'), String(GOLDEN_POLYGLOT.edges.length), 'zip: edges');

        // A watched folder (OPFS stands in for a picked one): a new file shows up without reloading.
        const writable = await page.evaluate(async () => !!(await navigator.storage.getDirectory()).getFileHandle && 'createWritable' in FileSystemFileHandle.prototype);
        if (writable) {
            await page.evaluate(async (files) => {
                const root = await navigator.storage.getDirectory();
                await root.removeEntry('watched', { recursive: true }).catch(() => undefined);
                const dir = await root.getDirectoryHandle('watched', { create: true });
                const write = async (p, text) => {
                    const parts = p.split('/');
                    let d = dir;
                    for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg, { create: true });
                    const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable();
                    await w.write(text);
                    await w.close();
                };
                for (const [p, text] of Object.entries(files)) await write(p, text);
                window.__watched = { dir, write };
                await window.codearchyPlayground.load({ kind: 'handle', handle: dir, watch: true }, 'watched');
            }, fixture);
            await page.waitForFunction(() => /watching for changes/.test(document.getElementById('status').textContent));
            await page.evaluate(() => window.__watched.write('web/src/addedLive.ts', "import { util } from './lib/util';\nexport const live = util;\n"));
            await page.waitForFunction(() => /changed on disk/.test(document.getElementById('status').textContent), undefined, { timeout: 20_000 });
            assert.equal(await stat(page, 'files'), String(GOLDEN_POLYGLOT.files.length + 1), 'live: the new file is indexed');
            assert.equal(await stat(page, 'edges'), String(GOLDEN_POLYGLOT.edges.length + 1), 'live: and its import resolved');
        }

        // A second session on the same profile: the persisted index is reused.
        await page.reload();
        await page.click('#load-sample');
        await page.waitForSelector('body[data-state="ready"]');
        if (storage.startsWith('OPFS')) assert.equal(await stat(page, 'parsed'), '0', 'warm reload parses nothing');

        // Host events: a host handler in the engine worker streams events to the page before it answers.
        const echoed = await page.evaluate(async () => {
            const engine = globalThis.__codearchyEngine;
            const events = [];
            const off = engine.onHostEvent((e) => events.push(e));
            const result = await engine.call('echoEvents', { count: 3 });
            off();
            return { result, events };
        });
        assert.deepEqual(echoed.result, { sent: 3 });
        assert.deepEqual(echoed.events.map((e) => e.i), [1, 2, 3], 'host events arrive in order, before the answer');

        // AI UI with the scripted demo client (?ai=demo): cards, chat with citations, settings, ask-before-sending.
        await page.goto(`${url}?ai=demo`);
        await page.click('#load-sample');
        await page.waitForSelector('body[data-state="ready"]');
        await mapNode('pkg:rust').click();
        const card = page.locator('.ca-card');
        await card.locator('.ca-chip', { hasText: 'auto-summary' }).waitFor();
        await card.getByRole('button', { name: 'Summarize with AI' }).click();
        await card.locator('.ca-chip', { hasText: 'AI · scripted' }).waitFor();
        await page.locator('.ca-inspector').getByRole('button', { name: 'Ask about this' }).click();
        const chat = page.locator('.ca-chat');
        await page.waitForFunction(() => /What does rusty-core do/.test(document.querySelector('.ca-chat textarea')?.value ?? '')); // the manifest's name
        await chat.getByRole('button', { name: 'Send', exact: true }).click();
        await chat.locator('.ca-cite', { hasText: 'rusty-core' }).waitFor();
        await chat.getByRole('button', { name: 'Show me' }).waitFor();
        assert.match(await chat.locator('.ca-chat-meta').textContent(), /demo · scripted/);
        // A citation shows its node on the map (select something else first).
        await mapNode('pkg:.').click();
        await page.locator('.react-flow__node[data-id="pkg:rust"] .ca-node:not(.ca-selected)').waitFor();
        await chat.locator('.ca-cite', { hasText: 'rusty-core' }).click();
        await page.locator('.react-flow__node[data-id="pkg:rust"] .ca-node.ca-selected').waitFor();
        // Architecture, designed by the (demo) architect model: named subsystems over the real code.
        await page.click('.ca-segmented button:has-text("Architecture")');
        await page.getByRole('button', { name: 'Design with AI' }).click();
        await page.locator('.ca-arch-kicker', { hasText: 'by scripted' }).waitFor();
        const core = page.locator('.ca-arch-type-subsystem').first();
        await core.click();
        const details = page.locator('.ca-arch-details');
        await details.locator('h3', { hasText: 'Core Platform' }).waitFor();
        assert.ok((await details.locator('.ca-arch-parts .ca-pill').count()) >= 1, 'the code it consists of');
        await details.locator('.ca-arch-parts .ca-pill').first().click();
        await page.locator('.ca-segmented button[aria-pressed="true"]', { hasText: 'Map' }).waitFor();
        // Settings: a key turns the cloud provider ready (the field never shows it); local only blocks it.
        await page.getByRole('button', { name: 'AI', exact: true }).click();
        const settings = page.getByRole('dialog', { name: 'AI settings' });
        const tab = (name) => settings.getByRole('tab', { name }).click();
        await settings.getByRole('status').getByText(/Chat uses/).waitFor(); // the banner says which model chats
        await tab('Providers');
        const cloud = settings.locator('[data-provider="cloud"]');
        await cloud.getByText('needs an API key').waitFor();
        await cloud.getByLabel('Cloud (demo) API key').fill('sk-demo-not-a-real-key-123456');
        await cloud.getByRole('button', { name: 'Save' }).click();
        await cloud.getByText(/ready · 1 model/).waitFor();
        await cloud.getByText('key saved').waitFor();
        // Local models: what's installed, a download with progress, use it, remove it.
        const local = settings.locator('[data-provider="demo"]');
        await local.getByText('Models on this machine').waitFor();
        await local.getByLabel('Model to download').fill('qwen3:8b');
        await local.getByRole('button', { name: 'Download' }).click();
        const pulled = local.locator('.ca-model:not(.ca-model-pulling)', { hasText: 'qwen3:8b' });
        await pulled.getByRole('button', { name: 'Use' }).click();
        await pulled.getByText('in use').waitFor();
        await local.getByRole('button', { name: 'Remove qwen3:8b' }).click();
        await local.getByRole('button', { name: 'Remove', exact: true }).click();
        await pulled.waitFor({ state: 'detached' });
        assert.equal(await cloud.getByLabel('Cloud (demo) API key').inputValue(), '', 'the key field is cleared after saving');
        await tab('Privacy');
        await settings.getByLabel(/Local only/).check();
        await tab('Providers');
        await cloud.getByText('Not on this machine, and the privacy tier is local only').waitFor();
        await tab('Privacy');
        await settings.getByRole('switch', { name: /Ask before sending/ }).check();
        await settings.getByRole('button', { name: 'Close' }).click();
        // Ask before sending: the preview appears; declining stops the request.
        await chat.locator('textarea').fill('where is the parser');
        await chat.getByRole('button', { name: 'Send', exact: true }).click();
        const preview = page.getByRole('dialog', { name: 'Send this request?' });
        await preview.getByText('where is the parser').first().waitFor({ state: 'attached' });
        await preview.getByRole('button', { name: "Don't send" }).click();
        await chat.locator('.ca-chat-error', { hasText: 'You declined to send this request' }).waitFor();

        assert.deepEqual(errors, [], 'no page errors');
        console.log(`✓ ${name.padEnd(8)} sample indexed, searched, inspected; zip dropped; ${writable ? 'live folder updated' : 'live folder skipped (no createWritable)'}; AI cards, chat, settings, preview; storage ${storage} (${Date.now() - started} ms)`);
    } catch (err) {
        failed++;
        console.log(`✗ ${name}: ${err.message}${errors.length ? `\n    page errors: ${errors.join(' | ')}` : ''}`);
    } finally {
        await context.close();
        await browser?.close();
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
}
close();
if (failed) process.exit(1);
console.log('\nplayground smoke passes');
process.exit(0);
