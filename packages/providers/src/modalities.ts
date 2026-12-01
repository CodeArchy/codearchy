/**
 * Which listed models write text. Services list everything they serve:
 * image, video, speech, transcription and moderation models too. Only text
 * models (reasoning or not) can chat, summarise or plan, so adapters leave the
 * rest out of their model lists. Embedding models stay, marked as such: they
 * serve the embedder role, and the chat model list hides them.
 *
 * Most services don't say what a model outputs (OpenRouter does), so this
 * goes by whole words of the id: `gpt-image-1`, `gemini-2.5-flash-preview-tts`.
 */

export type ModelKind = 'text' | 'embedding' | 'other';

const NOT_TEXT = new Set([
    // images
    'image',
    'dall',
    'imagen',
    // video
    'sora',
    'veo',
    // music and speech
    'lyria',
    'tts',
    'audio',
    'realtime',
    'live',
    // speech to text
    'whisper',
    'transcribe',
    // classifiers and document readers
    'moderation',
    'guard',
    'ocr',
]);

/** Words of an id, lowercased: `models/gemini-2.5-flash-image` → models, gemini, 2, 5, flash, image. */
function words(id: string): string[] {
    const out: string[] = [];
    let word = '';
    for (const c of id.toLowerCase()) {
        if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) word += c;
        else if (word) {
            out.push(word);
            word = '';
        }
    }
    if (word) out.push(word);
    return out;
}

/**
 * `outputs` is what the service says the model returns, when it says
 * (OpenRouter's `architecture.output_modalities`): anything beyond text rules
 * the model out.
 */
export function modelKind(id: string, outputs?: string[]): ModelKind {
    const w = words(id);
    if (w.some((x) => x.startsWith('embed'))) return 'embedding';
    if (outputs?.length && outputs.some((o) => o !== 'text')) return 'other';
    return w.some((x) => NOT_TEXT.has(x)) ? 'other' : 'text';
}
