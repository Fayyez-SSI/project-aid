# Project Aid

A command center for project directors who run many software projects at once. Project Aid watches each project's repositories, boards, chat and deployments, keeps a grounded record of what happened, and puts a team of AI agents on top of it:

- **Portfolio at a glance**: health, pace, deployments and what needs attention, for every project you direct.
- **Chat with your projects**: AI chatbot for your projects. Its answers cite the commits, tickets and messages they rest on, with a grounding verdict and a trace of which agents did what. (agentic)
- **Daily sync and release note cards**, progress and incident **reports from templates**.
- **Message to ticket**: paste a client message, confirm the drafted tickets.
- **Incident handling**: a failed production deployment is investigated, triaged, given a fix proposal that an independent agent reviews, and escalated to the right person. You approve; nothing is merged or deployed automatically. (agentic)
- **Clarifying questions**: when a major change is unclear, the system asks the author (only when necessary) so it can answer you later. (agentic/human-in-the-loop)
- **MCP server**: the whole platform is available as tools to Claude, Copilot Studio, IDEs or any MCP client. Teams and Slack entry points are included.
- **Agentic Runs Observability & Learning loop**: records all agentic runs as a viewing/searchable history. Feedback on runs becomes proposed guidance that you approve; pinned questions act as a regression suite.

### High-level Architecture

![architecture diagram](https://raw.githubusercontent.com/Fayyez-SSI/project-aid/main/docs/Architecture.png)

### Demo Profiles

| Name | Email | Role | Password |
|---|---|---|---|
| Sara Khan | sara.khan@ssi.example | Project director | admin123 |
| Omar Siddiqui | omar.siddiqui@ssi.example | Project director | admin123 |
| Ayesha Malik | admin@ssi.example | Administrator | admin123 |

### Documentation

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

Every model call goes through a [LiteLLM](https://docs.litellm.ai) gateway when it is configured. 

## Sign-in and integrations

**Accounts.** With Supabase configured, anyone allowed by `ALLOWED_SIGNUP_DOMAINS` / `ALLOWED_SIGNUP_EMAILS` (or anyone, when both are empty) can sign up with email and password and must confirm their email. Emails listed in `ADMIN_EMAILS` become administrators. Everyone else becomes a project director with an empty portfolio; an administrator adds them as a director of existing projects (including the demo projects) from the project's Team tab, or they create their own. A sign-up whose email matches a person already on a team is linked to that person.

**Integrations.** Each user connects their own GitHub, Azure DevOps, Slack and Microsoft Teams on the **Integrations** page. Each card has numbered setup steps, a **Test connection** button and, for Slack and Teams, **Send test message**. Connect only what you need: everything else keeps working, and pages that depend on a missing integration say what is missing and link to the fix. A connection is then chosen in a project's Settings (Sources, Deployments, and the notification channel under Details).

**How credentials are kept.** Tokens are encrypted with AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY`) before they are stored in Supabase, bound to the connection and its owner. Row-level security limits each user to their own connections, and the signed-in role can write the encrypted value but never read it back. The browser only ever sees hints such as "ends in 1a2b". Only the server decrypts a credential, to call the integration for a project that the owner attached it to. A co-director can pause or rename a source that uses your connection, but cannot point it at anything else.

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

## License

See [LICENSE](LICENSE).
