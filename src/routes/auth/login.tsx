import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ArrowLeft, Lock } from "lucide-react";
import { useState } from "react";
import {
	SignInForm,
	type SignInSuccessResult,
} from "@/components/auth/sign-in-form";
import { SignUpForm } from "@/components/auth/sign-up-form";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { getSessionFn } from "@/server/auth-helpers";
import {
	resolvePostLoginRedirect,
	sanitizeRedirectPath,
} from "@/shared/utils/redirect";

interface LoginSearchParams {
	redirect?: string;
	mode?: "signin" | "register";
}

export const Route = createFileRoute("/auth/login")({
	head: () => ({
		meta: [
			{ title: "Sign In & Register | NOCTURA" },
			{ name: "robots", content: "noindex, nofollow" },
		],
	}),
	validateSearch: (search: Record<string, unknown>): LoginSearchParams => {
		return {
			redirect: sanitizeRedirectPath(search.redirect),
			mode: search.mode === "register" ? "register" : "signin",
		};
	},
	beforeLoad: async ({ search }) => {
		const session = await getSessionFn();
		if (!session?.user || session.user.banned || session.user.deletedAt) {
			return;
		}
		const target = resolvePostLoginRedirect({
			role: session.user.role,
			redirect: search.redirect,
		});
		throw redirect({ href: target });
	},
	component: LoginPage,
});

function LoginPage() {
	const { redirect: redirectUrl, mode: initialMode } = Route.useSearch();
	const [activeMode, setActiveMode] = useState<"signin" | "register">(
		initialMode ?? "signin",
	);

	const handleSignInSuccess = (result: SignInSuccessResult) => {
		const target = resolvePostLoginRedirect({
			role: result.user?.role,
			redirect: redirectUrl,
		});
		window.location.href = target;
	};

	return (
		<div className="min-h-screen flex flex-col justify-center items-center bg-background text-foreground px-4 py-12">
			<div className="w-full max-w-md space-y-6">
				{/* Brand */}
				<div className="text-center space-y-2">
					<Link
						to="/"
						className="inline-block font-display text-2xl font-bold tracking-[0.28em] text-foreground hover:opacity-80 transition-opacity"
					>
						NOCTURA
					</Link>
					<p className="text-xs uppercase tracking-widest text-muted-foreground font-sans">
						Architectural Wardrobe & Client Atelier
					</p>
				</div>

				{/* Notice if redirected */}
				{redirectUrl && (
					<div className="p-3 border border-border bg-muted/20 text-xs text-muted-foreground flex items-center gap-2">
						<Lock className="h-4 w-4 text-primary shrink-0" />
						<span>
							Authentication required to access the requested destination.
						</span>
					</div>
				)}

				<Card className="rounded-none border-border">
					<CardHeader className="space-y-3">
						<div className="grid grid-cols-2 border border-border">
							<button
								type="button"
								onClick={() => setActiveMode("signin")}
								className={cn(
									"py-2 text-xs uppercase tracking-widest transition-colors",
									activeMode === "signin"
										? "bg-foreground text-background font-medium"
										: "bg-background text-muted-foreground hover:text-foreground",
								)}
							>
								Sign In
							</button>
							<button
								type="button"
								onClick={() => setActiveMode("register")}
								className={cn(
									"py-2 text-xs uppercase tracking-widest transition-colors",
									activeMode === "register"
										? "bg-foreground text-background font-medium"
										: "bg-background text-muted-foreground hover:text-foreground",
								)}
							>
								Create Account
							</button>
						</div>
						<div className="space-y-1">
							<h1 className="text-lg font-semibold tracking-wide uppercase font-sans leading-snug text-foreground">
								{activeMode === "signin" ? "Sign In" : "Create Client Account"}
							</h1>
							<CardDescription className="text-xs">
								{activeMode === "signin"
									? "Enter your credentials to access your account or staff operations."
									: "Register a Noctura account with auditable UU PDP privacy consent."}
							</CardDescription>
						</div>
					</CardHeader>
					<CardContent>
						{activeMode === "signin" ? (
							<SignInForm
								idPrefix="login-page"
								submitLabel="Continue"
								pendingLabel="Signing in..."
								submitClassName="h-10 mt-2"
								onSuccess={handleSignInSuccess}
							/>
						) : (
							<SignUpForm
								idPrefix="register-page"
								submitClassName="h-10 mt-2"
							/>
						)}
					</CardContent>
				</Card>

				<div className="text-center">
					<Link
						to="/"
						className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
					>
						<ArrowLeft className="h-3.5 w-3.5" />
						Return to Storefront
					</Link>
				</div>
			</div>
		</div>
	);
}
