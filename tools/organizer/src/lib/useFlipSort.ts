import { useCallback, useLayoutEffect, useRef } from "react"

const FLIP_EASING = "cubic-bezier(0.22, 1, 0.36, 1)"

interface DropCoords {
	clientX: number
	clientY: number
}

/**
 * Lightweight GPU-composited FLIP reorder animation + subtle amber settle pulse on the moved item.
 * - Call `recordGrab(e)` in `onDragStart` to remember where inside the card the pointer grabbed it.
 * - Call `capture(movedId?, dropEvent?)` immediately before mutating order:
 *   neighbors glide from their old slots while the dropped card lands directly from your cursor.
 */
export function useFlipSort(deps: unknown) {
	const containerRef = useRef<HTMLDivElement>(null)
	const grabOffsetRef = useRef<{ x: number; y: number } | null>(null)
	const snapshotRef = useRef<{
		rects: Map<string, { left: number; top: number }>
		movedId?: string
		dropOrigin?: { left: number; top: number }
	} | null>(null)

	const recordGrab = useCallback((e: React.DragEvent<HTMLElement>) => {
		const r = e.currentTarget.getBoundingClientRect()
		grabOffsetRef.current = { x: e.clientX - r.left, y: e.clientY - r.top }
	}, [])

	const capture = useCallback((movedId?: string, dropEvent?: DropCoords) => {
		const root = containerRef.current
		if (!root) return
		const rects = new Map<string, { left: number; top: number }>()
		root.querySelectorAll<HTMLElement>("[data-flip-id]").forEach(el => {
			const id = el.dataset.flipId
			if (!id) return
			const r = el.getBoundingClientRect()
			rects.set(id, { left: r.left, top: r.top })
		})

		let dropOrigin: { left: number; top: number } | undefined
		if (dropEvent && (dropEvent.clientX !== 0 || dropEvent.clientY !== 0)) {
			const offset = grabOffsetRef.current
			const fallbackEl = movedId ? root.querySelector<HTMLElement>(`[data-flip-id="${CSS.escape(movedId)}"]`) : null
			const fallbackRect = fallbackEl?.getBoundingClientRect()
			const ox = offset?.x ?? (fallbackRect ? fallbackRect.width / 2 : 0)
			const oy = offset?.y ?? (fallbackRect ? fallbackRect.height / 2 : 0)
			dropOrigin = { left: dropEvent.clientX - ox, top: dropEvent.clientY - oy }
		}
		grabOffsetRef.current = null
		snapshotRef.current = { rects, movedId, dropOrigin }
	}, [])

	useLayoutEffect(() => {
		const snap = snapshotRef.current
		const root = containerRef.current
		if (!snap || !root) return
		snapshotRef.current = null

		const reducedMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

		root.querySelectorAll<HTMLElement>("[data-flip-id]").forEach(el => {
			const id = el.dataset.flipId
			if (!id) return
			const isMoved = Boolean(snap.movedId && id === snap.movedId)
			const next = el.getBoundingClientRect()
			const from = isMoved && snap.dropOrigin ? snap.dropOrigin : snap.rects.get(id)

			if (!reducedMotion && from) {
				const dx = from.left - next.left
				const dy = from.top - next.top
				if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
					if (isMoved && snap.dropOrigin) {
						// Land directly out of the user's cursor with a subtle elevated settle
						el.animate(
							[
								{
									transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(1.03)`,
									zIndex: "30",
									boxShadow: "0 14px 32px rgba(0, 0, 0, 0.5), 0 0 0 2px rgba(255, 159, 10, 0.9)"
								},
								{
									transform: "translate3d(0, 0, 0) scale(1)",
									zIndex: "30",
									boxShadow: "0 0 0 0px rgba(255, 159, 10, 0)"
								}
							],
							{ duration: 280, easing: FLIP_EASING }
						)
						return
					}

					el.animate(
						[
							{ transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` },
							{ transform: "translate3d(0, 0, 0)" }
						],
						{ duration: 240, easing: FLIP_EASING }
					)
				}
			}

			if (isMoved) {
				el.animate(
					[
						{ boxShadow: "0 0 0 2px rgba(255, 159, 10, 0.95), 0 0 18px rgba(255, 159, 10, 0.35)" },
						{ boxShadow: "0 0 0 0px rgba(255, 159, 10, 0), 0 0 0px rgba(255, 159, 10, 0)" }
					],
					{ duration: reducedMotion ? 260 : 480, easing: FLIP_EASING }
				)
			}
		})
	}, [deps])

	return { containerRef, recordGrab, capture }
}
