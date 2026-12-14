# Working together: staging credentials

Names only. Never put a value in the repo, a PR, a log or a chat.

| Keychain item (macOS) | What it's for |
|---|---|
| `aph-staging-emdash-token` | Schema token: scripts in `schema/` (`schema:read`, `schema:write`). Passed as `EMDASH_TOKEN` |
| `aph-staging-emdash-media-token` | Media token: `import/transform.ts`, `import/pages.ts`, `import/hosts.ts` and `schema/2026-12-12-create-topics-taxonomy.sh` (`content:read`, `content:write`, `schema:read`, `media:read`, `media:write`). Passed as `EMDASH_TOKEN` |
| `aph-staging-access-id` | Cloudflare Access service token ID. Sent in `EMDASH_HEADERS` as `CF-Access-Client-Id` |
| `aph-staging-access-secret` | Cloudflare Access service token secret. Sent in `EMDASH_HEADERS` as `CF-Access-Client-Secret` |
| `aph-form-webhook-secret` | `FORM_WEBHOOK_SECRET`: signs Propose a Topic submissions to the Topic Manager. A Worker secret on staging; locally, passed to `astro dev` in the environment with `CLOUDFLARE_INCLUDE_PROCESS_ENV=true` |
| `aph-cloudflare-d1-token` | Cloudflare API token for D1 (edit): scripts in `schema/` for tables the Worker owns (decision 0001, Dec 14 addendum) and Time Travel restore points. Passed as `CLOUDFLARE_API_TOKEN` |

Read them with `security find-generic-password -s <name> -w`, straight into the environment variable.
