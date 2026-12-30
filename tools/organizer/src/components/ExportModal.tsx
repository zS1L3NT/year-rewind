import * as DialogPrimitive from "@radix-ui/react-dialog"
import { CheckCircle2, Download, Loader2, Play, Sparkles, Square, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { MAIN_BEATS } from "@/lib/rewindTiming"
import type { Plan } from "@/lib/types"
import { cn } from "@/lib/utils"

interface ExportModalProps {
	plan: Plan
	open: boolean
	year: string
	frameCount: number
	targetCount: number
	onClose: () => void
	onFlushSave: () => Promise<string>
}

interface ExportStatus {
	version: string
	exporting: boolean
	quality?: "preview" | "full"
	logs?: string[]
	error?: string | null
	hasAudio: boolean
	exists: boolean
	upToDate: boolean
	filename: string | null
	exportedQuality?: "preview" | "full" | null
	url: string | null
	mtimeMs: number | null
}

export function ExportModal({ plan, open, year, frameCount, targetCount, onClose, onFlushSave }: ExportModalProps) {
	const [quality, setQuality] = useState<"preview" | "full">("full")
	const [running, setRunning] = useState(false)
	const [starting, setStarting] = useState(false)
	const [connected, setConnected] = useState(false)
	const [logs, setLogs] = useState<string[]>([])
	const [error, setError] = useState<string | null>(null)
	const [status, setStatus] = useState<ExportStatus | null>(null)
	const [videoNonce, setVideoNonce] = useState(0)
	const savedVersion = useRef("")
	const wasRunningRef = useRef(false)
	const logBoxRef = useRef<HTMLDivElement>(null)

	const refreshStatus = async () => {
		try {
			const res = await fetch("/api/export-status")
			const data = (await res.json()) as ExportStatus
			setConnected(Boolean(data.version))
			setStatus(data.version === savedVersion.current ? data : null)
			setRunning(data.exporting)
			if (data.logs) setLogs(data.logs)
			if (!data.version) setError("Restart the organizer server to load the updated exporter.")
			else if (data.version !== savedVersion.current) setError("The plan changed. Review the latest edits before exporting.")
			else if (data.error !== undefined) setError(data.error)
			if (data.exporting && data.quality) setQuality(data.quality)
			if (wasRunningRef.current && !data.exporting && !data.error) {
				setVideoNonce(n => n + 1)
			}
			wasRunningRef.current = data.exporting
		} catch {
			setConnected(false)
			setError("Could not verify export status.")
		}
	}

	useEffect(() => {
		if (!open) return
		let cancelled = false
		setStatus(null)
		void (async () => {
			try {
				const version = await onFlushSave()
				if (cancelled) return
				savedVersion.current = version
				await refreshStatus()
			} catch (error) {
				if (!cancelled) setError(String(error))
			}
		})()
		return () => {
			cancelled = true
		}
	}, [open, plan])

	// Poll /api/export-status while an export is running in the background so long renders never time out.
	useEffect(() => {
		if (!open || !running || starting) return
		const id = window.setInterval(refreshStatus, 500)
		return () => window.clearInterval(id)
	}, [open, running, starting])

	useEffect(() => {
		const el = logBoxRef.current
		if (el) el.scrollTop = el.scrollHeight
	}, [logs.length])

	const startExport = async () => {
		setError(null)
		setStatus(null)
		setLogs(["Starting export…"])
		setStarting(true)
		setRunning(true)
		wasRunningRef.current = true
		try {
			savedVersion.current = await onFlushSave()
			const res = await fetch("/api/export", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ quality, version: savedVersion.current })
			})
			if (!res.ok) {
				const data = (await res.json().catch(() => ({}))) as { error?: string }
				setError(data.error || `Failed to start export (${res.status})`)
				setRunning(false)
				wasRunningRef.current = false
				return
			}
			await refreshStatus()
		} catch (e) {
			setError(e instanceof Error ? e.message : "Export failed")
			setRunning(false)
			wasRunningRef.current = false
		} finally {
			setStarting(false)
		}
	}

	const cancelExport = async () => {
		try {
			await fetch("/api/export-cancel", { method: "POST" })
			await refreshStatus()
		} catch {}
	}

	return (
		<DialogPrimitive.Root open={open} onOpenChange={v => !v && onClose()}>
			<DialogPrimitive.Portal>
				<DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm" />
				<DialogPrimitive.Content
					aria-describedby={undefined}
					className="fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-full max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-popover shadow-2xl outline-none"
				>
					<div className="flex items-center justify-between border-b border-border px-5 py-3.5">
						<div className="flex items-center gap-2">
							<Sparkles className="h-4 w-4 text-primary" />
							<DialogPrimitive.Title className="text-sm font-semibold text-foreground">
								Export Rewind {year} MP4
							</DialogPrimitive.Title>
						</div>
						<Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="Close export dialog">
							<X className="h-4 w-4" />
						</Button>
					</div>

					<div className="flex-1 space-y-4 overflow-y-auto p-5">
						{frameCount > targetCount && (
							<div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground/90">
								Your board has <b>{frameCount}</b> frames (target is <b>{targetCount}</b>). Export uses the first {targetCount} frames
								matching the {MAIN_BEATS.length}-beat song cutlist.
							</div>
						)}

						{/* Quality Selector */}
						<div className="grid grid-cols-2 gap-2.5">
							<button
								type="button"
								disabled={running}
								onClick={() => setQuality("preview")}
								className={cn(
									"pressable rounded-xl border p-3 text-left transition-colors cursor-pointer disabled:opacity-50",
									quality === "preview" ? "border-primary bg-primary/10" : "border-border bg-card/60 hover:border-zinc-600"
								)}
							>
								<div className="text-xs font-semibold text-foreground">Fast Preview</div>
								<div className="mt-1 text-[11px] text-muted-foreground">
									Uses 720p preview images &amp; fast-seek 720p video proxies at 30fps (draft) for a much faster MP4 render. Best for checking pacing, scroll timing, layouts, and audio sync.
								</div>
							</button>
							<button
								type="button"
								disabled={running}
								onClick={() => setQuality("full")}
								className={cn(
									"pressable rounded-xl border p-3 text-left transition-colors cursor-pointer disabled:opacity-50",
									quality === "full" ? "border-primary bg-primary/10" : "border-border bg-card/60 hover:border-zinc-600"
								)}
							>
								<div className="text-xs font-semibold text-foreground">Full Quality (Originals)</div>
								<div className="mt-1 text-[11px] text-muted-foreground">
									Cuts from untouched Apple Photos originals & motion via ffmpeg before rendering 1080×1920 60fps.
								</div>
							</button>
						</div>

						{/* Action Row */}
						<div className="flex items-center justify-between gap-3">
							<div className="text-xs text-muted-foreground">
								Output:{" "}
								<code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] text-foreground">
									out/{year}/{status?.filename ?? `${year}_rewind_yyyymmdd_hhmmss.mp4`}
								</code>
							</div>
							<div className="flex items-center gap-2">
								{running && !starting && (
									<Button variant="secondary" size="sm" onClick={cancelExport}>
										<Square className="h-3 w-3 fill-current" />
										<span>Cancel</span>
									</Button>
								)}
								<Button variant="default" size="sm" disabled={running || !connected} onClick={startExport}>
									{running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
									<span>{running ? "Rendering…" : "Render MP4"}</span>
								</Button>
							</div>
						</div>

						{/* Live Log Output */}
						{logs.length > 0 && (
							<div
								ref={logBoxRef}
								className="max-h-40 overflow-y-auto rounded-lg border border-border bg-black/70 p-2.5 font-mono text-[11px] leading-relaxed text-zinc-300"
							>
								{logs.map((line, i) => (
									<div key={i} className={line.startsWith("EXPORT_ERROR:") ? "text-destructive" : undefined}>
										{line}
									</div>
								))}
							</div>
						)}

						{error && (
							<div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
								{error}
							</div>
						)}

						{/* Embedded Rendered Video Player + Download (only when editor has not changed since last export) */}
						{!error && status?.exists && status.exportedQuality === quality && status.upToDate && status.url && status.filename && !running && (
							<div className="space-y-2.5 rounded-xl border border-border bg-card/60 p-3">
								<div className="flex items-center justify-between gap-2">
									<div className="flex items-center gap-1.5 text-xs font-medium text-emerald-400">
										<CheckCircle2 className="h-4 w-4" />
										<span>Rendered MP4 ready</span>
										{status.exportedQuality && (
											<span className="font-normal text-muted-foreground">
												· {status.exportedQuality === "full" ? "Full Quality" : "Fast Preview"}
											</span>
										)}
										{status.mtimeMs && (
											<span className="font-normal text-muted-foreground">
												· {new Date(status.mtimeMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
											</span>
										)}
									</div>
									<Button asChild variant="secondary" size="xs">
										<a href={`${status.url}?download&v=${videoNonce}`} download={status.filename}>
											<Download className="h-3 w-3" />
											Download MP4
										</a>
									</Button>
								</div>
								<div className="flex justify-center rounded-lg bg-black p-2">
									<video
										key={`${status.filename}-${videoNonce}`}
										src={`${status.url}?v=${videoNonce}`}
										controls
										playsInline
										className="max-h-[420px] rounded-lg"
									/>
								</div>
							</div>
						)}
					</div>
				</DialogPrimitive.Content>
			</DialogPrimitive.Portal>
		</DialogPrimitive.Root>
	)
}
