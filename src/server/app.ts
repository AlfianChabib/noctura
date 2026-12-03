import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { auth } from "@/lib/auth";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { createAuthRateLimitMiddleware } from "./middleware/rate-limit";
import {
	createApiSecurityHeadersMiddleware,
	evaluateCorsOrigin,
	resolveAllowedCorsOrigins,
} from "./middleware/security-headers";
import { timingMiddleware } from "./middleware/timing";
import { addressesRoute } from "./routes/addresses";
import { adminOrdersRoute } from "./routes/admin-orders";
import { adminPrivacyRoute } from "./routes/admin-privacy";
import { adminUsersRoute } from "./routes/admin-users";
import { authGuardRoute } from "./routes/auth-guard";
import { cartRoute } from "./routes/cart";
import { catalogRoute } from "./routes/catalog";
import { checkoutRoute } from "./routes/checkout";
import { emailWebhooksRoute } from "./routes/email-webhooks";
import { healthRoute } from "./routes/health";
import { inventoryRoute } from "./routes/inventory";
import { mediaRoute } from "./routes/media";
import { ordersRoute } from "./routes/orders";
import { paymentsRoute } from "./routes/payments";
import { privacyRoute } from "./routes/privacy";
import { refundsRoute } from "./routes/refunds";
import { returnsRoute } from "./routes/returns";
import { shippingRoute } from "./routes/shipping";
import { trackingRoute } from "./routes/tracking";
import { voucherRoute } from "./routes/vouchers";
import { webhooksRoute } from "./routes/webhooks";
import { wishlistRoute } from "./routes/wishlist";

export const app = new Hono().basePath("/api");

app.use("*", logger());
app.use("*", timingMiddleware());
app.use("*", createApiSecurityHeadersMiddleware());
app.use(
	"*",
	cors({
		origin: (origin) => evaluateCorsOrigin(origin, resolveAllowedCorsOrigins()),
		credentials: true,
		allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		allowHeaders: [
			"Content-Type",
			"Authorization",
			"X-Requested-With",
			"Idempotency-Key",
		],
	}),
);

app.onError(errorHandler);
app.notFound(notFoundHandler);

app.use("/auth/*", createAuthRateLimitMiddleware());
app.on(["GET", "POST"], "/auth/*", (c) => auth.handler(c.req.raw));

const routes = app
	.route("/health", healthRoute)
	.route("/auth-guard", authGuardRoute)
	.route("/media", mediaRoute)
	.route("/addresses", addressesRoute)
	.route("/wishlist", wishlistRoute)
	.route("/cart", cartRoute)
	.route("/shipping", shippingRoute)
	.route("/vouchers", voucherRoute)
	.route("/checkout", checkoutRoute)
	.route("/orders", ordersRoute)
	.route("/webhooks/resend", emailWebhooksRoute)
	.route("/webhooks", webhooksRoute)
	.route("/", paymentsRoute)
	.route("/", trackingRoute)
	.route("/", returnsRoute)
	.route("/", refundsRoute)
	.route("/", privacyRoute)
	.route("/", adminPrivacyRoute)
	.route("/", catalogRoute)
	.route("/admin/inventory", inventoryRoute)
	.route("/admin/orders", adminOrdersRoute)
	.route("/admin/users", adminUsersRoute);

export type AppType = typeof routes;
export default app;
