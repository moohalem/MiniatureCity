# assets/

Reusable, non-code assets for Cityscape 3.0, kept apart from all simulation code.

| Folder | Contents | Status |
| --- | --- | --- |
| `v2-reference/shaders/` | The 23 GLSL files from Version 2 (`src/assets/shaders/` at `v2.0-final`), copied unchanged. | Reference. Each is a candidate for porting, see `docs/v2-audit/ASSET_AUDIT.md`. |
| `v2-reference/screenshots/` | The 24 Version 2 screenshots (`docs/*.png` at `v2.0-final`). | Visual target for Version 3 rendering. |

Version 2 had no Blender files, meshes, textures, HDRIs or fonts: every model,
texture and pattern was generated in code. New Version 3 source assets (for
example `.blend` files or texture sources) go in new folders here, with large
binaries tracked by Git LFS, decided in `docs/architecture/RENDERING_ARCHITECTURE.md`.
