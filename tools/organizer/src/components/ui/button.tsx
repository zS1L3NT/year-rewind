import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
	"pressable inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-40 cursor-pointer select-none",
	{
		variants: {
			variant: {
				default: "bg-primary text-primary-foreground hover:bg-primary/90",
				secondary: "bg-secondary text-secondary-foreground border border-border hover:bg-accent hover:border-zinc-600",
				ghost: "text-muted-foreground hover:bg-accent hover:text-foreground",
				outline: "border border-border bg-transparent hover:bg-accent hover:text-foreground",
				destructive: "bg-destructive/15 text-destructive border border-destructive/30 hover:bg-destructive/25"
			},
			size: {
				default: "h-8 px-3",
				sm: "h-7 px-2.5 text-xs",
				xs: "h-6 px-2 text-[11px]",
				icon: "h-8 w-8",
				"icon-sm": "h-7 w-7",
				"icon-xs": "h-6 w-6"
			}
		},
		defaultVariants: {
			variant: "secondary",
			size: "default"
		}
	}
)

export interface ButtonProps extends ComponentProps<"button">, VariantProps<typeof buttonVariants> {
	asChild?: boolean
}

export function Button({ className, variant, size, asChild = false, type = "button", ...props }: ButtonProps) {
	const Comp = asChild ? Slot : "button"
	return <Comp type={asChild ? undefined : type} className={cn(buttonVariants({ variant, size, className }))} {...props} />
}
