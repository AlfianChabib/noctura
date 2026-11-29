import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Lock } from "lucide-react";
import { SignInForm } from "@/components/auth/sign-in-form";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";

interface LoginSearchParams {
	redirect?: string;
}

export const Route = createFileRoute("/auth/login")({
	validateSearch: (search: Record<string, unknown>): LoginSearchParams => {
		return {
			redirect:
				typeof search.redirect === "string" ? search.redirect : undefined,
		};
	},
	component: LoginPage,
});

function LoginPage() {
	const { redirect: redirectUrl } = Route.useSearch();

	const handleSignInSuccess = () => {
		const target = redirectUrl || "/";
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
					<CardHeader className="space-y-1">
						<CardTitle className="text-lg font-semibold tracking-wide uppercase font-sans">
							Sign In
						</CardTitle>
						<CardDescription className="text-xs">
							Enter your credentials to access your account or staff operations.
						</CardDescription>
					</CardHeader>
					<CardContent>
						<SignInForm
							idPrefix="login-page"
							submitLabel="Continue"
							pendingLabel="Signing in..."
							submitClassName="h-10 mt-2"
							onSuccess={handleSignInSuccess}
						/>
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
