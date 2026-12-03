import { Link } from "@tanstack/react-router";
import { ArrowLeft, FileText, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { StorefrontShell } from "@/components/catalog/storefront-shell";
import { Badge } from "@/components/ui/badge";
import type { LegalDocumentSpec } from "@/data/legal-documents";

export interface LegalDocumentPageProps {
	document: LegalDocumentSpec;
}

export function LegalDocumentPage({ document }: LegalDocumentPageProps) {
	const [searchValue, setSearchValue] = useState("");
	const navigate = RouteNavigateFallback();

	const siblingLink =
		document.slug === "/privacy-policy"
			? {
					to: "/terms" as const,
					label: "Baca Syarat & Ketentuan Layanan",
				}
			: {
					to: "/privacy-policy" as const,
					label: "Baca Kebijakan Privasi (UU PDP)",
				};

	return (
		<StorefrontShell
			searchValue={searchValue}
			onSearchChange={setSearchValue}
			onSearchSubmit={navigate}
		>
			<article className="mx-auto max-w-4xl px-4 py-12 sm:px-8 sm:py-16 space-y-10">
				<header className="space-y-4 border-b border-border pb-8">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<Link
							to="/"
							className="inline-flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors"
						>
							<ArrowLeft className="h-3.5 w-3.5 stroke-[1.5]" />
							<span>Kembali ke Storefront</span>
						</Link>

						<Badge
							variant="outline"
							className="font-mono text-[10px] uppercase tracking-wider"
						>
							Versi {document.version}
						</Badge>
					</div>

					<p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
						{document.eyebrow}
					</p>

					<h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-foreground">
						{document.title}
					</h1>

					<p className="text-sm leading-relaxed text-muted-foreground max-w-3xl">
						{document.subtitle}
					</p>

					<dl className="grid gap-3 border border-border bg-secondary/25 p-4 text-xs sm:grid-cols-3">
						<div>
							<dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
								Versi Dokumen
							</dt>
							<dd className="mt-1 font-mono font-medium text-foreground">
								{document.version}
							</dd>
						</div>
						<div>
							<dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
								Tanggal Berlaku
							</dt>
							<dd className="mt-1 font-medium text-foreground">
								{document.effectiveDateLabel}
							</dd>
						</div>
						<div>
							<dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
								Landasan Regulasi
							</dt>
							<dd className="mt-1 font-medium text-foreground">
								{document.legalBasis}
							</dd>
						</div>
					</dl>
				</header>

				<nav
					aria-label="Daftar isi dokumen"
					className="border border-border bg-card p-5 space-y-2.5"
				>
					<p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
						Daftar Isi
					</p>
					<ul className="grid gap-2 sm:grid-cols-2 text-xs">
						{document.sections.map((section) => (
							<li key={section.id}>
								<a
									href={`#${section.id}`}
									className="text-foreground/85 hover:text-foreground hover:underline underline-offset-4"
								>
									{section.heading}
								</a>
							</li>
						))}
					</ul>
				</nav>

				<div className="space-y-8">
					{document.sections.map((section) => (
						<section
							key={section.id}
							id={section.id}
							className="scroll-mt-24 space-y-3 border-b border-border pb-7 last:border-b-0"
						>
							<h2 className="font-display text-lg sm:text-xl font-medium tracking-tight text-foreground">
								{section.heading}
							</h2>
							{section.paragraphs.map((paragraph) => (
								<p
									key={paragraph.slice(0, 48)}
									className="text-sm leading-relaxed text-foreground/85"
								>
									{paragraph}
								</p>
							))}
							{section.bullets && section.bullets.length > 0 && (
								<ul className="list-disc pl-5 space-y-2 text-sm leading-relaxed text-foreground/85">
									{section.bullets.map((bullet) => (
										<li key={bullet.slice(0, 48)}>{bullet}</li>
									))}
								</ul>
							)}
						</section>
					))}
				</div>

				<footer className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border border-border bg-secondary/20 p-5 text-xs">
					<div className="flex items-center gap-2 text-muted-foreground">
						<ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
						<span>
							Kelola persetujuan &amp; permohonan hak subjek data melalui{" "}
							<Link
								to="/privacy"
								className="font-medium text-foreground underline underline-offset-4"
							>
								Pusat Privasi Akun
							</Link>
							.
						</span>
					</div>

					<Link
						to={siblingLink.to}
						className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-foreground underline underline-offset-4 hover:opacity-80 shrink-0"
					>
						<FileText className="h-3.5 w-3.5" />
						<span>{siblingLink.label}</span>
					</Link>
				</footer>
			</article>
		</StorefrontShell>
	);
}

function RouteNavigateFallback() {
	return (query: string) => {
		const trimmed = query.trim();
		window.location.href = trimmed
			? `/products?search=${encodeURIComponent(trimmed)}`
			: "/products";
	};
}
