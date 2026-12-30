import { describe, test, beforeAll } from 'vitest';
import * as assert from 'node:assert';
import * as path from 'node:path';
import { buildGraph, buildHierarchy, classifyFiles, DEFAULT_EXCLUDE_PATTERNS, DEFAULT_LANGUAGE_IDS, readManifests } from '@codearchy/core';
import type { ArchitectureGraph } from '@codearchy/protocol';
import { createNodeAnalyzer, fromPosix, walkFiles } from '../src/index.js';
import { FIXTURES } from './helpers.js';

async function buildFixtureGraph(name: string): Promise<ArchitectureGraph> {
    const root = path.join(FIXTURES, name);
    const discovery = classifyFiles(await walkFiles(root), { languages: DEFAULT_LANGUAGE_IDS, excludePatterns: DEFAULT_EXCLUDE_PATTERNS, maxFiles: 0 }, 'walk');
    const { analyzer, fs } = await createNodeAnalyzer({ root, maxFileSize: 1_000_000 });
    const analyses = await analyzer.analyzeAll(discovery.sourceFiles);
    const manifests = await readManifests(fs, discovery.manifests);
    return buildGraph(analyses.values(), manifests, { toHostPath: (p) => fromPosix(root, p) });
}

function edgesFrom(graph: ArchitectureGraph, source: string): string[] {
    return graph.edges.filter((e) => e.source === source).map((e) => e.target).sort();
}

describe('Dependency graph (polyglot fixture)', () => {
    let graph: ArchitectureGraph;

    beforeAll(async () => {
        graph = await buildFixtureGraph('polyglot');
    });

    test('every fixture file is parsed with tree-sitter', () => {
        assert.strictEqual(graph.metadata.parserStats?.regex, 0);
        assert.strictEqual(graph.metadata.parserStats?.treeSitter, graph.nodes.length);
        assert.deepStrictEqual(graph.metadata.languages.sort(), DEFAULT_LANGUAGE_IDS.slice().sort());
    });

    test('node ids are workspace-relative POSIX paths', () => {
        assert.ok(graph.nodes.some((n) => n.id === 'web/src/index.ts'));
        assert.ok(graph.nodes.every((n) => !n.id.includes('\\') && !path.isAbsolute(n.id)));
        assert.ok(graph.nodes.every((n) => path.isAbsolute(n.filePath)), 'host paths are absolute');
    });

    test('Ruby (pack resolveImport hook): require_relative, lib/ load path, gems are external', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'rb/bin/run.rb'), ['rb/lib/billing.rb']);
        assert.deepStrictEqual(edgesFrom(graph, 'rb/lib/billing.rb'), ['rb/lib/billing/invoice.rb']);
        assert.deepStrictEqual(edgesFrom(graph, 'rb/lib/billing/invoice.rb'), ['rb/lib/billing/money.rb']);
        assert.deepStrictEqual(edgesFrom(graph, 'rb/tasks/release.rake'), ['rb/lib/billing.rb']);
    });

    test('Lua (pack resolveImport hook): a.b → a/b.lua or a/b/init.lua, lua/ and src/ trees, rocks are external', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'lua/main.lua'), ['lua/app/models/init.lua', 'lua/app/router.lua']);
        assert.deepStrictEqual(edgesFrom(graph, 'lua/app/router.lua'), ['lua/app/models/user.lua']);
        assert.deepStrictEqual(edgesFrom(graph, 'lua/app/models/init.lua'), ['lua/app/models/user.lua']);
        assert.deepStrictEqual(edgesFrom(graph, 'lua/nvim/plugin/myplug.lua'), ['lua/nvim/lua/myplug/config.lua']);
        assert.deepStrictEqual(edgesFrom(graph, 'lua/rock/bin/tool.lua'), ['lua/rock/src/rock/core.lua']);
    });

    test('Dart (pack resolveImport + pubspec.yaml): package: imports by pubspec name, relative, conditional, export, part', () => {
        // package:my_app → dart/app/lib, package:shared → dart/shared/lib; flutter and dart: are external.
        assert.deepStrictEqual(edgesFrom(graph, 'dart/app/lib/main.dart'), ['dart/app/lib/src/router.dart', 'dart/shared/lib/models.dart']);
        assert.deepStrictEqual(edgesFrom(graph, 'dart/app/lib/src/router.dart'), [
            'dart/app/lib/src/platform/io.dart',
            'dart/app/lib/src/platform/stub.dart',
            'dart/app/lib/src/widgets/button.dart',
        ]);
        assert.deepStrictEqual(edgesFrom(graph, 'dart/app/test/router_test.dart'), ['dart/app/lib/src/router.dart']);
        assert.deepStrictEqual(edgesFrom(graph, 'dart/shared/lib/models.dart'), ['dart/shared/lib/src/user.dart']);
        assert.deepStrictEqual(edgesFrom(graph, 'dart/shared/lib/src/user.dart'), ['dart/shared/lib/src/user.g.dart']);
        assert.deepStrictEqual(edgesFrom(graph, 'dart/shared/lib/src/user.g.dart'), []);
    });

    test('C and C++ (pack resolveImport hook): beside the file, include/ folders, another module; libraries are external', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'c/src/main.c'), ['c/include/calc/calc.h', 'c/src/util/str.h']);
        assert.deepStrictEqual(edgesFrom(graph, 'c/src/calc.c'), ['c/include/calc/calc.h']);
        assert.deepStrictEqual(edgesFrom(graph, 'c/include/calc/calc.h'), ['c/include/calc/types.h']);
        assert.deepStrictEqual(edgesFrom(graph, 'c/tools/dump.c'), ['c/src/util/str.h']); // <zlib.h> is external
        assert.deepStrictEqual(edgesFrom(graph, 'cpp/src/main.cpp'), ['cpp/include/shop/cart.h']);
        assert.deepStrictEqual(edgesFrom(graph, 'cpp/src/cart.cc'), ['cpp/include/shop/cart.h']);
        assert.deepStrictEqual(edgesFrom(graph, 'cpp/include/shop/cart.h'), ['cpp/libs/money/include/money/money.hpp']);
        // .h goes by content.
        const language = (id: string) => graph.nodes.find((n) => n.id === id)?.metadata.language;
        assert.deepStrictEqual([language('c/include/calc/calc.h'), language('cpp/include/shop/cart.h')], ['c', 'cpp']);
    });

    test('TypeScript: relative, tsconfig paths, workspace package, ESM .js → .ts', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'web/src/index.ts'), [
            'packages/shared/src/index.ts',
            'web/src/esm.ts',
            'web/src/lib/util.ts',
            'web/src/ui/Button.tsx',
        ]);
        assert.deepStrictEqual(edgesFrom(graph, 'web/src/legacy.cjs'), ['web/src/lib/util.ts']);
    });

    test('Python: absolute + relative imports; stdlib names never match local files', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'py/app/main.py'), [
            'py/app/config.py',
            'py/app/models/__init__.py',
            'py/app/models/user.py',
            'py/app/services/billing.py',
        ]);
    });

    test('Java/Kotlin: FQN across languages, wildcard and same-package narrowed by use', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'jvm/src/main/java/com/acme/orders/OrderService.java'), [
            'jvm/src/main/java/com/acme/orders/OrderRepo.java',
            'jvm/src/main/java/com/acme/util/Strings.java',
            'jvm/src/main/kotlin/com/acme/payments/PaymentClient.kt',
        ]);
    });

    test('Go: module path from go.mod, narrowed to files whose names are used', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'go/cmd/server/main.go'), ['go/internal/store/store.go']);
        assert.deepStrictEqual(edgesFrom(graph, 'go/internal/store/helper.go'), ['go/internal/store/store.go']);
        assert.deepStrictEqual(edgesFrom(graph, 'go/internal/store/other.go'), []);
    });

    test('Rust: mod declarations, crate:: and super:: paths', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'rust/src/lib.rs'), [
            'rust/src/config.rs',
            'rust/src/handlers/mod.rs',
            'rust/src/models.rs',
        ]);
        assert.deepStrictEqual(edgesFrom(graph, 'rust/src/handlers/mod.rs'), ['rust/src/config.rs', 'rust/src/models.rs']);
    });

    test('C#: using narrows a namespace to the types referenced', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'cs/Orders/OrderService.cs'), ['cs/Billing/Invoice.cs']);
    });

    test('PHP: use FQN and require_once with __DIR__', () => {
        assert.deepStrictEqual(edgesFrom(graph, 'php/src/Http/UserController.php'), [
            'php/src/Http/helpers.php',
            'php/src/Models/User.php',
        ]);
    });
});

describe('Hierarchy (polyglot fixture)', () => {
    test('packages from manifests, compressed chains, every module and edge placed', async () => {
        const root = path.join(FIXTURES, 'polyglot');
        const d = classifyFiles(await walkFiles(root), { languages: DEFAULT_LANGUAGE_IDS, excludePatterns: DEFAULT_EXCLUDE_PATTERNS, maxFiles: 0 }, 'walk');
        const { analyzer, fs } = await createNodeAnalyzer({ root, maxFileSize: 1_000_000 });
        const manifests = await readManifests(fs, d.manifests);
        const graph = buildGraph((await analyzer.analyzeAll(d.sourceFiles)).values(), manifests);
        const h = buildHierarchy(graph, { systemName: 'polyglot', packageMarkers: d.packageMarkers, manifests });

        const packages = Object.fromEntries(h.nodes.filter((n) => n.kind === 'package').map((n) => [n.key, n.name]));
        assert.deepStrictEqual(packages, { 'pkg:packages/shared': '@poly/shared', 'pkg:go': 'app', 'pkg:php': 'php', 'pkg:.': 'poly', 'pkg:rust': 'rusty-core',
            // pubspec.yaml names, not folder names
            'pkg:dart/app': 'my_app', 'pkg:dart/shared': 'shared' });
        assert.ok(h.nodes.some((n) => n.key === 'dir:jvm/src/main/java/com/acme' && n.name === 'java/com/acme'), 'chains are compressed');
        assert.strictEqual(h.nodes.filter((n) => n.kind === 'module').length, graph.nodes.length);
        assert.strictEqual(h.edges.length, graph.edges.length);
        assert.strictEqual(h.nodes[0].modules, graph.nodes.length);
    });
});
