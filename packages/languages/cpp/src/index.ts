/**
 * @codearchy/lang-cpp — the C++ language pack (tree-sitter query + rules).
 * See docs/guides/adding-a-language.md. Builds on the C pack.
 *
 * On top of C: classes with the methods defined in them, pure virtual methods,
 * methods defined outside their class (`void Foo::bar() {}`, listed under
 * `Foo`), namespaces and `using X = …`. Namespaces only group: what is inside
 * keeps its kind and has the namespace as its container. Constructors,
 * destructors and operators are left out, as in the Java and Dart packs.
 *
 * Visibility: `static` and anything in an unnamed namespace is private to its
 * file. A method defined in its class follows `public:` / `private:`; outside
 * its class that isn't visible, so it counts as exported.
 *
 * A `.h` file is C++ when its content says so (`looksLikeCpp`), else C.
 */
import { defineLanguage, type DefContext, type LanguagePack, type SyntaxNode } from '@codearchy/sdk';
import { C_QUERY, declared, hasStorageClass, hideApiMacros, isSystemHeader, refineC, resolveInclude } from '@codearchy/lang-c';

const CPP_QUERY = `${C_QUERY}
(field_declaration declarator: (_) @name default_value: (number_literal)) @def.function
(class_specifier name: (_) @name body: (_)) @def.class
(namespace_definition name: (_) @name) @def.module
(alias_declaration name: (type_identifier) @name) @def.type
(declaration_list (compound_statement "{" @name) @def.impl)
`;

/** C's rules, plus methods defined outside their class (`void Foo::bar() {}`). */
const refine: NonNullable<LanguagePack['refine']> = (def) => {
    // `typedef struct pair_s {…} pair` is listed once, as `pair`; `enum : int {…}` has no name.
    if (def.node.type.endsWith('_specifier') && (def.node.parent?.type === 'type_definition' || !def.nameNode.text)) return undefined;
    const refined = refineC(def);
    if (refined?.kind !== 'function') return refined;
    let name: SyntaxNode | null | undefined = declared(def.nameNode)?.name;
    if (name?.type !== 'qualified_identifier') return refined;
    while (name?.type === 'qualified_identifier') name = name.childForFieldName('name');
    if (name?.type === 'template_function') name = name.childForFieldName('name');
    return name?.type === 'identifier' ? { name: name.text, kind: 'method' } : undefined; // not `Foo::~Foo`, `Foo::operator=`
};

/** `Foo` for `ns::Foo<T>::bar`: the last scope before the name. */
function classOf(def: SyntaxNode): string | undefined {
    let node = def.childForFieldName('declarator');
    for (let i = 0; node && node.type !== 'qualified_identifier' && i < 6; i++) {
        node = node.childForFieldName('declarator') ?? node.namedChildren.find((c) => c?.type.endsWith('_declarator')) ?? null;
    }
    let scope: SyntaxNode | null = null;
    while (node?.type === 'qualified_identifier') {
        scope = node.childForFieldName('scope') ?? scope;
        node = node.childForFieldName('name');
    }
    return (scope?.type === 'template_type' ? scope.childForFieldName('name') : scope)?.text;
}

/** Under `public:` in its class, or anything but `private:` / `protected:` in a struct. */
function isPublicMember(def: SyntaxNode): boolean {
    let node = def;
    while (node.parent && node.parent.type !== 'field_declaration_list') {
        if (node.parent.type === 'translation_unit') return true;
        node = node.parent;
    }
    if (!node.parent) return true;
    for (let s = node.previousNamedSibling; s; s = s.previousNamedSibling) {
        if (s.type === 'access_specifier') return s.text.startsWith('public');
    }
    return node.parent.parent?.type !== 'class_specifier';
}

function inUnnamedNamespace(def: SyntaxNode): boolean {
    for (let n = def.parent; n; n = n.parent) if (n.type === 'namespace_definition' && !n.childForFieldName('name')) return true;
    return false;
}

function isExported({ node, kind, topLevel }: DefContext): boolean {
    if (inUnnamedNamespace(node)) return false;
    // `static` hides a function from other files, but a static member is still its class's.
    if (topLevel) return !hasStorageClass(node, 'static');
    return kind === 'method' ? isPublicMember(node) : kind === 'module' || (isPublicMember(node) && !hasStorageClass(node, 'static'));
}

/**
 * Hides an export macro between `class` and the name (`class LEVELDB_EXPORT
 * DB {`). The grammar would read the class as a function called `DB`.
 */
function hideClassMacros(source: string): string {
    return source.replace(
        /\b(class|struct|union)([ \t]{1,8})([A-Z][A-Z0-9_]{2,60}(?:\([^()\n]{0,80}\))?)(?=\s{1,8}(?!final\b)[A-Za-z_]\w{0,120}(?:<[^;{}\n]{0,200}>)?\s{0,8}(?:final\s{0,8})?[:{])/g,
        (_, keyword: string, space: string, macro: string) => keyword + space + ' '.repeat(macro.length)
    );
}

/** The source without comments and without what only a C++ compiler sees in a C header (`#ifdef __cplusplus`). */
function plainC(source: string): string {
    const code: string[] = [];
    let at = 0;
    while (at < source.length) {
        const open = source.indexOf('/*', at);
        const end = open < 0 ? -1 : source.indexOf('*/', open + 2);
        code.push(source.slice(at, open < 0 ? undefined : open));
        if (end < 0) break;
        at = end + 2;
    }
    const out: string[] = [];
    let skipping = false;
    for (const line of code.join(' ').split('\n')) {
        const directive = /^\s{0,40}#\s{0,20}(\w{1,20})(.{0,200})/.exec(line);
        if (directive && directive[1].startsWith('if') && directive[1] !== 'ifndef' && directive[2].includes('__cplusplus')) skipping = true;
        else if (skipping && directive && /^(?:endif|else|elif)$/.test(directive[1])) skipping = false;
        else if (!skipping) {
            const slashes = line.indexOf('//');
            out.push(slashes < 0 ? line : line.slice(0, slashes));
        }
    }
    return out.join('\n');
}

const CPP_ONLY = [
    /^[ \t]{0,80}(?:inline[ \t]{1,8})?namespace(?:[ \t]{1,8}[\w:]{1,200})?\s{0,80}\{/m,
    /^[ \t]{0,80}(?:enum[ \t]{1,8})?class[ \t]{1,8}[A-Za-z_]\w{0,120}(?:[ \t]{1,8}\w{1,120}){0,2}\s{0,80}[:;{]/m,
    /^[ \t]{0,80}template[ \t]{0,8}</m,
    /^[ \t]{0,80}(?:public|private|protected)[ \t]{0,8}:/m,
    /^[ \t]{0,80}using[ \t]{1,8}(?:namespace[ \t]|\w{1,120}[ \t]{0,8}=|[\w:]{1,200}::)/m,
    /^[ \t]{0,80}#[ \t]{0,8}include[ \t]{0,8}<[a-z_]{1,40}>/m,
    /\bstd::\w/,
];

/** Whether a header can only be C++. A header both languages accept stays C. */
export function looksLikeCpp(source: string): boolean {
    const code = plainC(source);
    return CPP_ONLY.some((re) => re.test(code));
}

const pack = defineLanguage({
    id: 'cpp',
    displayName: 'C++',
    extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx'],
    claims: { extensions: ['.h'], when: looksLikeCpp },
    grammar: 'tree-sitter-cpp.wasm',
    sample: '#include "b.hpp"\nnamespace geo {\nclass Shape {\npublic:\n  int area() { return 1; }\n};\n}\nint Shape::sides() { return 4; }\n',
    query: CPP_QUERY,
    containerKinds: ['class', 'module'],
    groupKinds: ['module'],
    prepare: (source) => hideClassMacros(hideApiMacros(source)),
    refine,
    isExported,
    containerName: classOf,
    importDetails: () => ({ specifiers: [], isDefault: false, isNamespace: true }),
    expandImport: (source) => (isSystemHeader(source) ? [] : [source]),
    resolveImport: resolveInclude,
});

export default pack;
