# Chunk loading/unloading optimization plan

## Goal
Reduce hitching while walking straight by loading distant chunks incrementally and unloading far chunks faster, without changing rendered output.

## Context
- Chunk lifecycle lives in `core.js`: `extensionChunks`, `syncExtensionChunks`, `processChunkQueue`, `desired` set, dispose queue.
- Render loop in `app.js:398` calls world update each frame; `frameN` used for throttling.

## Proposed changes
1. **Incremental loading**: cap `processChunkQueue` batch size per frame (e.g. 2-4 chunks) instead of 40 at once; spread loading over frames.
2. **Faster unload**: reduce unload distance threshold; move unloaded chunks to dispose queue immediately rather than waiting.
3. **Priority by distance**: load nearest chunks first; skip chunks beyond a near radius each frame.
4. **Throttle chunk generation**: only regenerate `desired` set every N frames (e.g. 4) to avoid per-frame recomputation.
5. **Dispose budget**: limit disposals per frame to avoid spikes.

## Risks
- Visible pop-in if unload too aggressive; mitigate with hysteresis (load radius < unload radius).
- World save consistency: ensure disposed chunks' bricks removed from `placedBricks`.

## Validation
- Walk straight for 60s; measure frame time / hitch count.
- Verify no missing chunks or black holes.
- `npm run lint` / typecheck if available.
