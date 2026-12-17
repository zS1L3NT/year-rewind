// Visual 9:16 mini-diagram for each layout preset so users immediately see the composition shape.
import { defaultBubbles, parseLayoutKind } from "@/lib/layouts"

export function LayoutGlyph({ kind, className = "w-6 h-10" }: { kind: string; className?: string }) {
	const { base } = parseLayoutKind(kind)
	const bubbles = defaultBubbles(kind)
	const r = bubbles.length > 0 ? "rounded-[1.5px] fill-current opacity-40" : "rounded-[1.5px] fill-current"
	return (
		<svg viewBox="0 0 18 32" className={className} aria-hidden="true">
			{base === "full" && <rect x="1" y="1" width="16" height="30" rx="1.5" className={r} />}
			{base === "stack-2" && (
				<>
					<rect x="1" y="1" width="16" height="14" rx="1.5" className={r} />
					<rect x="1" y="17" width="16" height="14" rx="1.5" className={r} />
				</>
			)}
			{base === "cols-2" && (
				<>
					<rect x="1" y="1" width="7" height="30" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="30" rx="1.5" className={r} />
				</>
			)}
			{base === "h-top" && (
				<>
					<rect x="1" y="1" width="16" height="13" rx="1.5" className={r} />
					<rect x="1" y="16" width="7" height="15" rx="1.5" className={r} />
					<rect x="10" y="16" width="7" height="15" rx="1.5" className={r} />
				</>
			)}
			{base === "h-bottom" && (
				<>
					<rect x="1" y="1" width="7" height="15" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="15" rx="1.5" className={r} />
					<rect x="1" y="18" width="16" height="13" rx="1.5" className={r} />
				</>
			)}
			{base === "v-left" && (
				<>
					<rect x="1" y="1" width="7" height="30" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="17" width="7" height="14" rx="1.5" className={r} />
				</>
			)}
			{base === "v-right" && (
				<>
					<rect x="1" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="1" y="17" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="30" rx="1.5" className={r} />
				</>
			)}
			{base === "rows-3" && (
				<>
					<rect x="1" y="1" width="16" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="11.75" width="16" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="22.5" width="16" height="8.5" rx="1.5" className={r} />
				</>
			)}
			{base === "cols-3" && (
				<>
					<rect x="1" y="1" width="4.3" height="30" rx="1.2" className={r} />
					<rect x="6.85" y="1" width="4.3" height="30" rx="1.2" className={r} />
					<rect x="12.7" y="1" width="4.3" height="30" rx="1.2" className={r} />
				</>
			)}
			{base === "sandwich" && (
				<>
					<rect x="1" y="1" width="16" height="7" rx="1.5" className={r} />
					<rect x="1" y="10" width="16" height="12" rx="1.5" className={r} />
					<rect x="1" y="24" width="16" height="7" rx="1.5" className={r} />
				</>
			)}
			{base === "grid-2x2" && (
				<>
					<rect x="1" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="1" y="17" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="17" width="7" height="14" rx="1.5" className={r} />
				</>
			)}
			{base === "h-top-l" && (
				<>
					<rect x="1" y="1" width="16" height="12" rx="1.5" className={r} />
					<rect x="1" y="15" width="7" height="7" rx="1.5" className={r} />
					<rect x="1" y="24" width="7" height="7" rx="1.5" className={r} />
					<rect x="10" y="15" width="7" height="16" rx="1.5" className={r} />
				</>
			)}
			{base === "h-top-r" && (
				<>
					<rect x="1" y="1" width="16" height="12" rx="1.5" className={r} />
					<rect x="1" y="15" width="7" height="16" rx="1.5" className={r} />
					<rect x="10" y="15" width="7" height="7" rx="1.5" className={r} />
					<rect x="10" y="24" width="7" height="7" rx="1.5" className={r} />
				</>
			)}
			{base === "h-bottom-l" && (
				<>
					<rect x="1" y="1" width="7" height="16" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="7" rx="1.5" className={r} />
					<rect x="10" y="10" width="7" height="7" rx="1.5" className={r} />
					<rect x="1" y="19" width="16" height="12" rx="1.5" className={r} />
				</>
			)}
			{base === "rows-4" && (
				<>
					<rect x="1" y="1" width="16" height="6.3" rx="1.2" className={r} />
					<rect x="1" y="8.9" width="16" height="6.3" rx="1.2" className={r} />
					<rect x="1" y="16.8" width="16" height="6.3" rx="1.2" className={r} />
					<rect x="1" y="24.7" width="16" height="6.3" rx="1.2" className={r} />
				</>
			)}
			{base === "cols-3-2" && (
				<>
					<rect x="1" y="1" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="11.75" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="22.5" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="17" width="7" height="14" rx="1.5" className={r} />
				</>
			)}
			{base === "cols-2-3" && (
				<>
					<rect x="1" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="1" y="17" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="11.75" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="22.5" width="7" height="8.5" rx="1.5" className={r} />
				</>
			)}
			{base === "h-top-4" && (
				<>
					<rect x="1" y="1" width="16" height="10" rx="1.5" className={r} />
					<rect x="1" y="13" width="7" height="8" rx="1.5" className={r} />
					<rect x="10" y="13" width="7" height="8" rx="1.5" className={r} />
					<rect x="1" y="23" width="7" height="8" rx="1.5" className={r} />
					<rect x="10" y="23" width="7" height="8" rx="1.5" className={r} />
				</>
			)}
			{base === "h-bottom-4" && (
				<>
					<rect x="1" y="1" width="7" height="8" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="8" rx="1.5" className={r} />
					<rect x="1" y="11" width="7" height="8" rx="1.5" className={r} />
					<rect x="10" y="11" width="7" height="8" rx="1.5" className={r} />
					<rect x="1" y="21" width="16" height="10" rx="1.5" className={r} />
				</>
			)}
			{base === "grid-2x3" && (
				<>
					<rect x="1" y="1" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="11.75" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="11.75" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="22.5" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="22.5" width="7" height="8.5" rx="1.5" className={r} />
				</>
			)}
			{base === "grid-3x2" && (
				<>
					<rect x="1" y="1" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="6.85" y="1" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="12.7" y="1" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="1" y="17" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="6.85" y="17" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="12.7" y="17" width="4.3" height="14" rx="1.2" className={r} />
				</>
			)}
			{bubbles.length > 0 &&
				bubbles.map((b, i) => (
					<circle
						key={i}
						cx={1 + b.x * 16}
						cy={1 + b.y * 30}
						r={Math.max(1.5, Math.min(3.8, (b.size * 16) / 2))}
						className={bubbles.length >= 4 ? "fill-current stroke-background stroke-[1]" : "fill-current stroke-background stroke-[1.2]"}
					/>
				))}
		</svg>
	)
}
