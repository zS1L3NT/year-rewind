import { CircleDot, Film, Image } from "lucide-react"
import type { MediaKind } from "@/lib/types"
import { cn } from "@/lib/utils"

interface MediaBadgeProps {
	kind: MediaKind
	still?: boolean
	compact?: boolean
	className?: string
}

/**
 * Single consistent media-type pill used across Clips list, Inspector, Library, and Lightbox:
 * - Photo: neutral zinc
 * - Video: indigo/violet
 * - Live (active motion): amber
 * - Still (Live Photo switched to still): sky
 */
export function MediaBadge({ kind, still = false, compact = false, className }: MediaBadgeProps) {
	const mode = kind === "live" && still ? "still" : kind

	const config = {
		photo: {
			label: "Photo",
			icon: Image,
			style: "bg-zinc-800/90 text-zinc-300 border-zinc-700/80"
		},
		video: {
			label: "Video",
			icon: Film,
			style: "bg-indigo-500/20 text-indigo-300 border-indigo-400/35"
		},
		live: {
			label: "Live",
			icon: CircleDot,
			style: "bg-emerald-500/20 text-emerald-300 border-emerald-400/35"
		},
		still: {
			label: "Still",
			icon: Image,
			style: "bg-sky-500/20 text-sky-300 border-sky-400/35"
		}
	}[mode]

	const Icon = config.icon

	return (
		<span
			className={cn(
				"inline-flex shrink-0 items-center gap-1 rounded border font-medium leading-none",
				compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]",
				config.style,
				className
			)}
		>
			<Icon className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
			<span>{config.label}</span>
		</span>
	)
}
