/**
 * The Map's per-viewer choices, remembered per workspace in localStorage
 * when the host allows it; nothing breaks without it (see `tourModel.ts`).
 */

const allEdgesKey = (workspace: string) => `codearchy.map.allEdges:${workspace}`;

/** Whether the viewer chose "show all" dependencies for this workspace. Off unless they did. */
export function loadAllEdges(workspace: string): boolean {
    try {
        return globalThis.localStorage?.getItem(allEdgesKey(workspace)) === 'on';
    } catch {
        return false;
    }
}

export function saveAllEdges(workspace: string, all: boolean): void {
    try {
        if (all) globalThis.localStorage?.setItem(allEdgesKey(workspace), 'on');
        else globalThis.localStorage?.removeItem(allEdgesKey(workspace));
    } catch {
        // private mode or blocked storage: the choice just isn't kept
    }
}
