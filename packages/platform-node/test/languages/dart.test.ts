import { describe, test } from 'vitest';
import * as assert from 'node:assert';
import { analyzeSource, assertSymbols } from '../helpers.js';

describe('Dart', () => {
    test('classes, mixins, enums, extensions, typedefs and top-level members; _ is private', async () => {
        const r = await analyzeSource('shapes.dart', `
library shapes;

const kMaxSides = 12;
final _cache = <String, int>{};
var counter = 0, total = 1;

typedef Callback = void Function(int);
typedef void LegacyCallback(int value);

int area(int w, int h) => w * h;
void _helper() {
  void inner() {}
  var local = 1;
}
String get version => '1.0';
external int nativeSum(int a, int b);

abstract class Shape extends Base with Named implements Comparable<Shape> {
  final int sides;
  static const zero = 0;
  Shape(this.sides);
  Shape.named() : sides = 0;
  factory Shape.square() => Square();
  double area();
  int get count => sides;
  set count(int v) {}
  void _secret() {}
  Shape operator +(Shape other) => this;
  static Shape parse(String s) => Square();
}

class _Hidden {}

mixin Named on Base {
  String describe() => 'named';
}

enum Color {
  red,
  green;
  String label() => name;
}

extension StringX on String {
  int get twice => length * 2;
}

extension on List<int> {
  int sum() => 0;
}

extension type Meters(int value) {
  Meters plus(Meters o) => Meters(value + o.value);
}

sealed class Result<T> {}
`);
        assert.strictEqual(r.parser, 'tree-sitter');
        // `kind Container.name`, with * when exported.
        assertSymbols(r, [
            'class Meters*',
            'class Named*',
            'class Result*',
            'class Shape*',
            'class StringX*',
            'class _Hidden',
            'enum Color*',
            'function _helper',
            'function area*',
            'function nativeSum*',
            'function version*',
            'method Color.label*',
            'method List.sum*',
            'method Meters.plus*',
            'method Named.describe*',
            'method Shape._secret',
            'method Shape.area*',
            'method Shape.count*',
            'method Shape.parse*',
            'method StringX.twice*',
            'type Callback*',
            'type LegacyCallback*',
            'variable _cache',
            'variable counter*',
            'variable kMaxSides*',
            'variable total*',
        ]);
        assert.deepStrictEqual(r.imports, []);
    });

    test('import, export and part directives; part of is not an import', async () => {
        const r = await analyzeSource('lib/app.dart', `
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:my_app/models/user.dart' as models;
import 'src/util.dart' show slugify, titleCase hide other;
import "src/config.dart" deferred as config;
import 'src/io_stub.dart'
    if (dart.library.io) 'src/io_native.dart'
    if (dart.library.js_interop) 'src/io_web.dart';
export 'src/public.dart' show Api;
part 'app.g.dart';
part of 'library.dart';

void main() {
  final s = 'not_an_import.dart';
}
`);
        assert.deepStrictEqual(r.imports.map((i) => i.source), [
            'dart:async',
            'package:flutter/material.dart',
            'package:my_app/models/user.dart',
            'src/util.dart',
            'src/config.dart',
            'src/io_stub.dart',
            'src/io_native.dart',
            'src/io_web.dart',
            'src/public.dart',
            'app.g.dart',
        ]);
        const util = r.imports.find((i) => i.source === 'src/util.dart');
        assert.deepStrictEqual(util && [util.specifiers, util.isNamespace], [['slugify', 'titleCase'], false]);
        const models = r.imports.find((i) => i.source === 'package:my_app/models/user.dart');
        assert.deepStrictEqual(models && [models.specifiers, models.isNamespace], [[], true]);
    });
});
