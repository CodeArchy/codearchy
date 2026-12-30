/**
 * Built-in language packs: each lives in its own package
 * (packages/languages/<id>, `@codearchy/lang-<id>`) and is registered here.
 * Adding a language: `pnpm new:language` (see docs/guides/adding-a-language.md).
 */
import type { LanguagePack } from '@codearchy/sdk';
import csharp from '@codearchy/lang-csharp';
import go from '@codearchy/lang-go';
import java from '@codearchy/lang-java';
import javascript from '@codearchy/lang-javascript';
import kotlin from '@codearchy/lang-kotlin';
import php from '@codearchy/lang-php';
import python from '@codearchy/lang-python';
import rust from '@codearchy/lang-rust';
import typescript from '@codearchy/lang-typescript';
import ruby from '@codearchy/lang-ruby';
import lua from '@codearchy/lang-lua';
import dart from '@codearchy/lang-dart';
import c from '@codearchy/lang-c';
import cpp from '@codearchy/lang-cpp';
// new:language — imports above this line

export { expandRustUse } from '@codearchy/lang-rust';

// ─── registry ───────────────────────────────────────────────────────────────

export const LANGUAGE_PACKS: LanguagePack[] = [
    typescript,
    javascript,
    python,
    java,
    kotlin,
    go,
    rust,
    csharp,
    php,
    ruby,
    lua,
    dart,
    c,
    cpp,
    // new:language — packs above this line
];

export const DEFAULT_LANGUAGE_IDS = LANGUAGE_PACKS.map((p) => p.id);

/** Manifest file names packs read in `resolveImport` (Dart's `pubspec.yaml`). */
export const PACK_MANIFEST_FILES: ReadonlySet<string> = new Set(LANGUAGE_PACKS.flatMap((p) => p.manifests ?? []));

const PACK_BY_EXTENSION = new Map<string, LanguagePack>();
for (const pack of LANGUAGE_PACKS) {
    for (const ext of pack.extensions) PACK_BY_EXTENSION.set(ext, pack);
}

export const LANGUAGE_EXTENSIONS: Record<string, string[]> = Object.fromEntries(
    LANGUAGE_PACKS.map((p) => [p.id, p.extensions])
);

export function getPackForExtension(ext: string): LanguagePack | undefined {
    return PACK_BY_EXTENSION.get(ext.toLowerCase());
}

/** The pack for a file: its extension's, unless another pack claims the content (a C++ `.h`). */
export function getPackForFile(ext: string, source: string): LanguagePack | undefined {
    const e = ext.toLowerCase();
    return LANGUAGE_PACKS.find((p) => p.claims?.extensions.includes(e) && p.claims.when(source)) ?? getPackForExtension(e);
}

/** Whether files with this extension can be in one of `languages` (`.h` can be C or C++). */
export function isExtensionIncluded(ext: string, languages: ReadonlySet<string>): boolean {
    const e = ext.toLowerCase();
    return LANGUAGE_PACKS.some((p) => languages.has(p.id) && (p.extensions.includes(e) || p.claims?.extensions.includes(e)));
}

export function getPackById(id: string): LanguagePack | undefined {
    return LANGUAGE_PACKS.find((p) => p.id === id);
}

export function getLanguageFromExtension(ext: string): string | undefined {
    return getPackForExtension(ext)?.id;
}

export function grammarFor(pack: LanguagePack, ext: string): string {
    return pack.grammarByExtension?.[ext.toLowerCase()] ?? pack.grammar;
}
