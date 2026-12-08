import { describe, test } from 'vitest';
import * as assert from 'node:assert';
import { analyzeSource, assertSymbols } from '../helpers.js';

describe('Lua', () => {
    test('a module: functions on the returned table, local helpers, requires', async () => {
        const r = await analyzeSource('shapes.lua', `
local json = require("dkjson")
local util = require "app.util"
local cfg = require('app.config')
local mod = dofile("lib/other.lua")
local ok = pcall(require, "optional")

local M = {}
local cache = {}
local VERSION = "1.0"

function M.area(w, h) return w * h end
function M:draw()
  local function inner() end
end
M.scale = function(s) return s end
function cache.get(k) end

local function helper() end
local fmt = function() end

return M
`);
        assert.strictEqual(r.parser, 'tree-sitter');
        // `kind Container.name`, with * when exported.
        assertSymbols(r, [
            'function fmt',
            'function helper',
            'method M.area*',
            'method M.draw*',
            'method M.scale*',
            'method cache.get',
            'module M*',
            'module cache',
        ]);
        assert.deepStrictEqual(r.imports.map((i) => i.source), ['dkjson', 'app.util', 'app.config']);
    });

    test('globals, and a file that returns a table of names', async () => {
        const r = await analyzeSource('api.lua', `
Shape = {}
function Shape.new() end
function global_fn() end
local function list() end
local function hidden() end
local Store = {}
function Store.put() end

return { list = list, Store = Store }
`);
        assertSymbols(r, [
            'function global_fn*',
            'function hidden',
            'function list*',
            'method Shape.new*',
            'method Store.put*',
            'module Shape*',
            'module Store*',
        ]);
        assert.deepStrictEqual(r.imports, []);
    });
});
