import * as SliderPrimitive from "@radix-ui/react-slider"
import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

interface SliderProps extends ComponentProps<typeof SliderPrimitive.Root> {
	/** Anchor the active fill bar to the midpoint (for bipolar controls like exposure) */
	centered?: boolean
}

export function Slider({ className, "aria-label": ariaLabel, centered, ...props }: SliderProps) {
	const min = props.min ?? 0
	const max = props.max ?? 100
	const val = props.value?.[0] ?? props.defaultValue?.[0] ?? (min + max) / 2
	const pct = max > min ? ((val - min) / (max - min)) * 100 : 50

	return (
		<SliderPrimitive.Root
			className={cn("relative flex w-full touch-none select-none items-center py-1.5 cursor-pointer", className)}
			{...props}
		>
			<SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-zinc-800">
				{centered ? (
					<>
						<span className="pointer-events-none absolute top-0 left-1/2 h-full w-px -translate-x-1/2 bg-zinc-500/60" />
						<span
							className="pointer-events-none absolute top-0 h-full bg-primary"
							style={{ left: `${Math.min(50, pct)}%`, width: `${Math.abs(pct - 50)}%` }}
						/>
					</>
				) : (
					<SliderPrimitive.Range className="absolute h-full bg-primary" />
				)}
			</SliderPrimitive.Track>
			<SliderPrimitive.Thumb
				aria-label={ariaLabel}
				className="block h-3.5 w-3.5 rounded-full border border-primary/80 bg-zinc-100 shadow-sm transition-transform duration-100 hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
			/>
		</SliderPrimitive.Root>
	)
}
