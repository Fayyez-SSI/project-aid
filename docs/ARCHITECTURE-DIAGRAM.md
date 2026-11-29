# Project Aid: architecture at a glance

```mermaid
flowchart LR
  subgraph USERS["Users and clients"]
    PD["Project director - browser"]
    DEV["Developer - no-login reply link"]
    MCPC["MCP client - Claude, Copilot, IDE"]
    CHATU["Teams and Slack"]
  end

  subgraph FE["Frontend - Next.js 16, React 19"]
    PAGES["Portfolio, Projects, Chat, Incidents, Inbox, Reports"]
    TRACE["Live agent trace and Runs page"]
  end

  subgraph BE["Backend - Next.js server on Vercel"]
    API["API routes: chat SSE, MCP, webhooks, cron"]
    ACT["Server actions"]
    SVC["Services: auth, access checks, audit"]
    WF["Workflows: ingest, ask, tickets, incident, clarify, daily sync, report, learn"]
  end

  subgraph AI["Agentic layer"]
    RT["Agent runtime: steps, traces, fallbacks"]
    AGENTS["21 role agents: router, researchers, composer, verifier, triager, fix proposer, fix reviewer and more"]
    TOOLS["Read-only tools: activity, tickets, deploys, incidents"]
    EVID["Evidence and grounding check"]
    LLMR["Model router"]
    FALL["Deterministic fallback"]
  end

  subgraph EXT["External services"]
    LITE["LiteLLM proxy"]
    HAIKU["Claude Haiku - LITELLM_CHEAP_MODEL"]
    SRC["GitHub, Azure DevOps, Jira, Slack, Teams, Outlook, Vercel"]
    MSG["Notifications: Teams, Slack, email"]
  end

  subgraph DATA["Data and storage"]
    STORE[("Document store: Upstash Redis or in-memory JSON")]
    SEED["Demo seed and event simulator"]
  end

  PD --> PAGES
  DEV --> ACT
  PAGES --> ACT
  PAGES -- "ask" --> API
  API -- "streamed steps" --> TRACE
  MCPC --> API
  CHATU --> API
  ACT --> SVC
  API --> SVC
  SVC --> WF
  WF --> RT
  RT --> AGENTS
  AGENTS --> TOOLS
  AGENTS --> EVID
  RT --> LLMR
  LLMR -- "chat completions" --> LITE
  LITE --> HAIKU
  LLMR -. "no key or error" .-> FALL
  WF --> SRC
  WF --> MSG
  SVC --> STORE
  RT -- "run traces" --> STORE
  SEED --> STORE
```

- **Users.** A project director works in the web app. Developers answer clarifying questions through a tokenised reply link without signing in. Any MCP client, plus Teams and Slack, can call the same capabilities through API routes.
- **Frontend and backend in one Next.js app.** Pages call server actions for commands. Chat questions go to `/api/chat`, which streams each agent step back over server-sent events, so you can watch the orchestration live. Every run is also saved and shown on the Runs page.
- **Services** authenticate the caller, check project access, validate input and write the audit log, then hand off to **workflows** written in plain TypeScript (`src/lib/workflows`).
- **Agent runtime** (`src/lib/agents/runtime.ts`) runs 21 single-purpose agents. Workflows chain them, run them in parallel or in propose-and-review loops: for example router, then one researcher per project in parallel, then composer, then verifier. Researchers and the incident investigator call read-only tools. Answers are checked against cited evidence before they are shown.
- **Model access** goes through one router (`src/lib/llm/index.ts`). When `LITELLM_BASE_URL` is set, every call goes to the LiteLLM proxy as an OpenAI-compatible chat completion, and LiteLLM forwards it to Claude Haiku, configured with `LITELLM_CHEAP_MODEL`. If no model is configured or a call fails, the agent runs its deterministic fallback, and the trace records it.
- **Connectors** pull activity from GitHub, Azure DevOps, Jira, Slack, Teams, Outlook and deployment monitors. Messengers send questions to the team. Each one needs its own credential, set in an environment variable. With none configured, a seeded demo portfolio and an event simulator drive the product.
- **Storage** is a small document store: Upstash Redis on Vercel, or in memory with a JSON snapshot in `.data/` for local runs. Metrics and health are computed in code, never by a model.
