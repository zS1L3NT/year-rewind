// Local organizer UI for sorting src/<year>/media into src/<year>/frames.json.
// Usage: bun tools/organizer/server.ts [year] [--port 4180]
import { existsSync, renameSync, statSync } from "node:fs"
import { join, normalize, resolve } from "node:path"
import { parseArgs } from "node:util"

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	options: { port: { type: "string", default: "4180" } },
	allowPositionals: true
})
const year = positionals[0] ?? String(new Date().getFullYear())
const project = resolve(import.meta.dir, "../../src", year)
const media = join(project, "media")
const planFile = join(project, "frames.json")
const pub = join(import.meta.dir, "public")

if (!existsSync(join(media, "library.json"))) {
	console.error(`No ${media}/library.json yet. Run: bun tools/organizer/import.ts ${year}`)
	process.exit(1)
}
if (!existsSync(planFile)) {
	const frames = Array.from({ length: 80 }, () => ({ title: "", notes: "", items: [] }))
	await Bun.write(planFile, JSON.stringify({ version: 1, target: 80, frames, burst: { notes: "", items: [] }, excluded: [] }, null, "\t") + "\n")
}

// mtime acts as a version so the UI never overwrites edits an agent made to frames.json on disk.
const version = () => String(statSync(planFile).mtimeMs)

// Serves a file inside base, with Range support so videos can seek.
const serve = (base: string, rel: string, req: Request) => {
	const path = normalize(join(base, decodeURIComponent(rel)))
	if (!path.startsWith(base) || !existsSync(path) || statSync(path).isDirectory()) return new Response("Not found", { status: 404 })
	const file = Bun.file(path)
	const range = req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/)
	if (!range) return new Response(file, { headers: { "accept-ranges": "bytes" } })
	const start = range[1] ? Number(range[1]) : file.size - Number(range[2])
	const end = range[1] && range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1
	return new Response(file.slice(start, end + 1), {
		status: 206,
		headers: {
			"content-type": file.type,
			"content-range": `bytes ${start}-${end}/${file.size}`,
			"accept-ranges": "bytes"
		}
	})
}

// Runs import.ts against the album and streams its log, so the page can show progress.
let syncing = false
const sync = async () => {
	const { album } = await Bun.file(join(media, "library.json")).json()
	const proc = Bun.spawn([process.execPath, join(import.meta.dir, "import.ts"), year, "--album", album], { stdout: "pipe", stderr: "pipe" })
	syncing = true
	return new ReadableStream({
		async start(controller) {
			for await (const chunk of proc.stdout) controller.enqueue(chunk)
			if (await proc.exited) {
				const error = (await new Response(proc.stderr).text()).match(/^error: .*$/m)?.[0] ?? "import.ts failed"
				controller.enqueue(new TextEncoder().encode(`Sync failed: ${error}\n`))
			}
			syncing = false
			controller.close()
		}
	})
}

const server = Bun.serve({
	port: Number(values.port),
	async fetch(req) {
		const { pathname } = new URL(req.url)

		if (pathname === "/api/state") {
			return Response.json({
				year,
				library: await Bun.file(join(media, "library.json")).json(),
				plan: await Bun.file(planFile).json(),
				version: version()
			})
		}
		if (pathname === "/api/plan" && req.method === "PUT") {
			const { plan, version: base } = await req.json()
			if (base !== version()) return Response.json({ error: "frames.json changed on disk" }, { status: 409 })
			const tmp = `${planFile}.tmp`
			await Bun.write(tmp, JSON.stringify(plan, null, "\t") + "\n")
			renameSync(tmp, planFile)
			return Response.json({ version: version() })
		}
		if (pathname === "/api/sync" && req.method === "POST") {
			if (syncing) return new Response("Sync failed: a sync is already running\n", { status: 409 })
			return new Response(await sync(), { headers: { "content-type": "text/plain; charset=utf-8" } })
		}
		if (pathname.startsWith("/media/")) return serve(media, pathname.slice(7), req)
		return serve(pub, pathname === "/" ? "index.html" : pathname.slice(1), req)
	}
})

console.log(`Organizer for ${year}: http://localhost:${server.port}`)
