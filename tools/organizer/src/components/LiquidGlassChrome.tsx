import { useLayoutEffect, useRef, useState } from "react"
import { frameDateMeta, MAIN_BEATS } from "@/lib/rewindTiming"
import type { Frame, LibraryItem } from "@/lib/types"
import { FrameCanvas } from "./FrameCanvas"

interface LiquidGlassChromeProps {
	frames: Frame[]
	activeIndex: number
	byId: Map<string, LibraryItem>
	canvasWidth?: number
	year?: string
	yearShort?: string
	playing?: boolean
}

/**
 * Pixel-exact 1080×1920 replica of Act 2 chrome from src/2026/index.html,
 * scaled proportionally to fit the editor canvas via CSS transform.
 * - Top pill: centered 460×88px at top: 245px
 * - Right year rail: 48×292px at right: 78px with animated 6×30px pill thumb
 * - Bottom filmstrip dock: 924×122px at bottom: 62px (left/right: 78px) with VERTICAL portrait thumbs (80×86 active, 44×68 inactive)
 */
export function LiquidGlassChrome({
	frames,
	activeIndex,
	byId,
	canvasWidth,
	year = "2026",
	yearShort,
	playing = false
}: LiquidGlassChromeProps) {
	const hostRef = useRef<HTMLDivElement>(null)
	const [measuredScale, setMeasuredScale] = useState<number | null>(() =>
		canvasWidth && canvasWidth > 0 ? canvasWidth / 1080 : null
	)
	const [readyForTransition, setReadyForTransition] = useState(false)

	useLayoutEffect(() => {
		const el = hostRef.current
		if (!el) return
		const update = () => {
			const w = el.getBoundingClientRect().width
			if (w > 0) setMeasuredScale(w / 1080)
		}
		update()
		const ro = new ResizeObserver(update)
		ro.observe(el)
		// Enable smooth slide transitions only after initial paint so toggling Overlay on never animates from a wrong pose.
		const raf = requestAnimationFrame(() => setReadyForTransition(true))
		return () => {
			cancelAnimationFrame(raf)
			ro.disconnect()
		}
	}, [])

	const scale = measuredScale ?? (canvasWidth && canvasWidth > 0 ? canvasWidth / 1080 : null)
	const frame = frames[activeIndex]
	if (!frame) return null

	const { dateLabel, yearProgress } = frameDateMeta(frame, byId, activeIndex, year)
	const resolvedYearShort = yearShort ?? `'${year.slice(-2)}`
	const title = frame.title?.trim() || "Singapore"

	// Mirror src/2026/index.html's exact GPU filmstrip geometry:
	// 81 thumbs (0..80 = main beats, where 0 IS Frame 1 — no duplicated intro frame).
	// Dock 924px (center 462px, edge 28px), inset 78px from each side.
	// Inactive thumb slot = 48px (44×68 visible via clip-path), active = 120px (80×86 + 20px each side).
	const DOCK_WIDTH = 924
	const DOCK_CENTER = DOCK_WIDTH * 0.5
	const totalThumbs = Math.min(MAIN_BEATS.length, frames.length)
	const focus = Math.max(0, Math.min(Math.max(0, totalThumbs - 1), activeIndex))
	const totalTrackWidth = Math.max(0, totalThumbs - 1) * 48 + 120
	const minTrackX = DOCK_WIDTH - 28 - totalTrackWidth
	const trackTx = Math.max(minTrackX, Math.min(28, DOCK_CENTER - (focus * 48 + 60)))

	// Only render thumbs within visible window around focus for 60fps speed while preserving exact coordinates.
	const minIdx = Math.max(0, focus - 12)
	const maxIdx = Math.min(totalThumbs - 1, focus + 12)
	const thumbPositions: { idx: number; cx: number; w: number; frame: Frame }[] = []
	let cursor = 0
	for (let j = 0; j < totalThumbs; j++) {
		const w = Math.max(0, 1 - Math.abs(j - focus))
		const slotW = 48 + 72 * w
		const cx = cursor + slotW * 0.5
		cursor += slotW
		if (j >= minIdx && j <= maxIdx && frames[j]) {
			thumbPositions.push({ idx: j, cx, w, frame: frames[j] })
		}
	}

	const glassStyle: React.CSSProperties = {
		background:
			"linear-gradient(155deg, rgba(255,255,255,0.14) 0%, rgba(100,108,122,0.12) 38%, rgba(20,22,28,0.28) 68%, rgba(211,219,230,0.13) 100%)",
		backdropFilter: "blur(24px) saturate(155%)",
		WebkitBackdropFilter: "blur(24px) saturate(155%)",
		border: "1px solid rgba(255,255,255,0.16)",
		boxShadow:
			"inset 0 1.5px 1px rgba(255,255,255,0.38), inset 0 -1px 1px rgba(211,225,255,0.18), inset 1px 0 1px rgba(255,255,255,0.12), 0 8px 28px rgba(0,0,0,0.24)"
	}

	return (
		<div
			ref={hostRef}
			style={{ visibility: scale ? "visible" : "hidden" }}
			className="pointer-events-none absolute inset-0 z-10 overflow-hidden select-none"
		>
			<div
				style={{
					width: 1080,
					height: 1920,
					transform: `scale(${scale ?? 0.35})`,
					transformOrigin: "top left",
					position: "relative",
					fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif',
					color: "#ffffff"
				}}
			>
				{/* Exact chrome vignette from index.html */}
				<div
					style={{
						position: "absolute",
						inset: 0,
						background:
							"linear-gradient(180deg, rgba(0,0,0,0.36) 0%, rgba(0,0,0,0) 24%, rgba(0,0,0,0) 78%, rgba(0,0,0,0.5) 100%)"
					}}
				/>

				{/* Exact centered 460×88 Top Liquid Glass Pill */}
				<div
					style={{
						...glassStyle,
						position: "absolute",
						top: 245,
						left: "50%",
						marginLeft: -230,
						width: 460,
						height: 88,
						borderRadius: 999,
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						padding: "0 30px"
					}}
				>
					<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 28, width: 42 }}>
						{[0.45, 0.85, 1, 0.68, 0.9, 0.52].map((h, i) => (
							<div
								key={i}
								className={playing ? "animate-pulse" : undefined}
								style={{
									width: 3.5,
									height: 28,
									borderRadius: 999,
									background: "rgba(255,255,255,0.96)",
									transform: `scaleY(${h})`,
									opacity: 0.55 + h * 0.45,
									animationDelay: `${i * 70}ms`,
									animationDuration: "420ms"
								}}
							/>
						))}
					</div>
					<div style={{ textAlign: "center", flex: 1, minWidth: 0, padding: "0 14px" }}>
						<div
							style={{
								fontSize: 23,
								fontWeight: 600,
								lineHeight: 1.15,
								letterSpacing: "-0.01em",
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap"
							}}
						>
							{title}
						</div>
						<div style={{ fontSize: 17, fontWeight: 500, color: "rgba(255,255,255,0.72)", marginTop: 2 }}>{dateLabel}</div>
					</div>
					<div style={{ fontSize: 21, fontWeight: 600, letterSpacing: "-0.03em", opacity: 0.88, width: 42, textAlign: "right" }}>
						{resolvedYearShort}
					</div>
				</div>

				{/* Exact Right Year Scrubber (48×292px, animated 6×30px pill thumb) */}
				<div
					style={{
						...glassStyle,
						position: "absolute",
						right: 78,
						top: "50%",
						marginTop: -146,
						width: 48,
						height: 292,
						borderRadius: 999,
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						justifyContent: "space-between",
						padding: "18px 0"
					}}
				>
					<span style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.08em", color: "rgba(255,255,255,0.9)" }}>JAN</span>
					<div
						style={{
							position: "relative",
							width: 6,
							height: 196,
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							justifyContent: "space-between"
						}}
					>
						{Array.from({ length: 6 }).map((_, i) => (
							<div key={i} style={{ width: 3, height: 3, borderRadius: "50%", background: "rgba(255,255,255,0.34)" }} />
						))}
						<div
							style={{
								position: "absolute",
								top: 0,
								left: 0,
								width: 6,
								height: 30,
								borderRadius: 999,
								background: "#ffffff",
								boxShadow: "0 1px 4px rgba(0,0,0,0.25)",
								transform: `translate3d(0, ${(yearProgress * 166).toFixed(2)}px, 0)`,
								transition: readyForTransition ? "transform 220ms cubic-bezier(0.23, 1, 0.32, 1)" : "none"
							}}
						/>
					</div>
					<span style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.08em", color: "rgba(255,255,255,0.9)" }}>DEC</span>
				</div>

				{/* Exact Bottom Scrolling Vertical-Thumb Filmstrip Dock (924×122px) */}
				<div style={{ position: "absolute", left: 78, right: 78, bottom: 62, height: 122 }}>
					<div style={{ ...glassStyle, position: "absolute", inset: 0, borderRadius: 34 }} />
					<div
						style={{
							position: "absolute",
							inset: 0,
							borderRadius: 34,
							overflow: "hidden",
							WebkitMaskImage: "linear-gradient(90deg, transparent 0%, black 8%, black 90%, transparent 100%)",
							maskImage: "linear-gradient(90deg, transparent 0%, black 8%, black 90%, transparent 100%)"
						}}
					>
						<div
							style={{
								position: "absolute",
								left: 0,
								top: 0,
								height: 122,
								transform: `translate3d(${trackTx.toFixed(2)}px, 0, 0)`,
								transition: readyForTransition ? "transform 200ms cubic-bezier(0.23, 1, 0.32, 1)" : "none"
							}}
						>
							{thumbPositions.map(({ idx, cx, w, frame: thumbFrame }) => {
								const insetX = 18 * (1 - w)
								const insetY = 9 * (1 - w)
								return (
									<div
										key={idx}
										style={{
											position: "absolute",
											left: 0,
											top: 18,
											width: 80,
											height: 86,
											borderRadius: 10,
											overflow: "hidden",
											background: "#111",
											transform: `translate3d(${(cx - 40).toFixed(2)}px, 0, 0)`,
											clipPath: `inset(${insetY.toFixed(2)}px ${insetX.toFixed(2)}px round ${(9 + w).toFixed(1)}px)`,
											opacity: 0.64 + 0.36 * w,
											transition: readyForTransition
												? "transform 200ms cubic-bezier(0.23, 1, 0.32, 1), clip-path 200ms cubic-bezier(0.23, 1, 0.32, 1), opacity 200ms ease"
												: "none"
										}}
									>
										<FrameCanvas frame={thumbFrame} byId={byId} stillOnly aspectRatio={80 / 86} />
										<div
											style={{
												position: "absolute",
												inset: 0,
												borderRadius: 10,
												border: "2px solid rgba(255,255,255,0.94)",
												opacity: w,
												zIndex: 6
											}}
										/>
									</div>
								)
							})}
						</div>
					</div>
				</div>
			</div>
		</div>
	)
}
