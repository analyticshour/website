// Bindings for the Propose a Topic form (wrangler.jsonc vars, plus the
// FORM_WEBHOOK_SECRET Worker secret). Not in worker-configuration.d.ts,
// which `wrangler types` regenerates.
declare namespace Cloudflare {
	interface Env {
		TOPIC_MANAGER_URL: string;
		FORM_WEBHOOK_TEST: string;
		TURNSTILE_SITE_KEY: string;
		TURNSTILE_SECRET_KEY: string;
		FORM_WEBHOOK_SECRET?: string;
	}
}
