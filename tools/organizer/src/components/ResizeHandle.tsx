import { useRef, useState } from "react"
import { clamp, cn } from "@/lib/utils"

interface ResizeHandleProps {
	value: number
	min: number
	max: number
	defaultValue: number
	side?: "right" | "left"
	label?: string
	onChange: (next: number) => void
}

/**
 * Tactile vertical split-pane divider (Figma / Premiere / VS Code pattern).
 * Drag to resize 1:1 with pointer capture; double-click to snap back to default width.
 */
export function ResizeHandle({
	value,
	min,
	max,
	defaultValue,
	side = "right",
	label = "Resize panel",
	onChange
}: ResizeHandleProps) {
	const [dragging, setDragging] = useState(false)
	const ref = useRef<HTMLDivElement>(null)

	const handlePointerDown = (e: React.PointerEvent) => {
		if (e.button !== 0 || !ref.current) return
		e.preventDefault()
		const startX = e.clientX
		const startVal = value
		const dir = side === "right" ? 1 : -1
		setDragging(true)

		const onMove = (ev: PointerEvent) => {
			const next = Math.round(clamp(startVal + (ev.clientX - startX) * dir, min, max))
			onChange(next)
		}
		const onUp = () => {
			setDragging(false)
			ref.current?.removeEventListener("pointermove", onMove)
		}

		ref.current.setPointerCapture(e.pointerId)
		ref.current.addEventListener("pointermove", onMove)
		ref.current.addEventListener("pointerup", onUp, { once: true })
		ref.current.addEventListener("pointercancel", onUp, { once: true })
	}

	return (
		<div
			ref={ref}
			role="separator"
			aria-orientation="vertical"
			aria-label={label}
			aria-valuenow={value}
			aria-valuemin={min}
			aria-valuemax={max}
			tabIndex={0}
			title="Drag to resize · Double-click to reset"
			onPointerDown={handlePointerDown}
			onDoubleClick={() => onChange(defaultValue)}
			onKeyDown={e => {
				if (e.key === "ArrowLeft") onChange(clamp(value - 16, min, max))
				else if (e.key === "ArrowRight") onChange(clamp(value + 16, min, max))
				else if (e.key === "Home") onChange(defaultValue)
			}}
			className={cn(
				"group relative z-20 flex w-2 -mx-1 shrink-0 cursor-col-resize items-center justify-center select-none touch-none outline-none"
			)}
		>
			<div
				className={cn(
					"h-full w-px transition-[width,background-color] duration-150",
					dragging ? "w-0.5 bg-primary" : "bg-border group-hover:w-0.5 group-hover:bg-primary/80 group-focus-visible:bg-primary"
				)}
			/>
		</div>
	)
}
