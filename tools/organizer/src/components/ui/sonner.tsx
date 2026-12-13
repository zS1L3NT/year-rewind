import { Toaster as Sonner } from "sonner"

export function Toaster() {
	return (
		<Sonner
			theme="dark"
			position="bottom-center"
			toastOptions={{
				classNames: {
					toast: "!bg-popover !border !border-border !text-foreground !shadow-xl !text-xs",
					warning: "[&_[data-icon]]:!text-warning",
					actionButton: "!bg-primary !text-primary-foreground !font-medium",
					cancelButton: "!bg-secondary !text-secondary-foreground"
				}
			}}
		/>
	)
}
