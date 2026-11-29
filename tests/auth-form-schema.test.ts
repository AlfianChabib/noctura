import assert from "node:assert/strict";
import test from "node:test";
import { validateSignInWithZod } from "@/components/auth/sign-in-form-config";
import { signInInputSchema } from "@/shared/schemas/auth";

test("signInInputSchema and validateSignInWithZod validate credentials cleanly", () => {
	const valid = signInInputSchema.safeParse({
		email: "  client@noctura.com ",
		password: "secret-password",
	});
	assert.equal(valid.success, true);
	if (valid.success) {
		assert.equal(valid.data.email, "client@noctura.com");
	}
	assert.equal(
		validateSignInWithZod({
			email: "client@noctura.com",
			password: "secret-password",
		}),
		undefined,
	);

	const invalid = validateSignInWithZod({
		email: "invalid-email",
		password: "",
	});
	assert.ok(invalid);
	assert.equal(invalid.fields.email, "Please enter a valid email address.");
	assert.equal(invalid.fields.password, "Password is required.");
});
