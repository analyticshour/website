// The forms' Worker secrets: FORM_WEBHOOK_SECRET (Propose a Topic) and
// STICKER_SLACK_WEBHOOK_URL (Request a Sticker's Slack message). The forms'
// vars are typed in worker-configuration.d.ts (`wrangler types
// --strict-vars=false`); secrets aren't in wrangler.jsonc, so they're declared here.
declare namespace Cloudflare {
	interface Env {
		FORM_WEBHOOK_SECRET?: string;
		STICKER_SLACK_WEBHOOK_URL?: string;
	}
}
