import { ArrowRight } from "lucide-react";
import type * as React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { HERO_MEDIA } from "@/data/catalog";

interface HeroSectionProps {
	onExploreCollection: () => void;
	onOpenDesignSystem?: () => void;
	secondaryActionLabel?: string;
}

export const HeroSection: React.FC<HeroSectionProps> = ({
	onExploreCollection,
	onOpenDesignSystem,
	secondaryActionLabel = "Inspect Design System",
}) => {
	const [imgFailed, setImgFailed] = useState(false);

	return (
		<section
			aria-label="Autumn Winter Campaign"
			className="relative w-full overflow-hidden border-b border-border bg-neutral-900"
		>
			<div className="relative mx-auto min-h-125 sm:min-h-145 lg:h-170 w-full max-w-360">
				{!imgFailed ? (
					<img
						src={HERO_MEDIA.image}
						srcSet={HERO_MEDIA.srcSet}
						sizes="(max-width: 1440px) 100vw, 1440px"
						width={HERO_MEDIA.width}
						height={HERO_MEDIA.height}
						alt={HERO_MEDIA.alt}
						loading="eager"
						decoding="sync"
						fetchPriority="high"
						referrerPolicy="no-referrer"
						onError={() => setImgFailed(true)}
						className="absolute inset-0 h-full w-full object-cover object-center"
					/>
				) : (
					<div className="absolute inset-0 bg-linear-to-br from-neutral-900 via-neutral-800 to-neutral-950" />
				)}

				{/* Measured directional scrim ensuring WCAG AA contrast over concrete gallery backdrop */}
				<div
					aria-hidden="true"
					className="absolute inset-0 bg-linear-to-r from-black/72 via-black/38 to-black/10"
				/>

				<div className="relative z-10 flex h-full min-h-125 sm:min-h-145 lg:min-h-170 flex-col justify-end px-4 pb-12 pt-24 sm:px-8 sm:pb-16 lg:justify-center lg:px-12 lg:py-0">
					<div className="max-w-lg space-y-6 text-white">
						<p className="text-xs font-medium tracking-[0.12em] uppercase text-white/80">
							Autumn / Winter 2026
						</p>

						<h1
							className="font-display text-4xl font-medium leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[54px]"
							style={{ textWrap: "balance" }}
						>
							Architectural Form in Boiled Wool
						</h1>

						<p className="max-w-md text-[15px] leading-relaxed text-white/85">
							Clean silhouettes tailored in pure RWS virgin wool, heavy ribbed
							cashmere, and crisp organic cotton poplin.
						</p>

						<div className="flex flex-wrap items-center gap-5 pt-2">
							<Button
								type="button"
								onClick={onExploreCollection}
								className="h-12 bg-white px-7 text-[13px] font-medium text-neutral-950 hover:bg-neutral-200"
							>
								<span>Explore Collection</span>
								<ArrowRight className="h-3.5 w-3.5 stroke-[1.75]" />
							</Button>

							{onOpenDesignSystem && (
								<button
									type="button"
									onClick={onOpenDesignSystem}
									className="inline-flex h-12 items-center whitespace-nowrap text-[13px] font-medium tracking-[0.03em] text-white/90 underline underline-offset-4 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white"
								>
									{secondaryActionLabel}
								</button>
							)}
						</div>
					</div>
				</div>
			</div>
		</section>
	);
};
