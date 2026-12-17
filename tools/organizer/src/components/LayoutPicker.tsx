import { useEffect, useState } from "react"
import { LayoutGlyph } from "@/components/LayoutGlyph"
import { parseLayoutKind, type LayoutGroup } from "@/lib/layouts"
import { cn } from "@/lib/utils"

interface LayoutPickerProps {
	kind: string
	groups: LayoutGroup[]
	meta: string
	onSelect: (kind: string) => void
}

export function LayoutPicker({ kind, groups, meta, onSelect }: LayoutPickerProps) {
	const activeSplit = parseLayoutKind(kind)
	const [viewedCells, setViewedCells] = useState(activeSplit.cellCount)

	// Keep the selected split tab synced when switching frames or changing item count.
	useEffect(() => {
		setViewedCells(activeSplit.cellCount)
	}, [kind, activeSplit.cellCount, groups.length])

	const showTabs = groups.length > 2
	const currentGroup = groups.find(g => g.cells === viewedCells) ?? groups[0]
	const visiblePresets = showTabs ? (currentGroup?.presets ?? []) : groups.flatMap(g => g.presets)

	return (
		<div className="space-y-2">
			<div className="flex items-center justify-between gap-2">
				<h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Layout</h2>
				<span className="truncate text-[11px] text-muted-foreground tabular-nums">{meta}</span>
			</div>

			{showTabs && (
				<div
					role="tablist"
					aria-label="Frame parts and bubbles"
					className="flex flex-wrap gap-1 rounded-lg border border-border/80 bg-background/60 p-1"
				>
					{groups.map(g => {
						const isViewed = g.cells === currentGroup?.cells
						const isActiveGroup = g.cells === activeSplit.cellCount && g.bubbles === activeSplit.bubbles
						const title =
							g.bubbles === 0
								? `${g.cells} frame parts`
								: `${g.cells} frame ${g.cells === 1 ? "part" : "parts"} + ${g.bubbles} ${g.bubbles === 1 ? "bubble" : "bubbles"}`
						return (
							<button
								key={`${g.cells}-${g.bubbles}`}
								type="button"
								role="tab"
								aria-selected={isViewed}
								title={title}
								onClick={() => setViewedCells(g.cells)}
								className={cn(
									"pressable relative inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[10px] font-medium tabular-nums transition-colors cursor-pointer",
									isViewed
										? "bg-secondary text-foreground shadow-xs"
										: "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
								)}
							>
								<span>{g.cells}</span>
								{g.bubbles > 0 && (
									<span className="inline-flex items-center gap-0.5 opacity-85">
										<span>+{g.bubbles}</span>
										<span className="inline-block h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
									</span>
								)}
								{isActiveGroup && !isViewed && (
									<span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
								)}
							</button>
						)
					})}
				</div>
			)}

			<div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
				{visiblePresets.map(p => {
					const active = p.kind === kind
					return (
						<button
							key={p.kind}
							type="button"
							aria-pressed={active}
							onClick={() => onSelect(p.kind)}
							className={cn(
								"pressable flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center cursor-pointer",
								active
									? "border-primary bg-primary/12 text-primary"
									: "border-border bg-background/60 text-muted-foreground hover:border-zinc-600 hover:text-foreground"
							)}
						>
							<LayoutGlyph kind={p.kind} className="h-8 w-5" />
							<span className="w-full truncate text-[10px] font-medium leading-tight">{p.label}</span>
						</button>
					)
				})}
			</div>
		</div>
	)
}
