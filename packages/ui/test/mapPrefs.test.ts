import { afterEach, describe, expect, test, vi } from 'vitest';
import { loadAllEdges, saveAllEdges } from '../src/mapPrefs.js';
import { allDependencies } from '../src/model.js';

function memoryStorage() {
    const m = new Map<string, string>();
    return {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => void m.set(k, v),
        removeItem: (k: string) => void m.delete(k),
        size: () => m.size,
    };
}

afterEach(() => vi.unstubAllGlobals());

describe('"show all dependencies" per workspace', () => {
    test('is off until the viewer turns it on, and is kept per workspace', () => {
        const storage = memoryStorage();
        vi.stubGlobal('localStorage', storage);
        expect(loadAllEdges('shop')).toBe(false);
        saveAllEdges('shop', true);
        expect(loadAllEdges('shop')).toBe(true);
        expect(loadAllEdges('blog')).toBe(false);
        saveAllEdges('shop', false);
        expect(loadAllEdges('shop')).toBe(false);
        expect(storage.size()).toBe(0);
    });

    test('nothing breaks without storage, or when it is blocked', () => {
        vi.stubGlobal('localStorage', undefined);
        expect(() => saveAllEdges('shop', true)).not.toThrow();
        expect(loadAllEdges('shop')).toBe(false);

        const blocked = () => {
            throw new Error('SecurityError');
        };
        vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
        expect(() => saveAllEdges('shop', true)).not.toThrow();
        expect(loadAllEdges('shop')).toBe(false);
    });
});

describe('the "all dependencies" count', () => {
    test('reads naturally for none, one and many', () => {
        expect(allDependencies(0)).toBe('no dependencies');
        expect(allDependencies(1)).toBe('1 dependency');
        expect(allDependencies(43)).toBe('all 43 dependencies');
    });
});
