import { pixelBasedPreset, type TailwindConfig } from "react-email";

export const nocturaEmailTailwindConfig = {
	presets: [pixelBasedPreset],
	theme: {
		extend: {
			colors: {
				brand: {
					canvas: "#F4F4F5",
					surface: "#FFFFFF",
					ink: "#121212",
					body: "#27272A",
					muted: "#52525B",
					border: "#E4E4E7",
					subtle: "#F4F4F5",
				},
				status: {
					"success-bg": "#ECFDF5",
					"success-fg": "#065F46",
					"success-border": "#A7F3D0",
					"warning-bg": "#FFFBEB",
					"warning-fg": "#92400E",
					"warning-border": "#FDE68A",
					"danger-bg": "#FEF2F2",
					"danger-fg": "#991B1B",
					"danger-border": "#FECACA",
					"neutral-bg": "#F4F4F5",
					"neutral-fg": "#18181B",
					"neutral-border": "#D4D4D8",
				},
			},
			fontFamily: {
				sans: [
					'"Plus Jakarta Sans"',
					'"DM Sans"',
					'"Helvetica Neue"',
					"Arial",
					"sans-serif",
				],
				mono: [
					'"IBM Plex Mono"',
					"ui-monospace",
					"SFMono-Regular",
					"Menlo",
					"monospace",
				],
			},
		},
	},
} satisfies TailwindConfig;
