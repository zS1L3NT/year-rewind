# Year Rewind

Yearly [HyperFrames](https://hyperframes.heygen.com) video repository.

## Conventions

- Code style lives in `STYLE.md`: read it before writing code, and add new style rules there.
- Commit, branch, and pull request rules live in `COMMIT.md`: read it before any commit, branch, or PR.

## Project Structure

- `archive/<year>/` — archived historical rewind MP4s tracked with Git LFS (e.g., `archive/2022/`, `archive/2024/`)
- `src/<year>/` — source HyperFrames composition project and assets for a given year (e.g., `src/2026/`)
- `out/<year>/` — rendered video outputs for that year (e.g., `out/2026/`), gitignored
- `.agents/skills/` (symlinked to `.claude/skills/`) — repository-tracked HyperFrames skills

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
