import { AlertTriangle, LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { useStopImpersonatingMutation } from "@/lib/queries/admin-users";
import { toastActions } from "@/store/toast.store";

export interface ImpersonationBannerViewProps {
	userName: string;
	userEmail: string;
	impersonatedBy: string;
	isPending: boolean;
	onStopImpersonation: () => void;
}

export function ImpersonationBannerView({
	userName,
	userEmail,
	impersonatedBy,
	isPending,
	onStopImpersonation,
}: ImpersonationBannerViewProps) {
	return (
		<div
			role="alert"
			data-testid="impersonation-warning-banner"
			className="sticky top-0 z-50 w-full border-b-2 border-amber-600 bg-amber-300 text-amber-950 dark:bg-amber-400 dark:text-amber-950 print:hidden"
		>
			<div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
				<div className="flex items-start sm:items-center gap-2.5 text-xs">
					<AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 sm:mt-0 text-amber-950" />
					<div className="space-y-0.5 sm:space-y-0">
						<span className="font-mono font-bold uppercase tracking-wider mr-2">
							[IMPERSONATION SESSION ACTIVE]
						</span>
						<span>
							Anda sedang masuk sebagai{" "}
							<strong>
								{userName} ({userEmail})
							</strong>
							. Seluruh aktivitas diaudit oleh Admin ID:{" "}
							<code className="font-mono font-semibold">{impersonatedBy}</code>.
						</span>
					</div>
				</div>

				<Button
					type="button"
					size="sm"
					variant="outline"
					disabled={isPending}
					onClick={onStopImpersonation}
					className="h-8 px-3 text-xs font-mono uppercase tracking-wider border-amber-950 bg-amber-950 text-amber-50 hover:bg-amber-900 hover:text-white self-start sm:self-auto shrink-0"
				>
					<LogOut className="h-3.5 w-3.5" />
					<span>{isPending ? "Mengakhiri..." : "Akhiri Impersonasi"}</span>
				</Button>
			</div>
		</div>
	);
}

export function ImpersonationBanner() {
	const [mounted, setMounted] = useState(false);
	const { data: sessionData } = authClient.useSession();
	const stopMutation = useStopImpersonatingMutation();

	useEffect(() => {
		setMounted(true);
	}, []);

	if (!mounted) return null;

	const impersonatedBy = (
		sessionData?.session as { impersonatedBy?: string | null } | undefined
	)?.impersonatedBy;

	if (!impersonatedBy || !sessionData?.user) {
		return null;
	}

	const handleStop = async () => {
		try {
			await stopMutation.mutateAsync();
			toastActions.success(
				"Sesi Impersonasi Diakhiri",
				"Kembali ke sesi Super Admin.",
			);
			window.location.href = "/admin/users";
		} catch (err) {
			toastActions.error(
				"Gagal Mengakhiri Impersonasi",
				err instanceof Error ? err.message : "Terjadi kesalahan.",
			);
		}
	};

	return (
		<ImpersonationBannerView
			userName={sessionData.user.name || "User"}
			userEmail={sessionData.user.email}
			impersonatedBy={impersonatedBy}
			isPending={stopMutation.isPending}
			onStopImpersonation={() => void handleStop()}
		/>
	);
}
