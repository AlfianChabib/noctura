import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ThemeToggleProps = {
	className?: string;
};

/**
 * Toggles the document root `.dark` class between light and dark themes.
 */
export function ThemeToggle({ className }: ThemeToggleProps) {
	const [isDark, setIsDark] = useState(false);

	useEffect(() => {
		setIsDark(document.documentElement.classList.contains("dark"));
	}, []);

	const toggleTheme = () => {
		setIsDark((prev) => {
			const next = !prev;
			document.documentElement.classList.toggle("dark", next);
			return next;
		});
	};

	return (
		<Button
			type="button"
			variant="ghost"
			size="icon"
			onClick={toggleTheme}
			aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
			className={cn("size-9 sm:size-10", className)}
		>
			{isDark ? (
				<Sun className="h-4 w-4 stroke-[1.5]" />
			) : (
				<Moon className="h-4 w-4 stroke-[1.5]" />
			)}
		</Button>
	);
}
