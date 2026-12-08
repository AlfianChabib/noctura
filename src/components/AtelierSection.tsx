import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ATELIER_MEDIA } from "@/data/catalog";

interface AtelierSectionProps {
	onOpenDesignSystem: () => void;
	ctaLabel?: string;
}

export const AtelierSection: React.FC<AtelierSectionProps> = ({
	onOpenDesignSystem,
	ctaLabel = "Browse All Garments",
}) => {
	const [imgFailed, setImgFailed] = useState(false);

	const eyebrowClassName =
		"text-xs font-medium tracking-[0.1em] uppercase text-muted-foreground";
	return (
		<section
			aria-label="Noctura Craftsmanship and Storefront Advantages"
			className="cv-auto-section border-t border-border bg-background"
		>
			<div className="mx-auto grid max-w-360 grid-cols-1 lg:grid-cols-12 items-stretch">
				<div className="lg:col-span-6 aspect-4/3 lg:aspect-auto bg-studio overflow-hidden">
					{!imgFailed ? (
						<img
							src={ATELIER_MEDIA.image}
							width={ATELIER_MEDIA.width}
							height={ATELIER_MEDIA.height}
							alt={ATELIER_MEDIA.alt}
							loading="lazy"
							decoding="async"
							referrerPolicy="no-referrer"
							onError={() => setImgFailed(true)}
							className="h-full min-h-85 w-full object-cover"
						/>
					) : (
						<div className="flex h-full min-h-85 items-center justify-center bg-secondary text-xs text-muted-foreground">
							Noctura Atelier Tailoring
						</div>
					)}
				</div>

				<div className="lg:col-span-6 flex flex-col justify-center px-4 py-14 sm:px-8 lg:px-16 lg:py-20">
					<div className="max-w-lg space-y-6">
						<p className={eyebrowClassName}>The Noctura Atelier</p>
						<h2
							className="font-display text-3xl font-medium leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[36px]"
							style={{ textWrap: "balance" }}
						>
							Architectural Tailoring &amp; Effortless Commerce
						</h2>
						<p className="text-[15px] leading-relaxed text-muted-foreground">
							Noctura pairs enduring wardrobe essentials—crafted from
							RWS-certified virgin wool, heavy ribbed cashmere, organic cotton
							poplin, and natural horn hardware—with a seamless online shopping
							experience featuring live stock accuracy, transparent shipping
							rates, protected Midtrans checkout, and end-to-end order tracking.
						</p>

						<div className="grid grid-cols-3 gap-6 border-y border-border py-5">
							<div>
								<p className="font-mono text-lg font-medium tabular-nums text-foreground">
									100%
								</p>
								<p className="mt-1 text-xs text-muted-foreground">
									Natural &amp; RWS Fabrics
								</p>
							</div>
							<div>
								<p className="font-mono text-lg font-medium tabular-nums text-foreground">
									Live
								</p>
								<p className="mt-1 text-xs text-muted-foreground">
									Stock &amp; Courier Quotes
								</p>
							</div>
							<div>
								<p className="font-mono text-lg font-medium tabular-nums text-foreground">
									7-Day
								</p>
								<p className="mt-1 text-xs text-muted-foreground">
									Returns &amp; AWB Tracking
								</p>
							</div>
						</div>

						<div className="pt-2">
							<Button
								type="button"
								variant="outline"
								onClick={onOpenDesignSystem}
								className="h-11"
							>
								<span>{ctaLabel}</span>
								<ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
							</Button>
						</div>
					</div>
				</div>
			</div>
		</section>
	);
};
