import { AlertTriangle, CheckCircle2, Sparkles } from "lucide-react"
import { useState } from "react"
import { analyzeFrameTiming, MAIN_BEATS } from "@/lib/rewindTiming"
import { BURST, type FrameKey, type LibraryItem, type Plan } from "@/lib/types"
import { cn, mediaSrc, pad } from "@/lib/utils"
import { FrameCanvas } from "./FrameCanvas"

interface FrameBoardProps {
	plan: Plan
	byId: Map<string, LibraryItem>
	nextEmptyFrame: number
	onOpenFrame: (key: FrameKey) => void
	onPlace: (ids: string[], dest: FrameKey) => void
	onMoveFrame: (from: number, at: number, where: "over" | "gap-before" | "gap-after") => void
}

export function FrameBoard({ plan, byId, nextEmptyFrame, onOpenFrame, onPlace, onMoveFrame }: FrameBoardProps) {
	const [dragFrame, setDragFrame] = useState<number | null>(null)
	const [dropTarget, setDropTarget] = useState<{ key: FrameKey; spot: "over" | "gap-before" | "gap-after" } | null>(null)

	const target = plan.target ?? MAIN_BEATS.length
	const burstItems = plan.burst.items.filter(x => byId.has(x.id))

	const spotFor = (e: React.DragEvent, el: HTMLElement): "over" | "gap-before" | "gap-after" => {
		if (dragFrame === null) return "over"
		const r = el.getBoundingClientRect()
		const x = (e.clientX - r.left) / r.width
		return x < 0.25 ? "gap-before" : x > 0.75 ? "gap-after" : "over"
	}

	return (
		<div className="flex-1 overflow-y-auto bg-card/40 p-4">
			<div className="grid grid-cols-[repeat(auto-fill,minmax(122px,1fr))] gap-3">
				{/* Burst Strip across the top */}
				<div
					data-frame={BURST}
					onClick={() => onOpenFrame(BURST)}
					onDragOver={e => {
						if (dragFrame !== null) return
						e.preventDefault()
						setDropTarget({ key: BURST, spot: "over" })
					}}
					onDragLeave={e => {
						if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null)
					}}
					onDrop={e => {
						e.preventDefault()
						setDropTarget(null)
						if (dragFrame !== null) return
						try {
							const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
							if (ids.length) onPlace(ids, BURST)
						} catch {}
					}}
					className={cn(
						"col-span-full cursor-pointer rounded-xl border p-2 transition-colors hover:bg-accent/50",
						dropTarget?.key === BURST ? "border-primary bg-primary/10" : "border-border/80 bg-card/70"
					)}
				>
					<div
						className={cn(
							"flex h-16 items-center gap-0.5 overflow-hidden rounded-lg bg-background",
							burstItems.length === 0 && "justify-center border border-dashed border-border"
						)}
					>
						{burstItems.length > 0 ? (
							burstItems.map(x => {
								const m = byId.get(x.id)
								return m ? <img key={x.id} src={mediaSrc(m.thumb)} alt="" className="h-full shrink-0 object-cover" draggable={false} /> : null
							})
						) : (
							<span className="text-xs text-muted-foreground">Drop burst shots here, or select and press B</span>
						)}
					</div>
					<div className="mt-1.5 flex items-center gap-2 px-0.5 text-xs">
						<Sparkles className="h-3.5 w-3.5 text-sky-400" />
						<span className="font-semibold text-foreground">Burst</span>
						<span className="text-muted-foreground">Burst order</span>
						<span className="ml-auto font-mono text-[11px] font-semibold text-sky-400 tabular-nums">{burstItems.length}</span>
					</div>
				</div>

				{/* Frame Cards */}
				{plan.frames.map((frame, i) => {
					const isNext = i === nextEmptyFrame && frame.items.length === 0
					const isTarget = dropTarget?.key === i
					const { hasLengthConflict, hasJudder } = analyzeFrameTiming(frame, byId, i)
					const hasConflict = hasLengthConflict || hasJudder
					return (
						<div key={i} className="contents">
							{i === target && (
								<div className="col-span-full mt-2 flex items-center gap-2 border-t border-dashed border-primary/80 pt-2 text-xs font-medium text-primary">
									<span>Past target of {target} frames — cut, merge, or move frames above this line</span>
								</div>
							)}
							<div
								data-frame={i}
								role="button"
								tabIndex={0}
								aria-label={`Frame ${pad(i + 1)}${frame.title ? `: ${frame.title}` : ""}, ${frame.items.length} clips`}
								draggable
								onClick={() => onOpenFrame(i)}
								onKeyDown={e => {
									if (e.key === "Enter" || e.key === " ") {
										e.preventDefault()
										onOpenFrame(i)
									}
								}}
								onDragStart={e => {
									setDragFrame(i)
									e.dataTransfer.setData("application/x-rewind-frame", String(i))
									e.dataTransfer.effectAllowed = "move"
								}}
								onDragEnd={() => {
									setDragFrame(null)
									setDropTarget(null)
								}}
								onDragOver={e => {
									e.preventDefault()
									const spot = spotFor(e, e.currentTarget)
									setDropTarget({ key: i, spot })
								}}
								onDragLeave={e => {
									if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null)
								}}
								onDrop={e => {
									e.preventDefault()
									const spot = spotFor(e, e.currentTarget)
									setDropTarget(null)
									if (dragFrame !== null) {
										onMoveFrame(dragFrame, i, spot)
										setDragFrame(null)
										return
									}
									try {
										const ids: string[] = JSON.parse(e.dataTransfer.getData("text/plain") || "[]")
										if (ids.length) onPlace(ids, i)
									} catch {}
								}}
								className={cn(
									"group relative flex cursor-pointer flex-col rounded-xl border p-1.5 transition-colors hover:bg-accent/50",
									isTarget && dropTarget?.spot === "over"
										? "border-primary bg-primary/12"
										: "border-transparent hover:border-border/80"
								)}
							>
								{/* Gap insertion indicators */}
								{isTarget && dropTarget?.spot === "gap-before" && (
									<div className="pointer-events-none absolute -left-2 inset-y-1 w-1 rounded-full bg-primary" />
								)}
								{isTarget && dropTarget?.spot === "gap-after" && (
									<div className="pointer-events-none absolute -right-2 inset-y-1 w-1 rounded-full bg-primary" />
								)}

								<div
									className={cn(
										"relative aspect-[9/16] w-full overflow-hidden rounded-lg bg-black ring-1 ring-white/10 transition-transform duration-150 group-hover:ring-white/25",
										frame.items.length === 0 && "bg-background ring-0 border border-dashed border-border",
										isNext && "border-primary bg-primary/10",
										frame.done && "ring-emerald-400/50"
									)}
								>
									<FrameCanvas frame={frame} byId={byId} />
									{frame.done && (
										<span
											title="Marked done"
											className="pointer-events-none absolute right-1.5 top-1.5 z-[6] flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-black shadow-md"
										>
											<CheckCircle2 className="h-3.5 w-3.5" />
										</span>
									)}
									{hasConflict && (
										<span
											title={[
												hasLengthConflict && "Video length conflict: clips in this frame have different lengths",
												hasJudder && "Judder: a clip's trim length makes it skip or repeat frames unevenly at 60fps"
											]
												.filter(Boolean)
												.join("\n")}
											className="pointer-events-none absolute left-1.5 top-1.5 z-[6] flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-black shadow-md"
										>
											<AlertTriangle className="h-3 w-3" />
										</span>
									)}
								</div>

								<div className="mt-1.5 flex items-baseline gap-1.5 px-0.5 text-xs">
									<span className="font-mono font-semibold text-foreground tabular-nums">{pad(i + 1)}</span>
									<span className="min-w-0 flex-1 truncate text-muted-foreground">{frame.title || ""}</span>
									{frame.items.length > 0 && (
										<span className="font-mono text-[11px] font-semibold text-primary tabular-nums">{frame.items.length}</span>
									)}
								</div>
							</div>
						</div>
					)
				})}
			</div>
		</div>
	)
}
