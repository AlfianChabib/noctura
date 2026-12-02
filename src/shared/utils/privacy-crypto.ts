import type { EncryptedPortabilityBundle } from "@/shared/schemas/privacy";

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BITS = 256;
const PASSPHRASE_ALPHABET =
	"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";

function getSubtleCrypto(): SubtleCrypto {
	const subtle = globalThis.crypto?.subtle;
	if (!subtle) {
		throw new Error(
			"Web Crypto API (crypto.subtle) tidak tersedia pada runtime ini.",
		);
	}
	return subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const slice = bytes.subarray(i, i + chunkSize);
		binary += String.fromCharCode(...slice);
	}
	return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array {
	const binary = atob(encoded);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		out[i] = binary.charCodeAt(i);
	}
	return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy.buffer;
}

async function deriveAesGcmKey(
	passphrase: string,
	salt: Uint8Array,
	iterations: number,
	usage: KeyUsage[],
): Promise<CryptoKey> {
	const subtle = getSubtleCrypto();
	const encoder = new TextEncoder();
	const keyMaterial = await subtle.importKey(
		"raw",
		toArrayBuffer(encoder.encode(passphrase)),
		"PBKDF2",
		false,
		["deriveKey"],
	);

	return subtle.deriveKey(
		{
			name: "PBKDF2",
			salt: toArrayBuffer(salt),
			iterations,
			hash: "SHA-256",
		},
		keyMaterial,
		{ name: "AES-GCM", length: KEY_BITS },
		false,
		usage,
	);
}

/**
 * Generates an unbiased high-entropy passphrase using `crypto.getRandomValues`.
 */
export function generateOneTimePassphrase(length = 24): string {
	const alphabetLen = PASSPHRASE_ALPHABET.length;
	const maxUnbiased = 256 - (256 % alphabetLen);
	const chars: string[] = [];
	const buf = new Uint8Array(length * 2);

	while (chars.length < length) {
		globalThis.crypto.getRandomValues(buf);
		for (const byte of buf) {
			if (byte < maxUnbiased) {
				chars.push(PASSPHRASE_ALPHABET[byte % alphabetLen]);
				if (chars.length === length) break;
			}
		}
	}

	return chars.join("");
}

/**
 * Encrypts a structured portability JSON payload with AES-256-GCM (PBKDF2-SHA256)
 * using the edge-compatible Web Crypto API.
 */
export async function encryptPortabilityPayload(
	payload: unknown,
	passphrase: string,
	options: { exportedAt: Date; subjectUserId: string },
): Promise<EncryptedPortabilityBundle> {
	if (passphrase.length < 8) {
		throw new Error("Passphrase enkripsi minimal 8 karakter.");
	}

	const subtle = getSubtleCrypto();
	const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const key = await deriveAesGcmKey(passphrase, salt, PBKDF2_ITERATIONS, [
		"encrypt",
	]);

	const plaintext = new TextEncoder().encode(JSON.stringify(payload));
	const encryptedBuffer = await subtle.encrypt(
		{
			name: "AES-GCM",
			iv: toArrayBuffer(iv),
		},
		key,
		toArrayBuffer(plaintext),
	);

	return {
		schemaVersion: "noctura.pdp.export.v1",
		algorithm: "AES-256-GCM",
		kdf: "PBKDF2-SHA256",
		iterations: PBKDF2_ITERATIONS,
		salt: bytesToBase64(salt),
		iv: bytesToBase64(iv),
		ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
		exportedAt: options.exportedAt.toISOString(),
		subjectUserId: options.subjectUserId,
	};
}

/**
 * Decrypts a portability bundle produced by `encryptPortabilityPayload`.
 */
export async function decryptPortabilityPayload<T = unknown>(
	bundle: EncryptedPortabilityBundle,
	passphrase: string,
): Promise<T> {
	if (bundle.algorithm !== "AES-256-GCM" || bundle.kdf !== "PBKDF2-SHA256") {
		throw new Error("Format enkripsi berkas portabilitas tidak didukung.");
	}

	const subtle = getSubtleCrypto();
	const salt = base64ToBytes(bundle.salt);
	const iv = base64ToBytes(bundle.iv);
	const ciphertext = base64ToBytes(bundle.ciphertext);
	const key = await deriveAesGcmKey(passphrase, salt, bundle.iterations, [
		"decrypt",
	]);

	const decryptedBuffer = await subtle.decrypt(
		{
			name: "AES-GCM",
			iv: toArrayBuffer(iv),
		},
		key,
		toArrayBuffer(ciphertext),
	);

	const json = new TextDecoder().decode(new Uint8Array(decryptedBuffer));
	return JSON.parse(json) as T;
}
