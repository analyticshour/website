import { EmDashWorker } from "@emdash-cms/cloudflare/worker";
import { LINK_CHECK_CRON, runLinkCheck, type LinkCheckEnv } from "./utils/link-check";
import { retryPendingSubmissions, type FormEnv } from "./utils/topic-submissions";

export { EmDashRoom, EmDashRoomSite, PluginBridge } from "@emdash-cms/cloudflare/worker";

/**
 * EmDash's Worker, plus the Propose a Topic form's retries on the same cron
 * (wrangler.jsonc, every minute): undelivered submissions are sent again.
 * The monthly link check has a cron of its own (production only): its runs do
 * nothing else, so they can't hold up a scheduled episode.
 * Cron triggers don't run on previews.
 */
export default class SiteWorker extends EmDashWorker {
	scheduled(controller: ScheduledController): void | Promise<void> {
		if (controller.cron === LINK_CHECK_CRON) {
			this.ctx.waitUntil(runLinkCheck(this.env as unknown as LinkCheckEnv));
			return;
		}
		this.ctx.waitUntil(retryPendingSubmissions(this.env as FormEnv));
		return super.scheduled(controller);
	}
}
