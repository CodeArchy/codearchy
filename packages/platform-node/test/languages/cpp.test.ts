import { describe, test } from 'vitest';
import * as assert from 'node:assert';
import { analyzeSource, assertSymbols } from '../helpers.js';

describe('C++', () => {
    test('classes, access, namespaces, methods inside and outside their class', async () => {
        const r = await analyzeSource('shape.cpp', `
#include <vector>
#include "shape.hpp"
namespace geo {
enum class Kind { Round, Flat };
using Id = int;
const int kMax = 3;
class Shape {
  int secret() { return 1; }
public:
  Shape() {}
  virtual double area() const = 0;
  int sides() const { int local = 4; return local; }
  void declared();
  template <typename T> T as() { return T(); }
protected:
  std::string& name() { return n; }
private:
  int n;
  struct Impl { int x; };
};
int freeFunction() { return 1; }
static int fileOnly() { return 1; }
void Shape::declared() { int q; }
}  // namespace geo
geo::Shape::~Shape() { int leaked; }
template <typename T> int geo::Box<T>::size() const { return 0; }
bool operator==(int a, Foo b) { int leaked; return true; }
namespace { int hidden = 1; void alsoHidden() {} }
extern "C" { void c_api() {} }
struct Plain { void open() {} };
typedef struct pair_s { int a; } pair;
`);
        assert.strictEqual(r.parser, 'tree-sitter');
        assert.strictEqual(r.language, 'cpp');
        assertSymbols(r, [
            'module geo*', 'enum geo.Kind*', 'type geo.Id*', 'variable geo.kMax*', 'class geo.Shape*',
            'method Shape.secret', 'method Shape.area*', 'method Shape.sides*', 'method Shape.as*', 'method Shape.name', 'class Shape.Impl',
            'function geo.freeFunction*', 'function geo.fileOnly', 'method Shape.declared*', 'method Box.size*',
            'variable hidden', 'function alsoHidden', 'function c_api*', 'class Plain*', 'method Plain.open*', 'class pair*',
        ]);
        assert.deepStrictEqual(r.imports.map((i) => i.source), ['shape.hpp']);
    });

    test('export macros on a class', async () => {
        const r = await analyzeSource('db.hpp', `
FMT_BEGIN_NAMESPACE
class LEVELDB_EXPORT DB : public Base {
 public:
  int Get() { return 1; }
};
struct API_VISIBLE(1) Options { int x; };
class FINAL_ONE final { };
class Flags { enum : unsigned { a = 1 }; };
FMT_END_NAMESPACE
`);
        assertSymbols(r, ['class DB*', 'method DB.Get*', 'class Options*', 'class FINAL_ONE*', 'class Flags*']);
        assert.strictEqual(r.symbols.find((s) => s.name === 'Get')!.startLine, 4);
    });

    test('.h is C++ when its content is, else C', async () => {
        const language = async (source: string) => (await analyzeSource('x.h', source)).language;
        assert.strictEqual(await language('struct p { int x; };\nint f(void);\n'), 'c');
        assert.strictEqual(await language('/* a class of things:\n class Foo { */\nint f(void); // std::string\n'), 'c');
        assert.strictEqual(await language('#ifdef __cplusplus\nextern "C" {\nclass Foo;\n#endif\nint f(void);\n#ifdef __cplusplus\n}\n#endif\n'), 'c');
        assert.strictEqual(await language('namespace a {\nint f();\n}\n'), 'cpp');
        assert.strictEqual(await language('class Foo {\npublic:\n  int f();\n};\n'), 'cpp');
        assert.strictEqual(await language('#include <vector>\nint f();\n'), 'cpp');
        assert.strictEqual(await language('template <typename T>\nT f(T x) { return x; }\n'), 'cpp');
    });
});
