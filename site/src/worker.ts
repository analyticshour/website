import { EmDashWorker } from "@emdash-cms/cloudflare/worker";
import { retryPendingSubmissions, type FormEnv } from "./utils/topic-submissions";

export { EmDashRoom, EmDashRoomSite, PluginBridge } from "@emdash-cms/cloudflare/worker";

/**
 * EmDash's Worker, plus the Propose a Topic form's retries on the same cron
 * (wrangler.jsonc, every minute): undelivered submissions are sent again.
 * Cron triggers don't run on previews.
 */
export default class SiteWorker extends EmDashWorker {
	scheduled(controller: ScheduledController): void | Promise<void> {
		this.ctx.waitUntil(retryPendingSubmissions(this.env as FormEnv));
		return super.scheduled(controller);
	}
}
