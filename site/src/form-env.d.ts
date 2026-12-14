// The Propose a Topic form's Worker secret. The form's vars are typed in
// worker-configuration.d.ts (`wrangler types --strict-vars=false`); secrets
// aren't in wrangler.jsonc, so they're declared here.
declare namespace Cloudflare {
	interface Env {
		FORM_WEBHOOK_SECRET?: string;
	}
}
