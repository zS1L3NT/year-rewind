import * as PopoverPrimitive from "@radix-ui/react-popover"
import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

export const Popover = PopoverPrimitive.Root
export const PopoverTrigger = PopoverPrimitive.Trigger

export function PopoverContent({ className, sideOffset = 6, align = "start", ...props }: ComponentProps<typeof PopoverPrimitive.Content>) {
	return (
		<PopoverPrimitive.Portal>
			<PopoverPrimitive.Content
				align={align}
				sideOffset={sideOffset}
				className={cn(
					"z-50 rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-2xl outline-none",
					"origin-(--radix-popover-content-transform-origin)",
					className
				)}
				{...props}
			/>
		</PopoverPrimitive.Portal>
	)
}
