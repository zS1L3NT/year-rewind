// Visual 9:16 mini-diagram for each layout preset so users immediately see the composition shape.
import { defaultBubbles, isBubbleLayout } from "@/lib/layouts"

export function LayoutGlyph({ kind, className = "w-6 h-10" }: { kind: string; className?: string }) {
	const r = "rounded-[1.5px] fill-current"
	const bubbles = isBubbleLayout(kind) ? defaultBubbles(kind) : []
	return (
		<svg viewBox="0 0 18 32" className={className} aria-hidden="true">
			{kind === "full" && <rect x="1" y="1" width="16" height="30" rx="1.5" className={r} />}
			{kind === "stack-2" && (
				<>
					<rect x="1" y="1" width="16" height="14" rx="1.5" className={r} />
					<rect x="1" y="17" width="16" height="14" rx="1.5" className={r} />
				</>
			)}
			{kind === "cols-2" && (
				<>
					<rect x="1" y="1" width="7" height="30" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="30" rx="1.5" className={r} />
				</>
			)}
			{bubbles.length > 0 && (
				<>
					<rect x="1" y="1" width="16" height="30" rx="1.5" className="fill-current opacity-40" />
					{bubbles.map((b, i) => (
						<circle
							key={i}
							cx={1 + b.x * 16}
							cy={1 + b.y * 30}
							r={Math.max(1.5, Math.min(3.8, (b.size * 16) / 2))}
							className={bubbles.length >= 4 ? "fill-current stroke-background stroke-[1]" : "fill-current stroke-background stroke-[1.2]"}
						/>
					))}
				</>
			)}
			{kind === "h-top" && (
				<>
					<rect x="1" y="1" width="16" height="13" rx="1.5" className={r} />
					<rect x="1" y="16" width="7" height="15" rx="1.5" className={r} />
					<rect x="10" y="16" width="7" height="15" rx="1.5" className={r} />
				</>
			)}
			{kind === "h-bottom" && (
				<>
					<rect x="1" y="1" width="7" height="15" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="15" rx="1.5" className={r} />
					<rect x="1" y="18" width="16" height="13" rx="1.5" className={r} />
				</>
			)}
			{kind === "rows-3" && (
				<>
					<rect x="1" y="1" width="16" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="11.75" width="16" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="22.5" width="16" height="8.5" rx="1.5" className={r} />
				</>
			)}
			{kind === "sandwich" && (
				<>
					<rect x="1" y="1" width="16" height="7" rx="1.5" className={r} />
					<rect x="1" y="10" width="16" height="12" rx="1.5" className={r} />
					<rect x="1" y="24" width="16" height="7" rx="1.5" className={r} />
				</>
			)}
			{kind === "grid-2x2" && (
				<>
					<rect x="1" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="1" y="17" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="17" width="7" height="14" rx="1.5" className={r} />
				</>
			)}
			{kind === "h-top-l" && (
				<>
					<rect x="1" y="1" width="16" height="12" rx="1.5" className={r} />
					<rect x="1" y="15" width="7" height="7" rx="1.5" className={r} />
					<rect x="1" y="24" width="7" height="7" rx="1.5" className={r} />
					<rect x="10" y="15" width="7" height="16" rx="1.5" className={r} />
				</>
			)}
			{kind === "h-bottom-l" && (
				<>
					<rect x="1" y="1" width="7" height="16" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="7" rx="1.5" className={r} />
					<rect x="10" y="10" width="7" height="7" rx="1.5" className={r} />
					<rect x="1" y="19" width="16" height="12" rx="1.5" className={r} />
				</>
			)}
			{kind === "cols-3-2" && (
				<>
					<rect x="1" y="1" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="11.75" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="22.5" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="17" width="7" height="14" rx="1.5" className={r} />
				</>
			)}
			{kind === "cols-2-3" && (
				<>
					<rect x="1" y="1" width="7" height="14" rx="1.5" className={r} />
					<rect x="1" y="17" width="7" height="14" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="11.75" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="22.5" width="7" height="8.5" rx="1.5" className={r} />
				</>
			)}
			{kind === "grid-2x3" && (
				<>
					<rect x="1" y="1" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="1" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="11.75" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="11.75" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="1" y="22.5" width="7" height="8.5" rx="1.5" className={r} />
					<rect x="10" y="22.5" width="7" height="8.5" rx="1.5" className={r} />
				</>
			)}
			{kind === "grid-3x2" && (
				<>
					<rect x="1" y="1" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="6.85" y="1" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="12.7" y="1" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="1" y="17" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="6.85" y="17" width="4.3" height="14" rx="1.2" className={r} />
					<rect x="12.7" y="17" width="4.3" height="14" rx="1.2" className={r} />
				</>
			)}
		</svg>
	)
}
