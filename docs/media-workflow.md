# Media Workflow

How a year's photos and videos get from Apple Photos into the rewind's frames. The rewind has a fixed number of main frames (80 for 2026). One frame can hold several photos or videos.

| Step | What happens | Done by | Output |
| --- | --- | --- | --- |
| 0. Import | Export the album's originals from Apple Photos and build previews | `tools/organizer/import.ts` | `src/<year>/media/` |
| 1. Count frames | Set how many frames the rewind has | Organizer UI | `frames.json` frame list |
| 2. Organize | Put each item into a frame or the burst, in order, or exclude it | Organizer UI | `frames.json` items and `burst` |
| 3. Trim and crop | Pick the part of each video or Live Photo to use, whether a Live Photo uses its still or its motion, and the crop of each photo | Organizer UI (clip, still or live), AI with the user (crop) | `trim`, `still` and `crop` on frame items |
| 4. Compose | Decide how several items share one frame | AI, with the user | `layout` on frames |

Steps 0 to 2, and the clip part of step 3, have tooling. Cropping and step 4 are done by an AI agent working from `frames.json`, with no dedicated scripts yet.

## Preview and final export

Use **Watch Rewind** to review the saved composition. **Play Burst** opens the same player at the selected beat. The draggable stage shows placement guides. **Real Timing** in the frame editor plays the prepared beat clips. Trimming, the Original comparison, and the photo editing controls use smaller previews.

**Full Quality** is the default. It uses the same manifest builder and prepared media as Watch Rewind, including the library grid, filmstrip, custom stills, and interpolated motion. Fast Preview uses smaller stills. The first full preview can take several minutes. Later previews reuse files in `src/<year>/assets/compiled/` until the source or processing settings change. Empty burst and closing slots add no card. A missing referenced item or an overfilled layout stops export.

From the repository root, run `bun tools/organizer/export-video.ts 2026 --quality full`. Running `npm run render` inside `src/2026` also rebuilds from the saved plan. Direct HyperFrames commands use the last generated manifest and can miss later edits.

The exporter checks the input version before rendering and again before publishing. A changed project, an incomplete audio stream, or an incorrect video size, rate, or frame count prevents publication. Only a verified MP4 matching the current inputs and selected quality appears in the export dialog.

## Step 0: Import From Apple Photos

```bash
bun tools/organizer/import.ts 2026                        # reads the "2026 Rewind" album
bun tools/organizer/import.ts 2026 --album "Other Album"  # any other album name
```

The importer drives the Photos app through JXA (`tools/organizer/export.js`), so Photos must be installed and the terminal needs permission to control it (macOS asks the first time). It does not read the Photos database directly: `osxphotos` 0.74.2 cannot read the macOS 27 Photos schema.

Re-running it syncs with the album, and the organizer's **Sync with Photos** button runs the same thing:

- New album items are exported and get previews. Existing exports and previews are reused, so a sync with no changes takes seconds.
- Edits made in Apple Photos (exposure, color, filters, Clean Up, crops, rotations, trims, Live Photo key frames) are applied automatically: adjusted items use Photos' rendered files, and their adjustment signature is stored in `edited` in `library.json`. When a sync detects new, modified, or reverted edits on an existing item, it re-exports that item, rebuilds its previews, and unmarks `done` on any main frame or burst card containing it so you can review the change.
- Items removed from the album are deleted from `originals/` and `previews/`, and taken out of `frames.json` (frames, `burst` and `excluded`). Any affected main frame or remaining burst card is unmarked `done` and records the removed filenames in `removedMedia` so the organizer warns you until you dismiss it or mark the frame done again.
- If the album comes back empty (usually because it was renamed), the sync stops without changing anything.
- It ends with a summary line such as `Synced: 3 added, 1 removed, 2 updated with edits, 1 taken out of frames, 2 frames marked undone`.

What it writes in `src/<year>/media/`:

| Path | Contents | In git |
| --- | --- | --- |
| `library.json` | One entry per album item (see below) | Yes |
| `originals/<uuid>/` | Originals (or Photos' rendered edited files when adjusted). A Live Photo has its image and its `.mov`. | No |
| `previews/<uuid>/thumb.jpg` | 480 px thumbnail | No |
| `previews/<uuid>/view.jpg` | 1600 px preview | No |
| `previews/<uuid>/motion.mp4` | H.264 proxy of a video or Live Photo motion, at most 1280 px | No |

Each item is exported into its own `<uuid>` folder because filenames repeat across devices (two `IMG_4422.HEIC` can exist) and because it keeps a Live Photo's image and motion together. Originals and previews are gitignored. Re-import them on another machine.

A `library.json` item:

```json
{
	"id": "7F05F972-7E9D-43EB-8960-E3E122202A1A",
	"filename": "IMG_9169.HEIC",
	"date": "2025-12-31T15:49:55.000Z",
	"width": 3024,
	"height": 4032,
	"favorite": true,
	"kind": "live",
	"duration": 2.87,
	"fps": 29.83,
	"frameTimes": [0, 0.0333, 0.0667, 0.1],
	"original": "originals/7F05F972-.../IMG_9169.HEIC",
	"motion": "originals/7F05F972-.../IMG_9169.mov",
	"thumb": "previews/7F05F972-.../thumb.jpg",
	"view": "previews/7F05F972-.../view.jpg",
	"proxy": "previews/7F05F972-.../motion.mp4"
}
```

- `id` is the Photos UUID, which stays the same across re-imports.
- `width` and `height` are what Photos reports, which reflects any crop made in Photos. The original can have a different shape, so measure the original when the exact shape matters.
- `kind` is `photo`, `live` (a photo with a paired `.mov`) or `video`.
- `duration`, `fps`, `motion` and `proxy` exist only for `live` and `video`.
- `fps` is the average frame rate of `motion`. Live Photos have a variable frame rate, so for them it is the mean.
- `frameTimes` lists the timestamp of every frame of `motion`, kept on one line. Clips over 1800 frames leave it out and are counted from `fps`, since long videos are constant-rate. Pre-roll frames before 0, which the file's edit list hides, are not included.
- Paths are relative to `src/<year>/media/`.
- Use `original` and `motion` for the final render. The proxies are for previewing only: they are smaller and lose HDR.

## Steps 1 and 2: The Organizer

```bash
bun tools/organizer/server.ts 2026    # http://localhost:4180, --port to change
```

The left panel is the library, grouped by month. The right panel is the frame board, with one card per frame in story order. Its 3:4 cards match the 1080×1440 composition.

Counting frames:

- The header shows how many frames are filled, and how far that is from the **target**: "N to fill" or "N to cut". It also shows how many items are placed, in the burst, unplaced and excluded.
- The board can hold more frames than the target, so you can sort generously and reduce later. Type any number into the frames box, or use `−` and `+`. Frames past the target sit below a dashed **cut line**.
- Shrinking the frames box only removes empty frames from the end, so nothing placed is ever dropped. **Remove empty** deletes every frame with no items, title or notes and closes the gaps.
- **Target** sets how many frames the final rewind needs (80 for 2026).
- In a frame's view, **Insert frame after**, **Move earlier**, **Move later** and **Delete frame** reshape the story. Deleting a frame sends its items back to unplaced. Placing an item in a frame number past the end adds frames up to it.

Organizing items:

| Action | How |
| --- | --- |
| Select | Click. ⇧-click selects a range, ⌘-click toggles one item, ⌘A selects everything shown. |
| Place in a frame | Drag onto a frame card, or type the frame number and press Enter. A toast names the frame, and the card flashes. |
| Place in the next empty frame | Enter, or the **Next empty** button. It fills the first frame with no items, or adds one at the end. That card has an orange outline on the board. |
| Move a frame | Drag its card onto another card. An empty card takes the frame. A filled card swaps with it. Nothing else moves. |
| Insert a frame between others | Drag its card to the left or right edge of a card, where an orange bar marks the gap. The frames after the gap shift right until the next empty frame absorbs the shift. |
| Add to the burst | B, the **Burst** button, or drag onto the Burst strip at the top of the board. Shots join the end of the burst. Click the strip to open it and drag shots to reorder. In the viewer, B adds the item and moves to the next one. |
| Reorder inside a frame | Open the frame and drag its items. The order is kept in `frames.json`. |
| Move to another frame | Double-click it in the frame view, type the new frame number and press Enter. Or find it in the library under All or Placed and place it again. An item lives in one main frame at a time, and can also live in the burst simultaneously. |
| Unplace | ⌫, the ✕ on an item in a frame or burst view, or drag it back onto the library. |
| Exclude from the rewind | X. Excluded items leave the Unplaced list but stay recoverable under Excluded. |
| Open a frame | Click its card. ← and → step to the neighbouring frames, and Esc goes back to the board. |
| Preview | Double-click or Space to open (the thumbnail zooms into the big view). Space, Esc, ✕ or a click beside the picture closes it, and the item you end on becomes the selection. ← and → browse the library as filtered, or the frame's items when opened from a frame. A Live Photo plays once on open, and L replays it. Enter places the item in the next empty frame, a typed number and Enter places it in that frame, and X excludes it; each then moves to the next item. Hovering a Live Photo or video plays it in place. |
| Clip a video or Live Photo | Open a placed item in the viewer. Drag the orange handles on the strip under it, or press I and O to set the start and end at the playhead. K plays or pauses, playback loops inside the clip, and Reset uses the whole clip. Clicking the strip outside the handles scrubs. A clipped item shows ✂ and its length in the frame view. |
| Still or Live | For a placed Live Photo, the **Live / Still** switch in the viewer, or S. Still uses the photo and hides the clip strip; the frame view marks it STILL. Unplaced Live Photos show the photo and play their motion once, as before. |
| Undo or redo | ⌘Z and ⇧⌘Z |

Each frame has a **title** and **notes**. Use the notes for anything steps 3 and 4 should know: the moment that matters, a layout idea, a caption, which clip to favour.

The library filters (Unplaced, All, Placed, Excluded, plus photo type) make the main job quick: work through **Unplaced** until it is empty.

Moving a frame always leaves an empty frame where it was, so frames never slide left unexpectedly. Use **Remove empty** to close the gaps.

**Sync with Photos** in the header re-imports the album (see Step 0), shows its progress, then reloads the board. Undo history is cleared after a sync.

### Saving

Every change saves to `src/<year>/frames.json` within half a second, and the header shows the save state. The server rejects a save if `frames.json` changed on disk since the page loaded. The page then reloads from disk and says so. This lets an agent edit `frames.json` while the organizer is open without either side silently overwriting the other. The page also reloads when its window regains focus after an outside edit.

## `frames.json`

`src/<year>/frames.json` is the source of truth for steps 1 to 4 and is tracked in git. The server creates it with 80 empty frames and an empty burst the first time it starts.

```json
{
	"version": 1,
	"target": 80,
	"frames": [
		{
			"title": "New Year",
			"notes": "fireworks first, then the group shot",
			"items": [{ "id": "7F05F972-7E9D-43EB-8960-E3E122202A1A" }, { "id": "EC80DD5E-9FA9-45F9-981E-F622A1AC3CED" }]
		}
	],
	"burst": {
		"notes": "on the drop, one shot per half-beat",
		"items": [{ "id": "C2E716A0-5B1D-4E4F-9C55-0D3B8F1E2A77" }]
	},
	"excluded": ["52B0C861-F2E1-4855-8393-36622B1205D6"]
}
```

- The frame number is the frame's position in `frames`, starting at 1 in the UI.
- `target` is the number of frames the final rewind should have. `frames` may be longer while sorting. Steps 3 and 4 assume the board has been cut down to `target`.
- `items` are in display order. Each `id` refers to a `library.json` item.
- `burst` is the fast timeline: a run of shots shown in quick succession, one at a time, in `items` order, apart from the 80 frames (the rapid-fire drafts in `src/<year>/drafts/` show the idea). It is not a frame and does not count toward `target`. Older plans without it get an empty one when the organizer loads them.
- An id appears at most once across all main frames and at most once in `burst` (an item can be placed in both a main frame and the burst at the same time). Items in `excluded` appear in neither.
- Items are objects, not bare ids, so steps 3 and 4 can add per-placement fields. The organizer keeps fields it does not know about.

## Step 3: Trim and Crop

Clipping and the still-or-live choice are made in the organizer's viewer (see the controls above). Cropping has no UI yet: an agent reads `frames.json` and `library.json`, inspects the media, proposes crops, and writes them back after the user agrees. An agent can also propose clips the same way. The fields on a frame or burst item:

```json
{ "id": "…", "trim": { "start": 1.2, "end": 3.8 }, "crop": { "x": 0.1, "y": 0, "w": 0.8, "h": 1 } }
```

- `trim` is in seconds of the original `motion` file, for `video` and `live` items. Leave it out to use the whole clip. The organizer sets it from the H.264 proxy, which keeps the original's timing, rounds to 0.01 s, keeps at least 0.2 s, and removes it when the clip is the whole file.
- For a Live Photo, `"still": true` means use the image and ignore the motion (and any `trim`). Without it, a Live Photo uses its motion.
- `crop` is a fraction of the original's width and height, so it does not depend on the preview size.
- To inspect media, read the frame's `notes`, run `ffprobe` on the originals, and pull stills with `ffmpeg -ss <seconds> -i <file> -frames:v 1 <out>.jpg`.
- Rendered cuts go to `src/<year>/assets/compiled/` with `ffmpeg`, from `original` and `motion` and never from the proxies.

### Even Trim Lengths

The rewind renders at 60 fps, and each main frame lasts one beat: 24 video frames for a 0.40 s beat, 22 for a 0.367 s one. Every moving clip fills its beat on its own. The export takes the images (source frames) inside the trim and gives each one the same screen time, ignoring the phone's timestamps. Live Photos often record at an uneven rate (in low light an iPhone drops from 30 to about 15 fps partway through), so speeding them up by time would keep that unevenness.

So the trim's **image count** decides how it plays:

- **Smooth:** the images divide the beat's video frames, so each image is on screen equally long. On a 24-frame beat that is 2, 3, 4, 6, 8, 12 or 24 images (12 images: 2 frames each; 24: every image once), or a multiple of 24 (48: every 2nd image). On a 22-frame beat it is 2, 11, 22, 44 and so on.
- **Stutters:** any other count. For example, 13 images over 24 frames show for 2,2,2,1,2… frames.

A trim can never show more images than the clip recorded, so a short or low-light clip may have no smooth option above 12 images. The speed shown in the organizer is just trim length ÷ beat.

`clipBeatTiming` and `evenTrims` in `tools/organizer/src/lib/rewindTiming.ts` count a trim's frames from `frameTimes`, exactly as the export's ffmpeg cut does. They work from the beat's frame count, so a new song or a frame moved to another beat changes them automatically. The export cuts with `-ss` and a `trim` filter, retimes by frame index, and converts with the `fps=60` filter; `-r 60` would hold some images longer than others.

Trimming stays manual. The organizer helps in three places:

- The trim strip marks each smooth trim length from the in-point with a green tick.
- The **Speed** row under the trim strip shows the trim's image count and whether it plays smoothly, live while you drag a handle. Its buttons offer only smooth trims (speed and image count); picking one moves the end handle. When the trim stutters, a red chip shows where it sits between them.
- After every trim that stutters, a warning lists the nearest smooth trims. Frames that stutter carry the red warning on the board and in the frame list.

### Interpolation

A trim with fewer images than its beat has video frames (38 on a 0.64 s beat at 94 BPM) looks choppy however evenly it is spread. For those clips the Speed row offers **Interpolate** (or F), which stores `"interpolate": true` on the frame item. The export then fills every video frame of the beat with its own image, synthesizing the in-betweens with RIFE 4.25, and spaces them by the clip's real `frameTimes`, so a Live Photo that slowed down in low light still moves evenly. The stutter warning clears for an interpolated clip.

- `tools/organizer/interpolate.py` does the work. It runs through `uv run --script`, uses the ncnn/Vulkan build of RIFE (MoltenVK on macOS, any Vulkan GPU elsewhere), and downloads the model into `tools/organizer/.cache/` on first use. A full-resolution clip takes a few seconds.
- RIFE 4.25 was picked for faces in a December 2026 benchmark on an RTX 3060 against RIFE 4.26, FILM and GIMM-VFI, using the 2026 selfie clips. It matched GIMM-VFI's face quality at about 13 times the speed. On fast camera moves it softens a face, where FILM tore and melted faces.
- In the frame view, turning it on prepares the same one-beat clip from the original that the export uses. **AI | Original** switches back to the plain clip for comparison.
- The flag stays on the item if the trim later gains enough images, but it is ignored until the trim falls below the beat's frame count again.

## Step 4: Compose Frames (AI)

No script yet. For each frame with several items, an agent proposes how they share the 1080×1440 canvas (for example a split, a stack, a polaroid scatter, a sequence, or picture-in-picture) using the frame's notes, the items' aspect ratios and the chosen draft theme in `src/<year>/drafts/`. The decision is stored on the frame:

```json
{ "title": "…", "notes": "…", "items": [], "layout": { "kind": "split-vertical", "description": "two clips stacked, top plays first" } }
```

`layout.kind` is a free-form short name and `layout.description` is the plan in words. The HyperFrames composition reads these when the frames are built. Use the `/hyperframes` skill and the motion skills listed in `AGENTS.md`.
