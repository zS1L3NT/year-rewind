// JXA script run by import.ts through `osascript -l JavaScript`.
// `metadata <album>` prints the album's items as JSON.
// `export <jobs JSON>` exports each { id, dir } original into its own folder,
// so Live Photos keep their paired .mov and duplicate filenames never collide.
function run(argv) {
	const photos = Application("Photos")
	const [command, arg] = argv

	if (command === "metadata") {
		const items = photos.albums.whose({ name: arg })[0].mediaItems
		const ids = items.id()
		const filenames = items.filename()
		const dates = items.date()
		const widths = items.width()
		const heights = items.height()
		const favorites = items.favorite()
		return JSON.stringify(
			ids.map((id, i) => ({
				id,
				filename: filenames[i],
				date: dates[i],
				width: widths[i],
				height: heights[i],
				favorite: favorites[i]
			}))
		)
	}

	if (command === "export") {
		const jobs = JSON.parse(arg)
		for (const job of jobs) {
			photos.export([photos.mediaItems.byId(job.id)], { to: Path(job.dir), usingOriginals: true })
		}
		return String(jobs.length)
	}
}
