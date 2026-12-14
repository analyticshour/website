import { EmDashWorker } from "@emdash-cms/cloudflare/worker";
import { runFormMaintenance, type FormEnv } from "./utils/topic-submissions";

export { EmDashRoom, EmDashRoomSite, PluginBridge } from "@emdash-cms/cloudflare/worker";

/**
 * EmDash's Worker, plus the Propose a Topic form's upkeep on the same cron
 * (wrangler.jsonc, every minute): retry undelivered submissions and delete
 * delivered ones past retention. Cron triggers don't run on previews.
 */
export default class SiteWorker extends EmDashWorker {
	scheduled(controller: ScheduledController): void | Promise<void> {
		this.ctx.waitUntil(runFormMaintenance(this.env as FormEnv));
		return super.scheduled(controller);
	}
}
