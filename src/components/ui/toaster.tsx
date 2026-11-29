import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { toastActions, useToastStore } from "@/store/toast.store";

export function Toaster() {
	const toasts = useToastStore((s) => s.toasts);

	return (
		<div
			aria-live="polite"
			aria-atomic="false"
			className="pointer-events-none fixed bottom-4 right-4 z-60 flex w-full max-w-sm flex-col gap-2 px-4 sm:bottom-6 sm:right-6 sm:px-0"
		>
			<AnimatePresence initial={false}>
				{toasts.map((toast) => {
					const isError = toast.variant === "error";
					const isSuccess = toast.variant === "success";

					return (
						<motion.div
							key={toast.id}
							role={isError ? "alert" : "status"}
							initial={{ opacity: 0, y: 12 }}
							animate={{ opacity: 1, y: 0 }}
							exit={{ opacity: 0, y: 8 }}
							transition={{ duration: 0.18 }}
							className={cn(
								"pointer-events-auto flex items-start gap-3 border bg-background px-4 py-3 text-foreground shadow-sm",
								isError
									? "border-destructive/60 bg-background text-destructive"
									: "border-border",
							)}
						>
							{isError ? (
								<AlertCircle className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75]" />
							) : isSuccess ? (
								<CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.75] text-emerald-600 dark:text-emerald-400" />
							) : (
								<Info className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.5] text-muted-foreground" />
							)}

							<div className="min-w-0 flex-1 space-y-0.5">
								<p className="text-xs font-medium tracking-wide text-foreground">
									{toast.title}
								</p>
								{toast.description && (
									<p className="text-xs leading-relaxed text-muted-foreground">
										{toast.description}
									</p>
								)}
							</div>

							<button
								type="button"
								onClick={() => toastActions.dismiss(toast.id)}
								aria-label="Dismiss notification"
								className="inline-flex h-6 w-6 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
							>
								<X className="h-3.5 w-3.5 stroke-[1.5]" />
							</button>
						</motion.div>
					);
				})}
			</AnimatePresence>
		</div>
	);
}
