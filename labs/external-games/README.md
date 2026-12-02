# External games laboratory

This directory contains experimental external-game manifests, native process
launchers, and controller bridges. It is not part of the default Pulse Arena
runtime or packaged builds and is unsupported for normal gameplay.
The default Vite dev server only serves `apps/` and `shared/` sources.

Machine-specific launch settings belong in `games/local.json` here; that file
is ignored by Git.

The code is retained for isolated research only. Do not copy its launch or
process-management paths into the default app without a separate review and
explicit product decision.
