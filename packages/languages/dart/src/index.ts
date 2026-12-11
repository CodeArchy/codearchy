/**
 * @codearchy/lang-dart — the Dart language pack (tree-sitter query + rules).
 * See docs/guides/adding-a-language.md.
 *
 * Definitions: classes, mixins, extension types and named extensions (with
 * their methods and getters), enums, typedefs, and top-level functions,
 * getters and variables. Methods of an unnamed extension (`extension on
 * String`) are listed under the type they extend. Constructors, operators
 * and setters are left out, as in the Java and Kotlin packs.
 *
 * Visibility is Dart's: a name starting with `_` is private to its library;
 * everything else is exported.
 *
 * Imports are `import`, `export` and `part` directives, including the
 * alternatives of a conditional import (`import 'a.dart' if (dart.library.io)
 * 'b.dart'`). `part of` is not an import: the part's library already depends
 * on it. Relative URIs resolve from the file's directory. `package:name/x.dart`
 * resolves to `lib/x.dart` of the workspace package whose `pubspec.yaml` says
 * `name: name`, preferring the one nearest the importing file. `dart:` URIs
 * and packages that aren't in the workspace (from pub.dev) are external.
 */
import { defineLanguage, type ResolveContext, type SyntaxNode } from '@codearchy/sdk';

/** Workspace packages by pubspec `name:`, each with the directories that declare it. */
type PubPackages = Map<string, string[]>;

const pubCache = new WeakMap<ReadonlyMap<string, string>, PubPackages>();

/** The top-level `name:` of a pubspec.yaml. */
export function pubspecName(text: string): string | undefined {
    return text.match(/^name:[ \t]*["']?([A-Za-z0-9_]+)/m)?.[1];
}

function pubPackages(ctx: ResolveContext): PubPackages {
    let packages = pubCache.get(ctx.manifests);
    if (!packages) {
        packages = new Map();
        for (const [file, text] of ctx.manifests) {
            const name = pubspecName(text);
            if (!name) continue;
            const dirs = packages.get(name) ?? [];
            dirs.push(ctx.dirname(file));
            packages.set(name, dirs);
        }
        pubCache.set(ctx.manifests, packages);
    }
    return packages;
}

function sharedPrefix(a: string, b: string): number {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return i;
}

/** The package directory nearest `fromFile`: the one containing it, else the closest by path. */
function nearest(dirs: string[], fromFile: string): string {
    const within = (dir: string) => dir === '' || fromFile.startsWith(`${dir}/`);
    return dirs.reduce((best, dir) => {
        const score = (d: string) => (within(d) ? 1e6 + d.length : sharedPrefix(d, fromFile));
        return score(dir) > score(best) ? dir : best;
    });
}

function resolveImport(source: string, ctx: ResolveContext): string[] {
    if (source.startsWith('dart:')) return [];
    let target: string | undefined;
    const pkg = source.match(/^package:([^/]+)\/(.+)$/);
    if (pkg) {
        const dirs = pubPackages(ctx).get(pkg[1]);
        if (!dirs) return [];
        target = ctx.join(nearest(dirs, ctx.fromFile), 'lib', pkg[2]);
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(source)) {
        return []; // another scheme (http:, file:)
    } else {
        target = ctx.join(ctx.dirname(ctx.fromFile), source);
    }
    return target && ctx.exists(target) ? [target] : [];
}

/** `show` names narrow an import; anything else brings in the whole library. */
function importDetails(stmt: SyntaxNode) {
    const spec = stmt.type === 'library_import'
        ? stmt.namedChildren.find((c) => c?.type === 'import_specification')
        : stmt;
    const shown: string[] = [];
    for (const c of spec?.namedChildren ?? []) {
        if (c?.type !== 'combinator' || !c.text.startsWith('show')) continue;
        for (const id of c.namedChildren) if (id?.type === 'identifier') shown.push(id.text);
    }
    return { specifiers: shown, isDefault: false, isNamespace: shown.length === 0 };
}

const pack = defineLanguage({
    id: 'dart',
    displayName: 'Dart',
    extensions: ['.dart'],
    grammar: 'tree-sitter-dart_orchard.wasm',
    sample: "import 'b.dart';\nclass A {\n  void f() {}\n}\n",
    query: `
(class_definition name: (identifier) @name) @def.class
(mixin_declaration (mixin) . (identifier) @name) @def.class
(extension_type_declaration name: (identifier) @name) @def.class
(extension_declaration name: (identifier) @name) @def.class
(extension_declaration !name class: (_) @name) @def.impl
(enum_declaration name: (identifier) @name) @def.enum
(type_alias . (type_identifier) @name "=") @def.type
(type_alias (type_identifier) @name . (formal_parameter_list)) @def.type

(function_declaration signature: (function_signature name: (identifier) @name)) @def.function
(function_declaration signature: (getter_signature name: (identifier) @name)) @def.function
(program (function_signature name: (identifier) @name) @def.function)
(program (getter_signature name: (identifier) @name) @def.function)
(method_declaration signature: (method_signature (function_signature name: (identifier) @name))) @def.function
(method_declaration signature: (method_signature (getter_signature name: (identifier) @name))) @def.function
(declaration (function_signature name: (identifier) @name)) @def.function
(declaration (getter_signature name: (identifier) @name)) @def.function

(program (static_final_declaration_list (static_final_declaration . (identifier) @name) @def.variable))
(program (initialized_identifier_list (initialized_identifier . (identifier) @name) @def.variable))

(library_import (import_specification (uri (string_literal) @import.source))) @import.stmt
(library_import (import_specification (configurable_uri (uri (string_literal) @import.source)))) @import.stmt
(library_import (import_specification (configurable_uri (configuration_uri (uri (string_literal) @import.source))))) @import.stmt
(library_export (configurable_uri (uri (string_literal) @import.source))) @import.stmt
(library_export (configurable_uri (configuration_uri (uri (string_literal) @import.source)))) @import.stmt
(part_directive (uri (string_literal) @import.source)) @import.stmt
`,
    isExported: ({ name }) => !name.startsWith('_'),
    importDetails,
    resolveImport,
    manifests: ['pubspec.yaml'],
});

export default pack;
