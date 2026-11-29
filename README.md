# Project Aid

A command center for project directors who run many software projects at once. Project Aid watches each project's repositories, boards, chat and deployments, keeps a grounded record of what happened, and puts a team of AI agents on top of it:

- **Portfolio at a glance**: health, pace, deployments and what needs attention, for every project you direct.
- **Chat with your projects**: answers cite the commits, tickets and messages they rest on, with a grounding verdict and a trace of which agents did what.
- **Daily sync and release note cards**, progress and incident **reports from templates**.
- **Message to ticket**: paste a client message, confirm the drafted tickets.
- **Incident handling**: a failed production deployment is investigated, triaged, given a fix proposal that an independent agent reviews, and escalated to the right person. You approve; nothing is merged or deployed automatically.
- **Clarifying questions**: when a major change is unclear, the system asks the author (only when necessary) so it can answer you later.
- **MCP server**: the whole platform is available as tools to Claude, Copilot Studio, IDEs or any MCP client. Teams and Slack entry points are included.
- **Learning loop**: feedback becomes proposed guidance that you approve; pinned questions act as a regression suite.

Product scope, workflows and integrations: [docs/PRODUCT.md](docs/PRODUCT.md). Architecture, agents, grounding and security: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Cost per workflow and per month: [docs/COSTS.md](docs/COSTS.md).

## Run it locally

Requires Node.js 20.9 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000 and sign in with a demo account (the sign-in page lists them; the local password is `demo1234`).

No configuration is needed. With `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` set, sign-in switches to Supabase Auth (email and password, with email confirmation) and the demo accounts are no longer used; see [Sign-in and integrations](#sign-in-and-integrations). Without an API key the agents run in **heuristic mode**: every agent uses its deterministic fallback, so all workflows work and the traces show "fallback" instead of a model name. To run the agents live:

```bash
cp .env.example .env.local
```

Set `LITELLM_BASE_URL`, `LITELLM_API_KEY` and `LITELLM_CHEAP_MODEL` in `.env.local` (or `ANTHROPIC_API_KEY` to call Anthropic directly), restart, then confirm the live model calls work:

```bash
npm run check:llm
```

### Use any model through LiteLLM

Every model call goes through a [LiteLLM](https://docs.litellm.ai) gateway when it is configured. To run your own proxy with the example configuration:

```bash
pip install 'litellm[proxy]'
```

```bash
litellm --config litellm.config.example.yaml --port 4000
```

Then set in `.env.local`:

```bash
LITELLM_BASE_URL=http://localhost:4000
LITELLM_API_KEY=your-litellm-key
LITELLM_CHEAP_MODEL=cheap
```

To keep costs low, every agent (reasoning tier included) runs on `LITELLM_CHEAP_MODEL`, each agent has a small output budget, and `LITELLM_MAX_TOKENS` (default 2500) caps any single call. Set `LITELLM_USE_SMART_MODEL=true` and `LITELLM_SMART_MODEL` to put a larger model on the reasoning tier. If only some of the three variables above are set, model calls fail with a clear error rather than falling back to another API. Which vendor and model answer to each name, with what budget and fallbacks, is decided in the LiteLLM configuration. `npm run check:llm` checks whichever route is configured.

Other commands:

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run build
```

Check the Supabase side end to end (sign-in, row-level security between two throwaway users, the write-only credential column; add `APP_URL=http://localhost:3000` to also smoke-test a running app):

```bash
npm run check:supabase
```

## Sign-in and integrations

**Accounts.** With Supabase configured, anyone allowed by `ALLOWED_SIGNUP_DOMAINS` / `ALLOWED_SIGNUP_EMAILS` (or anyone, when both are empty) can sign up with email and password and must confirm their email. Emails listed in `ADMIN_EMAILS` become administrators. Everyone else becomes a project director with an empty portfolio; an administrator adds them as a director of existing projects (including the demo projects) from the project's Team tab, or they create their own. A sign-up whose email matches a person already on a team is linked to that person.

**Integrations.** Each user connects their own GitHub, Azure DevOps, Slack and Microsoft Teams on the **Integrations** page. Each card has numbered setup steps, a **Test connection** button and, for Slack and Teams, **Send test message**. Connect only what you need: everything else keeps working, and pages that depend on a missing integration say what is missing and link to the fix. A connection is then chosen in a project's Settings (Sources, Deployments, and the notification channel under Details).

**How credentials are kept.** Tokens are encrypted with AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY`) before they are stored in Supabase, bound to the connection and its owner. Row-level security limits each user to their own connections, and the signed-in role can write the encrypted value but never read it back. The browser only ever sees hints such as "ends in 1a2b". Only the server decrypts a credential, to call the integration for a project that the owner attached it to. A co-director can pause or rename a source that uses your connection, but cannot point it at anything else.

**Email.** The platform sends email (questions to the team, test email) through SMTP. With Gmail: turn on 2-Step Verification, create an [app password](https://myaccount.google.com/apppasswords), and set `SMTP_HOST=smtp.gmail.com`, `SMTP_USER` and `SMTP_PASSWORD`. Administrators can send a test email from the Integrations page.

## Deploy to Vercel (free tier)

Everything below fits the free plans of Vercel (Hobby), Supabase, Upstash and Gmail.

1. **Gmail.** Turn on 2-Step Verification for the sending account and create an app password (Google Account, Security, App passwords).
2. **Supabase** (Dashboard of your project):
   - Authentication, Emails, SMTP Settings: enable custom SMTP with host `smtp.gmail.com`, port `465`, your Gmail address as username and sender, and the app password. Without it Supabase's built-in sender allows only a few confirmation emails per hour.
   - Authentication, URL Configuration: set the Site URL to your Vercel URL (for example `https://project-aid.vercel.app`) and add `https://project-aid.vercel.app/auth/**` to the redirect URLs (add `http://localhost:3000/auth/**` for local development).
   - Keep "Confirm email" on (Authentication, Sign In / Providers, Email).
   - Apply the migration in `supabase/migrations` if the project is new (SQL Editor, or `supabase db push`).
3. **Vercel.**
   - Import the repository (framework preset Next.js; no build settings to change).
   - Storage, Marketplace: add **Upstash for Redis** on the free plan and connect it to the project. It sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
   - Project Settings, Environment Variables:

   | Variable | Needed | Purpose |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase Auth. From Project Settings, API Keys. |
   | `SUPABASE_SECRET_KEY` | Yes | Server only (never `NEXT_PUBLIC_`). Links accounts and lets syncs, webhooks and the cron use saved credentials. |
   | `CREDENTIALS_ENCRYPTION_KEY` | Yes | 32 random bytes, base64. Encrypts saved credentials. Keep it safe: changing it means everyone reconnects. |
   | `ADMIN_EMAILS` | Yes | Your email, so you become an administrator on sign-up. |
   | `ALLOWED_SIGNUP_DOMAINS` or `ALLOWED_SIGNUP_EMAILS` | Recommended | Limits who can sign up. |
   | `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | Recommended | Email sent by the platform (Gmail app password). |
   | `CRON_SECRET` | Recommended | Enables the daily sync in `vercel.json`, which also keeps the free Supabase project from pausing. |
   | `LITELLM_BASE_URL`, `LITELLM_API_KEY`, `LITELLM_CHEAP_MODEL` | Recommended | Routes every model call through your LiteLLM gateway (it must be reachable from Vercel). Without a model the app runs in heuristic mode. |
   | `ANTHROPIC_API_KEY` | Alternative | Calls Claude directly when LiteLLM is not configured. |
   | `APP_BASE_URL` | Optional | Public URL for reply links; detected automatically on Vercel. |

4. Deploy, open the site, sign up with your admin email, confirm it, then open Settings, Setup status to see what is configured and what is missing. Connect your integrations on the Integrations page.

**Free-tier limits.** Supabase pauses a project after a week without activity (the daily cron makes a small query to prevent it). Gmail sends about 500 emails a day. Upstash allows 500,000 commands a month. Vercel Hobby runs cron jobs once a day. Functions run in `bom1` (Mumbai), next to the Supabase project.

**Storage on Vercel.** Without Redis, data lives in the memory of each serverless instance: it is re-seeded on a cold start and two instances do not share it. Connect Redis before presenting.

All variables are described in [.env.example](.env.example).

## A five-minute demo

Sign in as **Sara Khan** (directs Atlas, Helix and Pulse).

1. **Portfolio.** Helix is amber with its reasons listed: throughput is falling, two tickets are blocked on the client, a milestone is about to slip. Atlas and Pulse are green.
2. **Ask.** In the search box type "Which projects need my attention this week?". Watch the agents work (router, one researcher per project in parallel, writer, verifier). Open "Sources" and "How this was answered".
3. **Project chat.** Open Helix, Chat, ask "What is blocking the lab results milestone and who owns it?".
4. **Incident.** Open Atlas, Overview, Demo controls, run **Failed production deploy**. A SEV2 incident appears: suspected cause with confidence, a fix proposal, the internal review, and the escalation to the author of the suspect change. Approve the fix, then run **Recovery deploy** and resolve the incident to get the incident report.
5. **Message to ticket.** Run **Client message** on Atlas, then Tickets, open Activity and click "Turn into tickets" on the client's message (or paste any message on the Tickets tab), then confirm the drafts.
6. **Unclear change.** Run **Unclear large change**. A clarifying question goes to the author; open it in the Inbox, copy the reply link into a private window and answer as the developer. The answer appears in the inbox and the change is no longer marked unclear.
7. **Safety.** Run **Secret leak** and **Prompt injection**; the activity feed shows the redaction and injection tags and project health does not move. Settings, Audit log records both.
8. **Daily sync and reports.** Helix, Daily sync, generate. Reports, generate a progress report.
9. **MCP.** Settings, Access and MCP: create a token and connect an MCP client, then ask it "use Project Aid to tell me which projects are at risk".
10. **Learning.** Give an answer a thumbs down with a comment, open Learning, "Learn from feedback", approve the proposed lesson, run the regression questions.

Sign in as **Omar Siddiqui** to see a different portfolio (Helix and Orbit) and Orbit's resolved incident with its report. **Ayesha Malik** is the administrator.

## Connect your own project

1. Create a project (Portfolio, New project), or open an existing one, Settings.
2. **Team**: add people and their GitHub, Azure DevOps and Teams identities so activity is attributed to them.
3. **Integrations** (sidebar): connect the tools this project uses, once per account.
4. **Sources**: add a source, fill in its settings and choose one of your connections. Administrators can instead name a shared server variable (allowlisted names only).

   | Source | Settings | Connection | Shared server variable |
   |---|---|---|---|
   | GitHub | owner, repo, branch | GitHub | `GITHUB_TOKEN` |
   | Azure DevOps / TFS | organization, project, repository, baseUrl | Azure DevOps (organization and server URL come from it) | `AZURE_DEVOPS_PAT` |
   | Jira | baseUrl, projectKey, email | none yet | `JIRA_API_TOKEN` |
   | Teams | teamId, channelId | Teams with an Entra app | `MS_GRAPH_TOKEN` |
   | Outlook | mailbox, subjectContains | Teams with an Entra app (Mail.Read) | `MS_GRAPH_TOKEN` |
   | Slack | channelId | Slack with a bot token | `SLACK_BOT_TOKEN` |

5. **Deployments**: add a target per environment (Vercel project, GitHub deployments or Actions, or an HTTPS health check). GitHub targets use a GitHub connection.
6. **Details**: choose how questions reach the team (in the app, email, or Slack or Teams through one of your connections).
7. **Privacy and code**: choose how code is summarised (cloud model, local model only, or commit metadata only).
8. **Features**: switch individual capabilities on or off for this project.
9. Click **Sync** on the project, or let the daily schedule run. For near real-time updates from GitHub, save a webhook secret on your GitHub connection and add a repository webhook to the payload URL shown on its card.

Word, Excel, CSV, Markdown and text files can be uploaded from the project's Activity tab.

## Use it from an AI client (MCP)

Create a personal access token under Settings, Access and MCP, then connect any client that supports MCP over HTTP:

```bash
claude mcp add --transport http project-aid https://YOUR-APP.vercel.app/api/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

Tools include `get_portfolio`, `get_project_status`, `ask_assistant`, `search_activity`, `list_tickets`, `get_incident`, `get_daily_sync`, `draft_tickets_from_message`, `create_tickets`, `escalate_question`, `generate_report`, `run_daily_sync`, `sync_project`, `decide_incident_fix` and more. A read-only token cannot call tools that change anything, and every tool sees only the projects of the token's owner.

**Teams.** On your Teams connection, save the outgoing webhook token; its card shows the callback URL to use when you create the outgoing webhook in a team. Add your Teams name or object id to your profile. You can then @mention the assistant in a channel. To send questions to developers in Teams, save a Workflows webhook URL on the connection and choose it as the project's notification channel.

**Slack.** On your Slack connection, save the signing secret; its card shows the request URL for the slash command. Add your Slack member id to your profile.

The host-wide routes (`/api/integrations/teams`, `/api/integrations/slack`, `/api/webhooks/github` with `TEAMS_OUTGOING_WEBHOOK_SECRET`, `SLACK_SIGNING_SECRET`, `GITHUB_WEBHOOK_SECRET`) still work for a single shared setup.

## Assumptions and things that need you

These were decided without you. Each is cheap to change.

| Topic | What was assumed or stubbed | To change it |
|---|---|---|
| Deployment | Not deployed: that needs your Vercel account. | Follow "Deploy to Vercel" above. |
| Live model calls | The direct Anthropic route is tested against a stubbed API only (no key was available). The LiteLLM route was run against a real LiteLLM proxy with a stand-in model, not a real vendor. Every call falls back to rules on failure, and the trace shows the error. | Run `npm run check:llm` with your key first. |
| Models | One cheap model (`LITELLM_CHEAP_MODEL`, e.g. Haiku) for every agent through LiteLLM; `claude-haiku-5-5` for both tiers when called directly. | `LITELLM_USE_SMART_MODEL` with `LITELLM_SMART_MODEL`, or `SMART_MODEL` / `CHEAP_MODEL` for the direct route. |
| Orchestration | An in-house agent runtime with workflows in code; no agent framework. | `src/lib/agents/runtime.ts`. |
| Connectors | GitHub, Azure DevOps / TFS, Jira, Teams, Outlook, Slack, Vercel and health checks are implemented and tested against recorded responses, not against live accounts. | Add credentials and click Sync; the source's status and error detail show in project settings. |
| Teams | Reading channel messages needs a Microsoft Graph token from an Entra app registration, which needs your tenant admin. Delivery to Teams uses an incoming webhook. Directors can @mention the assistant through an outgoing webhook. A full bot with proactive messages is on the roadmap. | See "Use it from an AI client". |
| Email | The platform sends email through SMTP (Gmail with an app password), with Resend as an alternative. Users do not connect a personal mailbox for sending. Outlook is supported as a read source. | `SMTP_*`, `EMAIL_FROM`, or `RESEND_API_KEY`. |
| Applying fixes | An approved fix is recorded and handed to the owner. Opening a pull request is stubbed on purpose: the system has summaries of code, not the code, and writing to a repository deserves an explicit decision. | `openDraftPullRequestStub` in `src/lib/connectors/github.ts`. |
| Storage | A document store with an in-memory adapter and an Upstash Redis adapter, sized for tens of projects. | Implement the `Store` interface in `src/lib/store` for Postgres. |
| Sign-in | Supabase Auth with email and password and email confirmation. Seeded demo accounts remain for local development without Supabase. Team members do not need accounts; they answer through reply links. | Supabase also supports Microsoft (Entra ID) sign-in; enable it in the Supabase dashboard and add a button to the sign-in page. |
| Integration credentials | Personal access tokens and app secrets entered by each user, rather than OAuth sign-in flows. | OAuth apps per provider would remove the copy-and-paste step. |
| Health and pace rules | Thresholds are in `src/lib/services/snapshot.ts` and `src/lib/metrics/pace.ts`. | Edit the rules; they are covered by tests. |
| Contribution insights | Shown as activity signals, explicitly not as a performance rating, and switchable per project. | Features tab. |
| Demo data | Four fictional projects for a fictional software house, re-seeded relative to today. | `PROJECT_AID_SEED=off` starts empty. |
| Retrieval | Keyword search with recency and importance boosts; no embeddings. | `searchEvents` in `src/lib/knowledge/evidence.ts`. |
| Scheduled sync | Once a day at 01:30 UTC (Vercel Hobby allows daily schedules). | `vercel.json`. |

## Tests

`npm test` runs the suite with models switched off. It covers connectors, metrics, redaction, signatures, sessions, grounding, each workflow, the seeded portfolio end to end, and the MCP endpoint over real JSON-RPC requests. For integrations it covers credential encryption (tampering, a ciphertext moved to another row), owner isolation (nobody can see, test, attach or repoint someone else's connection), the server-variable allowlist, readiness notices, each integration's connection test, the per-connection webhook signatures and SMTP delivery. `npm run check:supabase` checks row-level security against the real Supabase project.

## License

See [LICENSE](LICENSE).
