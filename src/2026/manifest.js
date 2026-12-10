/**
 * 2026 Year Rewind — Media Manifest (Placeholder Data — Awaiting Real 2026 Media)
 *
 * When real 2026 media is organized in src/2026/frames.json and src/2026/media/library.json:
 *   1. Export/cut each frame from library.json `original` / `motion` (never `previews/`)
 *      into src/2026/assets/frames/<NN>/ per docs/media-workflow.md.
 *   2. Replace the placeholder entries below with the real 80 mainFrames, 24 burstFrames,
 *      4 closingFrames, and intro assets.
 *   3. Set real ISO `capturedAt` dates (e.g. "2026-04-12T14:20:00Z") on each mainFrame:
 *      index.html computes the right Year Scrubber position directly from `capturedAt`
 *      (dayOfYear / 365) so busy months move slower and sparse months jump naturally.
 *
 * Frame item shape:
 *   { src: "assets/frames/01/a.jpg", kind?: "photo" | "video", position?: "center 35%" }
 * Main frame shape:
 *   { type: "single" | "collage2v" | "collage3h", items: [...], loc: "Singapore", date: "Jan 4, 2026", capturedAt: "2026-01-04", thumb?: "..." }
 */
(() => {
  const samplePhoto = (n) => `assets/placeholders/p${String(((n - 1) % 19) + 2).padStart(2, "0")}.jpg`;
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const sampleLocations = [
    "Singapore", "Tampines", "Marina Bay", "East Coast", "Temasek Poly",
    "Orchard Road", "Bugis", "Sentosa", "Changi Airport", "WorldSkills",
    "Main Stage", "Downtown", "Camp Days", "Mountain Peak", "Photobooth", "Home",
  ];

  // Placeholder 80 chronological frames (Jan -> Dec 2026). Beat 80 holds hero p18.jpg beneath the burst.
  const mainFrames = Array.from({ length: 80 }, (_, i) => {
    const frac = i / 79;
    const monthIdx = Math.min(11, Math.floor(frac * 12));
    const day = Math.min(28, Math.max(1, Math.round((frac * 12 - monthIdx) * 27) + 1));
    const loc = i === 79 ? "Mountain Peak" : sampleLocations[i % sampleLocations.length];
    const date = `${monthNames[monthIdx]} ${day}, 2026`;
    const capturedAt = `2026-${String(monthIdx + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    if (i === 79) {
      return { type: "single", items: [{ src: samplePhoto(17) }], loc, date, capturedAt };
    }
    if (i > 0 && i % 11 === 4) {
      return {
        type: "collage3h",
        items: [{ src: samplePhoto((i % 19) + 1) }, { src: samplePhoto(((i + 4) % 19) + 1) }, { src: samplePhoto(((i + 8) % 19) + 1) }],
        loc,
        date,
        capturedAt,
      };
    }
    if (i > 0 && i % 11 === 8) {
      return {
        type: "collage2v",
        items: [{ src: samplePhoto((i % 19) + 1) }, { src: samplePhoto(((i + 5) % 19) + 1) }],
        loc,
        date,
        capturedAt,
      };
    }
    return { type: "single", items: [{ src: samplePhoto((i % 19) + 1) }], loc, date, capturedAt };
  });

  window.REWIND_DATA = {
    year: "2026",
    yearShort: "'26",
    handle: "@zec.har.iah",
    handleUpper: "@ZEC.HAR.IAH",
    audioSrc: "assets/audio.mp3",

    intro: {
      coverSubtitle: "1,248 MEMORIES",
      librarySubtitle: "2026 · 1,248 Photos",
      avatarSrc: "assets/placeholders/p18.jpg",
      heroAlbumTitle: "2026 Rewind",
      heroVideoSrc: "assets/placeholders/intro.mp4",
      introThumbSrc: "assets/placeholders/p01.jpg",
      secondAlbum: { title: "2024 Rewind", src: "assets/placeholders/p05.jpg" },
      highlights: [
        { title: "Friends", src: "assets/placeholders/p08.jpg" },
        { title: "Trips", src: "assets/placeholders/p15.jpg" },
        { title: "Milestones", src: "assets/placeholders/p20.jpg" },
      ],
      recentDays: [
        { title: "Dec 2026", src: "assets/placeholders/p03.jpg" },
        { title: "Nov 2026", src: "assets/placeholders/p11.jpg" },
        { title: "Oct 2026", src: "assets/placeholders/p16.jpg" },
      ],
      // 90 cells (18 rows x 5 cols) ensure the 2 intro thumb flicks never expose empty space.
      libraryGrid: Array.from({ length: 90 }, (_, i) => samplePhoto(i + 1)),
    },

    mainFrames,

    // 24 rapid-fire half-beat cards (33.800s -> 38.367s).
    burstFrames: Array.from({ length: 24 }, (_, i) => ({ src: samplePhoto(i + 1) })),

    // 4 closing stack capstone frames (38.367s -> 40.200s), growing larger over the burst collage.
    closingFrames: [
      { src: "assets/placeholders/p15.jpg" },
      { src: "assets/placeholders/p16.jpg" },
      { src: "assets/placeholders/p17.jpg" },
      { src: "assets/placeholders/p20.jpg" },
    ],
  };
})();
