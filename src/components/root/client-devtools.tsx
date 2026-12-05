import { lazy, Suspense, useEffect, useState } from "react";

const LazyDevtools = import.meta.env.DEV
	? lazy(async () => {
			const [
				{ TanStackDevtools },
				{ TanStackRouterDevtoolsPanel },
				{ default: TanStackQueryDevtools },
			] = await Promise.all([
				import("@tanstack/react-devtools"),
				import("@tanstack/react-router-devtools"),
				import("@/integrations/tanstack-query/devtools"),
			]);

			return {
				default: function DevtoolsBundle() {
					return (
						<TanStackDevtools
							config={{
								position: "bottom-right",
							}}
							plugins={[
								{
									name: "Tanstack Router",
									render: <TanStackRouterDevtoolsPanel />,
								},
								TanStackQueryDevtools,
							]}
						/>
					);
				},
			};
		})
	: null;

export function ClientDevtools() {
	const [mounted, setMounted] = useState(false);

	useEffect(() => {
		setMounted(true);
	}, []);

	if (!import.meta.env.DEV || !LazyDevtools || !mounted) {
		return null;
	}

	return (
		<Suspense fallback={null}>
			<LazyDevtools />
		</Suspense>
	);
}
