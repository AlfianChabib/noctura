import { create } from "zustand";

export type ToastVariant = "default" | "success" | "error";

export interface ToastItem {
	id: string;
	title: string;
	description?: string;
	variant: ToastVariant;
}

export interface ToastState {
	toasts: ToastItem[];
}

const MAX_VISIBLE_TOASTS = 4;
const DEFAULT_TOAST_DURATION_MS = 4500;
const activeTimers = new Map<string, ReturnType<typeof setTimeout>>();

export const useToastStore = create<ToastState>()(() => ({
	toasts: [],
}));

function generateToastId(): string {
	if (
		typeof crypto !== "undefined" &&
		typeof crypto.randomUUID === "function"
	) {
		return crypto.randomUUID();
	}
	return `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const toastActions = {
	show(input: {
		title: string;
		description?: string;
		variant?: ToastVariant;
		durationMs?: number;
	}): string {
		const id = generateToastId();
		const toast: ToastItem = {
			id,
			title: input.title,
			description: input.description,
			variant: input.variant ?? "default",
		};

		useToastStore.setState((state) => {
			const next = [...state.toasts, toast];
			if (next.length > MAX_VISIBLE_TOASTS) {
				const trimmed = next.slice(next.length - MAX_VISIBLE_TOASTS);
				return { toasts: trimmed };
			}
			return { toasts: next };
		});

		const duration = input.durationMs ?? DEFAULT_TOAST_DURATION_MS;
		if (duration > 0 && typeof window !== "undefined") {
			const timer = setTimeout(() => {
				toastActions.dismiss(id);
			}, duration);
			activeTimers.set(id, timer);
		}

		return id;
	},

	success(title: string, description?: string): string {
		return toastActions.show({ title, description, variant: "success" });
	},

	error(title: string, description?: string): string {
		return toastActions.show({ title, description, variant: "error" });
	},

	dismiss(id: string): void {
		const timer = activeTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			activeTimers.delete(id);
		}
		useToastStore.setState((state) => ({
			toasts: state.toasts.filter((item) => item.id !== id),
		}));
	},

	clear(): void {
		for (const timer of activeTimers.values()) {
			clearTimeout(timer);
		}
		activeTimers.clear();
		useToastStore.setState({ toasts: [] });
	},
};
