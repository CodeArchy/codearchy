/**
 * @codearchy/lang-c — the C language pack (tree-sitter query + rules).
 * See docs/guides/adding-a-language.md. The C++ pack builds on this one.
 *
 * Definitions: functions with a body, structs and unions, enums, typedefs and
 * file-level variables. Declarations without a definition (prototypes, `extern`
 * variables, `struct x;`) are left out: the definition is the place to go to,
 * and two symbols for one function would hide its calls from Flows.
 *
 * Visibility is linkage: everything at file level except `static`.
 *
 * Imports are `#include`s. `"x.h"` resolves from the including file, then from
 * include directories; `<x.h>` from include directories only. There are no
 * build files to read those from, so they are inferred (see `resolveInclude`).
 * Standard library headers are left out.
 *
 * `.h` belongs to C, unless its content is C++ (the C++ pack claims it).
 */
import { defineLanguage, type DefKind, type ResolveContext, type SyntaxNode } from '@codearchy/sdk';

/**
 * What C and C++ share. A declarator (`*names[3]`, `(*callback)(int)`) nests
 * without limit, so the query captures it whole and `refineC` finds the name:
 * a pattern per shape would make the query many times slower to compile.
 */
export const C_QUERY = `
(function_definition type: (_) declarator: (_) @name) @def.function
(struct_specifier name: (_) @name body: (_)) @def.class
(union_specifier name: (_) @name body: (_)) @def.class
(enum_specifier name: (_) @name body: (_)) @def.enum
(type_definition declarator: (_) @name) @def.type
(declaration declarator: (_) @name @def.variable)

(function_definition body: (compound_statement "{" @name) @def.impl)
(translation_unit (compound_statement "{" @name) @def.impl)
(preproc_ifdef (compound_statement "{" @name) @def.impl)
(preproc_if (compound_statement "{" @name) @def.impl)

(preproc_include path: (string_literal) @import.source) @import.stmt
(preproc_include path: (system_lib_string) @import.source) @import.stmt
`;

/** The `declaration` a variable's name sits in (a few declarators up), or the definition itself. */
function declarationOf(node: SyntaxNode): SyntaxNode {
    let n: SyntaxNode | null = node;
    for (let i = 0; n && i < 6; i++, n = n.parent) if (n.type === 'declaration') return n;
    return node;
}

/** `static`, `extern`… on a definition. */
export function hasStorageClass(node: SyntaxNode, word: string): boolean {
    return declarationOf(node).namedChildren.some((c) => c?.type === 'storage_class_specifier' && c.text === word);
}

/** The name a declarator declares, and whether it declares a function (`f(int)`, not a pointer to one). */
export function declared(declarator: SyntaxNode): { name: SyntaxNode; isFunction: boolean } | undefined {
    let isFunction = false;
    let node: SyntaxNode | null | undefined = declarator;
    for (let i = 0; node && i < 16; i++) {
        switch (node.type) {
            case 'identifier':
            case 'field_identifier':
            case 'type_identifier':
            case 'qualified_identifier':
                return { name: node, isFunction };
            case 'function_declarator':
                isFunction = true;
                break;
            case 'pointer_declarator':
            case 'reference_declarator':
                isFunction = false; // outside a function declarator: what it returns; inside: a pointer to one
                break;
            case 'template_function':
                node = node.childForFieldName('name');
                continue;
            default:
                if (!node.type.endsWith('_declarator')) return undefined; // operators, destructors, structured bindings
        }
        node = node.childForFieldName('declarator') ?? node.namedChildren.find((n) => n && /(?:_declarator|identifier)$/.test(n.type));
    }
    return undefined;
}

type Captured = { node: SyntaxNode; nameNode: SyntaxNode; kind: DefKind };

export function refineC({ node, nameNode, kind }: Captured): { name: string; kind: DefKind } | undefined {
    if (kind !== 'function' && kind !== 'variable' && kind !== 'type') return { name: nameNode.text, kind };
    const found = declared(nameNode);
    if (!found) return undefined;
    const name = found.name.text;
    if (kind === 'function') return found.isFunction ? { name, kind } : undefined;
    if (kind === 'variable') {
        // A prototype, `extern int x;`, or a macro without `;` that the parser took for a variable.
        if (found.isFunction || found.name.type !== 'identifier') return undefined;
        if (node.type !== 'init_declarator' && hasStorageClass(node, 'extern')) return undefined;
        return declarationOf(node).text.endsWith(';') ? { name, kind } : undefined;
    }
    // `typedef struct {…} Point;` is the struct; `typedef struct point *PointRef;` is a type.
    const type = node.childForFieldName('type');
    if (nameNode.type !== 'type_identifier' || !type?.childForFieldName('body')) return { name, kind };
    return { name, kind: type.type === 'enum_specifier' ? 'enum' : 'class' };
}

/** The standard library (C23) and the POSIX headers nearly every C program includes. */
const SYSTEM_HEADERS = new Set(
    (
        'assert complex ctype errno fenv float inttypes iso646 limits locale math setjmp signal stdalign stdarg stdatomic stdbit stdbool ' +
        'stdckdint stddef stdint stdio stdlib stdnoreturn string tgmath threads time uchar wchar wctype ' +
        'unistd fcntl pthread dirent dlfcn netdb poll sched semaphore strings syslog termios windows'
    ).split(' ')
);
const SYSTEM_DIRS = ['sys/', 'arpa/', 'netinet/', 'net/', 'linux/', 'mach/'];

/** `<stdio.h>`, `<sys/types.h>`, C++'s `<vector>`: never part of the workspace. */
export function isSystemHeader(source: string): boolean {
    if (!source.startsWith('<')) return false;
    const name = source.slice(1, -1).trim();
    if (!name.includes('.') && !name.includes('/')) return true; // C++'s <vector>, <cstdio>
    return SYSTEM_DIRS.some((d) => name.startsWith(d)) || (name.endsWith('.h') && SYSTEM_HEADERS.has(name.slice(0, -2)));
}

/** Folders a compiler is usually pointed at, beside the project's own root. */
const INCLUDE_DIRS = ['', 'include', 'inc', 'src'];

const sharedFolders = (a: string, b: string): number => {
    const x = a.split('/');
    const y = b.split('/');
    let i = 0;
    while (i < x.length - 1 && i < y.length - 1 && x[i] === y[i]) i++;
    return i;
};

/**
 * The file an `#include` means. `"x.h"` looks beside the including file first.
 * Then, from that folder up to the workspace root, the folder itself and its
 * `include/`, `inc/` and `src/`. Then any file whose path ends in the included
 * one (another module's `include/`), if one is clearly the nearest. `<x.h>`
 * without a folder is only taken from an include folder: it is most often a
 * library's.
 */
export function resolveInclude(source: string, ctx: ResolveContext): string[] {
    const angle = source.startsWith('<');
    const name = (angle ? source.slice(1, -1) : source).trim().replace(/\\/g, '/');
    if (!name || name.startsWith('/')) return [];
    let dir = ctx.dirname(ctx.fromFile);
    if (!angle) {
        const beside = ctx.join(dir, name);
        if (beside && ctx.exists(beside)) return [beside];
    }
    for (;;) {
        for (const sub of INCLUDE_DIRS) {
            const target = ctx.join(dir, sub, name);
            if (target && target !== ctx.fromFile && ctx.exists(target)) return [target];
        }
        if (!dir) break;
        dir = ctx.dirname(dir);
    }
    const parts = name.split('/');
    if (parts.includes('..')) return [];
    const found = ctx
        .filesNamed(parts[parts.length - 1])
        .filter((f) => f !== ctx.fromFile && f.endsWith(`/${name}`))
        .filter((f) => !angle || parts.length > 1 || /(?:^|\/)(?:include|inc)\/[^/]+$/.test(f))
        .map((file) => ({ file, near: sharedFolders(file, ctx.fromFile) }))
        .sort((a, b) => b.near - a.near);
    if (found.length === 0 || (found.length > 1 && found[1].near === found[0].near)) return [];
    return [found[0].file];
}

/** Same length, spaces for what the parser should not see: positions stay right. */
const blank = (text: string) => text.replace(/[^\n]/g, ' ');

const TYPE_WORDS = 'const|unsigned|signed|struct|enum|void|int|char|long|short|float|double|bool|size_t';

/**
 * Hides macros the grammar would take for part of a definition (it has no
 * preprocessor), by the usual shape of a macro's name, ALL_CAPS:
 *   - alone on a line, before more code: `FMT_BEGIN_NAMESPACE`, `TARGET_AVX2`;
 *   - in front of a type: `LUA_API int f(void)`;
 *   - between a type and a function's name: `int WINAPI main(void)`.
 */
export function hideApiMacros(source: string): string {
    return source
        .replace(/^[ \t]{0,40}[A-Z][A-Z0-9_]{2,60}[ \t]{0,40}$(?=\s{1,80}[A-Za-z_#~[/]|\s{0,80}$(?![\s\S]))/gm, blank)
        .replace(
            new RegExp(`^((?:(?:static|extern|inline)[ \\t]{1,4}){0,3})([A-Z][A-Z0-9_]{2,60})(?=[ \\t]{1,8}(?:${TYPE_WORDS})\\b)`, 'gm'),
            (_, before: string, macro: string) => before + blank(macro)
        )
        .replace(
            new RegExp(`\\b((?:${TYPE_WORDS})[ \\t*]{1,8})([A-Z][A-Z0-9_]{2,60})(?=[ \\t]{1,8}[A-Za-z_]\\w{0,120}[ \\t]{0,4}\\()`, 'g'),
            (_, before: string, macro: string) => before + blank(macro)
        );
}

const pack = defineLanguage({
    id: 'c',
    displayName: 'C',
    extensions: ['.c', '.h'],
    grammar: 'tree-sitter-c.wasm',
    sample: '#include "b.h"\nstruct point { int x; };\nint area(struct point *p) { return p->x; }\n',
    query: C_QUERY,
    // C types have no members of their own: a struct inside a struct is part of it.
    containerKinds: [],
    prepare: hideApiMacros,
    refine: refineC,
    isExported: ({ node, topLevel }) => topLevel && !hasStorageClass(node, 'static'),
    importDetails: () => ({ specifiers: [], isDefault: false, isNamespace: true }),
    expandImport: (source) => (isSystemHeader(source) ? [] : [source]),
    resolveImport: resolveInclude,
});

export default pack;
