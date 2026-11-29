import { create } from "zustand";

export interface AuthModalState {
	isOpen: boolean;
	reason: string | null;
	redirect: string | null;
}

const initialAuthModalState: AuthModalState = {
	isOpen: false,
	reason: null,
	redirect: null,
};

export const useAuthModalStore = create<AuthModalState>()(
	() => initialAuthModalState,
);

export const authModalActions = {
	open(options?: { reason?: string; redirect?: string }): void {
		useAuthModalStore.setState({
			isOpen: true,
			reason: options?.reason ?? null,
			redirect: options?.redirect ?? null,
		});
	},

	close(): void {
		useAuthModalStore.setState(initialAuthModalState);
	},

	setOpen(open: boolean): void {
		useAuthModalStore.setState((state) => ({
			isOpen: open,
			reason: open ? state.reason : null,
			redirect: open ? state.redirect : null,
		}));
	},

	reset(): void {
		useAuthModalStore.setState(initialAuthModalState);
	},
};
