/**
 * @codearchy/lang-lua — the Lua language pack (tree-sitter query + rules).
 * See docs/guides/adding-a-language.md.
 *
 * Definitions: functions (`function f()`, `local function f()`,
 * `local f = function() end`), functions on a table (`function M.f()`,
 * `function M:f()`, `M.f = function() end`, listed as methods of `M`), and
 * tables assigned at the top level (`local M = {}`), as modules.
 *
 * Exports follow the module pattern: what the file returns (`return M`, or the
 * names in `return { f = f }`) and anything global (no `local`) is exported,
 * and so are the functions of an exported table.
 *
 * Imports are `require` calls with a string literal (`require "a.b"`,
 * `require("a.b")`). `a.b` resolves to `a/b.lua` or `a/b/init.lua`, looked up
 * from the file's directory up to the workspace root, nearest first, and at
 * each level also under `lua/` (Neovim plugins) and `src/` (LuaRocks). Anything
 * not found (the standard library, rocks) is external. `dofile`, `loadfile` and
 * `require` through a variable or `pcall` are not followed.
 */
import { defineLanguage, type DefContext, type ResolveContext, type SyntaxNode } from '@codearchy/sdk';

function chunkOf(node: SyntaxNode): SyntaxNode {
    let n = node;
    while (n.parent) n = n.parent;
    return n;
}

/** `local function f()` and `local x = ...` start with the `local` keyword. */
function isLocal(def: SyntaxNode): boolean {
    const decl = def.type === 'assignment_statement' ? def.parent : def;
    return decl?.type === 'variable_declaration' || (decl?.type === 'function_declaration' && decl.text.startsWith('local'));
}

/** The first name an assignment assigns to (`M` in `local M = {}`, `M.f` in `M.f = ...`). */
function assignedName(stmt: SyntaxNode): SyntaxNode | null {
    return stmt.namedChildren[0]?.childForFieldName('name') ?? null;
}

/** The table a function is declared on: `M` in `function M.f()`, `function M:f()` and `M.f = function() end`. */
function tableOf(def: SyntaxNode): string | undefined {
    const target = def.type === 'function_declaration' ? def.childForFieldName('name') : assignedName(def);
    if (target?.type !== 'dot_index_expression' && target?.type !== 'method_index_expression') return undefined;
    return target.childForFieldName('table')?.text;
}

/** Names the file's top-level `return` hands out: `return M`, or the values in `return { f = f, M = M }`. */
function returnedNames(chunk: SyntaxNode): Set<string> {
    const names = new Set<string>();
    const ret = chunk.namedChildren.filter((c) => c?.type === 'return_statement').pop();
    for (const value of ret?.namedChildren[0]?.namedChildren ?? []) {
        if (value?.type === 'identifier') names.add(value.text);
        if (value?.type === 'table_constructor') {
            for (const field of value.namedChildren) {
                const v = field?.childForFieldName('value');
                if (v?.type === 'identifier') names.add(v.text);
            }
        }
    }
    return names;
}

/** Top-level names declared `local`. */
function localNames(chunk: SyntaxNode): Set<string> {
    const names = new Set<string>();
    for (const c of chunk.namedChildren) {
        if (c?.type === 'variable_declaration') {
            const stmt = c.namedChildren.find((n) => n?.type === 'assignment_statement');
            for (const n of stmt?.namedChildren[0]?.childrenForFieldName('name') ?? []) if (n?.type === 'identifier') names.add(n.text);
        } else if (c?.type === 'function_declaration' && isLocal(c)) {
            const n = c.childForFieldName('name');
            if (n?.type === 'identifier') names.add(n.text);
        }
    }
    return names;
}

function isExported({ node, name, kind }: DefContext): boolean {
    const chunk = chunkOf(node);
    const returned = returnedNames(chunk);
    if (kind === 'method') {
        // A function on a table is as visible as the table: returned, or global.
        const table = (tableOf(node) ?? '').split(/[.:]/)[0];
        return returned.has(table) || !localNames(chunk).has(table);
    }
    return returned.has(name) || !isLocal(node);
}

function resolveImport(source: string, ctx: ResolveContext): string[] {
    const path = source.replace(/\.lua$/, '').replace(/\./g, '/');
    if (!path || path.startsWith('/')) return [];
    for (let dir = ctx.dirname(ctx.fromFile); ; dir = ctx.dirname(dir)) {
        for (const base of [dir, ctx.join(dir, 'lua'), ctx.join(dir, 'src')]) {
            if (base === undefined) continue;
            for (const file of [`${path}.lua`, `${path}/init.lua`]) {
                const candidate = ctx.join(base, file);
                if (candidate && ctx.exists(candidate)) return [candidate];
            }
        }
        if (dir === '') return [];
    }
}

const pack = defineLanguage({
    id: 'lua',
    displayName: 'Lua',
    extensions: ['.lua'],
    grammar: 'tree-sitter-lua.wasm',
    sample: 'local util = require("app.util")\nlocal M = {}\nfunction M.area(w, h) return w * h end\nreturn M\n',
    query: `
(function_declaration name: (identifier) @name) @def.function
(function_declaration name: (dot_index_expression field: (identifier) @name)) @def.method
(function_declaration name: (method_index_expression method: (identifier) @name)) @def.method
(assignment_statement
  (variable_list . name: (identifier) @name)
  (expression_list . value: (function_definition))) @def.function
(assignment_statement
  (variable_list . name: (dot_index_expression field: (identifier) @name))
  (expression_list . value: (function_definition))) @def.method
(assignment_statement
  (variable_list . name: (identifier) @name)
  (expression_list . value: (table_constructor))) @def.module
(function_call
  name: (identifier) @_fn
  arguments: (arguments . (string content: (string_content) @import.source))
  (#eq? @_fn "require")) @import.stmt
`,
    isExported,
    containerName: tableOf,
    importDetails: () => ({ specifiers: [], isDefault: false, isNamespace: true }),
    resolveImport,
});

export default pack;
