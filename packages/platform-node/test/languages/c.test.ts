import { describe, test } from 'vitest';
import * as assert from 'node:assert';
import { analyzeSource, assertSymbols } from '../helpers.js';

describe('C', () => {
    test('functions, types, variables and visibility; declarations are left out', async () => {
        const r = await analyzeSource('list.c', `
#include "list.h"
struct node { int value; struct { int a; } inner; struct node *next; };
struct forward;
union word { int i; char c[4]; };
enum color { RED, GREEN };
typedef struct { int x; } Point;
typedef struct pair_s { int a, b; } pair;
typedef enum { ON, OFF } Switch;
typedef unsigned long id_t;
typedef int (*compare)(const void *, const void *);

int counter = 0, limit;
static const char *names[] = { "a", "b" };
extern int elsewhere;
int prototype(int a);
int (*callback)(int) = 0;
char ***deep, grid[2][3];
void (*pick(int n))(int) { return 0; }

int add(int a, int b) { int local = a; return local + b; }
static void hidden(void) {}
char *copy(const char *s) { return 0; }
struct node **heads(void) { return 0; }
`);
        assert.strictEqual(r.parser, 'tree-sitter');
        assert.strictEqual(r.language, 'c');
        assertSymbols(r, [
            'class node*', 'class word*', 'enum color*', 'class Point*', 'class pair*', 'enum Switch*', 'type id_t*', 'type compare*',
            'variable counter*', 'variable limit*', 'variable names', 'variable callback*', 'variable deep*', 'variable grid*', 'function pick*',
            'function add*', 'function hidden', 'function copy*', 'function heads*',
        ]);
    });

    test('macros in front of a type, and macro blocks', async () => {
        const r = await analyzeSource('api.c', `
LUA_API int (lua_gettop) (lua_State *L) { return 1; }
LUALIB_API const char *lua_name (void) { return 0; }
CJSON_PUBLIC(cJSON *) cJSON_Create(void) { int z; return 0; }
TEST(suite, name) { int local = 1; }
TARGET_AVX2
int fast(void) { return 1; }
int WINAPI main(void) { return 0; }
enum last { FIRST,
  SECOND
};
#ifdef FEATURE
int feature(void) { return 1; }
#endif
`);
        assertSymbols(r, ['function lua_gettop*', 'function lua_name*', 'function cJSON_Create*', 'function feature*', 'function fast*', 'function main*', 'enum last*']);
        assert.strictEqual(r.symbols.find((s) => s.name === 'lua_name')!.startLine, 2, 'hiding a macro moves nothing');
    });

    test('includes: standard headers are left out, others keep their form', async () => {
        const r = await analyzeSource('main.c', `
#include <stdio.h>
#include <sys/types.h>
#include <zlib.h>
#include <mylib/api.h>
#include "util/str.h"
#ifdef X
#  include "x.h"
#endif
#include CONFIG_HEADER
// #include "commented.h"
`);
        assert.deepStrictEqual(r.imports.map((i) => i.source), ['<zlib.h>', '<mylib/api.h>', 'util/str.h', 'x.h']);
    });

    test('main is an entrypoint', async () => {
        const r = await analyzeSource('main.c', 'int main(int argc, char **argv) {\n  return run();\n}\n');
        assert.deepStrictEqual(r.entrypoints?.map((e) => `${e.kind} ${e.handler}`), ['main main']);
    });
});
