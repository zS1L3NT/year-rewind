# Year Rewind

Yearly [HyperFrames](https://hyperframes.heygen.com) video repository.

## Conventions

- Code style lives in `STYLE.md`: read it before writing code, and add new style rules there.
- Commit, branch, and pull request rules live in `COMMIT.md`: read it before any commit, branch, or PR.

## Project Structure

- `archive/<year>/` — archived historical rewind MP4s tracked with Git LFS (e.g., `archive/2022/`, `archive/2024/`)
- `src/<year>/` — source HyperFrames composition project and assets for a given year (e.g., `src/2026/`)
- `src/<year>/media/` — Apple Photos import: `library.json` is tracked, `originals/` and `previews/` are gitignored
- `src/<year>/frames.json` — which media goes in which frame
- `tools/organizer/` — Apple Photos importer and frame organizer UI
- `docs/` — workflow docs
- `out/<year>/` — rendered video outputs for that year (e.g., `out/2026/`), gitignored
- `.agents/skills/` (symlinked to `.claude/skills/`) — repository-tracked HyperFrames skills

## Media Workflow

Photos and videos come from the Apple Photos album `<year> Rewind` and are sorted into the rewind's frames. Read `docs/media-workflow.md` before touching `src/<year>/media/` or `src/<year>/frames.json`, and before trimming, cropping or laying out frames.

```bash
bun tools/organizer/import.ts <year>   # export the album into src/<year>/media (re-runnable)
bun tools/organizer/server.ts <year>   # organizer UI at http://localhost:4180
```

- `src/<year>/frames.json` is the source of truth for which items go in which frame, in order. Edit it in place and keep fields you do not own.
- Render from `original` and `motion` in `library.json`, never from `previews/`.

## HyperFrames Workflow

Invoke the relevant repository skill before creating or editing compositions:

- `/hyperframes` — read first for creating, editing, animating, or rendering videos
- `/hyperframes-cli` — CLI workflow for scaffolding, checking, snapshots, previewing, and rendering
- `/hyperframes-registry` — reusable blocks and components (`hyperframes add`, `catalog`)
- `/media-use` — sourcing/generating media, colour grades, media treatments, and audio mixing
- `/reverse-any-video` — rebuilding a reference video frame by frame
- `/style-sampling` — generating episodes in a sampled visual style

Common commands (target the year folder under `src/<year>`):

```bash
npx hyperframes init src/<year> --skip-skills           # scaffold a new year
npx hyperframes check src/<year>                        # lint + runtime + layout + contrast
npx hyperframes snapshot src/<year> --at 1,3,5          # render PNG frames to inspect
npx hyperframes preview src/<year> --background         # persistent Studio preview
npx hyperframes render src/<year> -o out/<year>/out.mp4 # render MP4 into out/<year>/
```
