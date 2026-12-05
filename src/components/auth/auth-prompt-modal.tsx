import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { AnimatePresence } from "framer-motion";
import { Heart, Lock } from "lucide-react";
import {
	SignInForm,
	type SignInSuccessResult,
} from "@/components/auth/sign-in-form";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { isStaffRole } from "@/lib/auth-access";
import { wishlistKeys } from "@/lib/queries/wishlist";
import { resolvePostLoginRedirect } from "@/shared/utils/redirect";
import { authModalActions, useAuthModalStore } from "@/store/auth-modal.store";
import { toastActions } from "@/store/toast.store";

export function AuthPromptModal() {
	const open = useAuthModalStore((s) => s.isOpen);
	const reason = useAuthModalStore((s) => s.reason);
	const redirectPath = useAuthModalStore((s) => s.redirect);

	const queryClient = useQueryClient();
	const router = useRouter();
	const location = useLocation();

	const handleSignInSuccess = async (result: SignInSuccessResult) => {
		authModalActions.close();
		if (isStaffRole(result.user?.role)) {
			const target = resolvePostLoginRedirect({
				role: result.user?.role,
				redirect: redirectPath,
			});
			window.location.href = target;
			return;
		}
		await queryClient.invalidateQueries({ queryKey: wishlistKeys.all });
		await router.invalidate();
		toastActions.success(
			"Signed in",
			"Your account and saved wishlist are now synced.",
		);
	};

	const fallbackRedirect = redirectPath || location.href || "/";

	return (
		<Dialog open={open} onOpenChange={authModalActions.setOpen}>
			<AnimatePresence>
				{open && (
					<DialogContent className="max-w-md p-6 sm:p-8">
						<div className="space-y-5">
							<div className="space-y-2 pr-8">
								<div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
									<Heart className="h-3.5 w-3.5 stroke-[1.5]" />
									<span>Client Atelier · Wishlist</span>
								</div>
								<DialogTitle className="text-xl">
									Sign in to save favorites
								</DialogTitle>
								<DialogDescription className="text-xs leading-relaxed">
									{reason ||
										"Sign in to save pieces to your wishlist and keep them synced across devices."}
								</DialogDescription>
							</div>

							<SignInForm
								idPrefix="modal-auth"
								submitLabel="Sign In"
								pendingLabel="Signing in..."
								onSuccess={handleSignInSuccess}
							/>

							<div className="flex items-center justify-between border-t border-border pt-4 text-xs text-muted-foreground">
								<span className="inline-flex items-center gap-1.5">
									<Lock className="h-3.5 w-3.5 stroke-[1.5]" />
									<span>Encrypted session</span>
								</span>
								<Link
									to="/auth/login"
									search={{ redirect: fallbackRedirect }}
									onClick={() => authModalActions.close()}
									className="font-mono text-[11px] uppercase tracking-wider text-foreground underline underline-offset-4 hover:opacity-80"
								>
									Full Sign-In Page
								</Link>
							</div>
						</div>
					</DialogContent>
				)}
			</AnimatePresence>
		</Dialog>
	);
}
