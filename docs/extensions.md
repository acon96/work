# pi.dev extensions

### Local extensions (bundled)

| Extension        | Directory                          | Purpose                                                                                                          |
|------------------|------------------------------------|-------------------------------------------------------------------------------------------------------------------|
| `system-prompt`  | `extensions/system-prompt/`        | Injects sandbox environment details (active pi-sandbox allowlist, permission gates) into the agent system prompt |
| `scheduler`      | `extensions/scheduler/`            | `/task` command and `scheduler_task` tool; manage scheduled tasks via supercronic (cron for containers); persists to crontab file |
| `todo`           | `extensions/todo/`                 | `todo` tool; persistent todo list (add / complete / delete / list)                                               |
| `llama-swap`     | `extensions/llama-swap/`           | Llama-swap dynamic model discovery; field mapping from llama-swap metadata to pi model config                    |
| `chat-titles`    | `extensions/chat-titles/`          | Auto-names new sessions from their first prompt using `PI_TITLE_MODEL` (disabled when unset)                      |

### Off-the-shelf extensions (loaded via `package.json` dependencies + `packages` in settings)

| Extension                        | Pinned Version | Purpose                                         |
|----------------------------------|----------------|-------------------------------------------------|
| `@earendil-works/pi-coding-agent` | `1.8.0`        | Pi Coding Agent core (SDK + runtime), pi 1.x    |
| `@jmfederico/pi-web`             | `1.202612.1`   | Web UI and session daemon (pi 1.x peers)        |
| `pi-sandbox`                       | `0.9.0`        | bubblewrap sandboxing of Bash: network + filesystem policy, nested-container mode (pi 1.x) |
| `@gotgenes/pi-permission-system` | `46.1.1`       | allow/ask/deny gates on tools and paths, human prompts only (pi 1.x) |
| `pi-web-access`                  | `0.48.0`       | `web_search`, `fetch_content`, `get_search_content`, `source_check`; SearXNG-first, built-in SSRF guard (pi 1.x) |

### Commands

Custom commands provided by local extensions:

| Command       | Extension         | Usage                                       | Description                                                    |
|---------------|-------------------|---------------------------------------------|----------------------------------------------------------------|
| `/task`       | `scheduler`       | `/task schedule <name> <prompt> [interval]` | Create a scheduled task (interval: 5m, 2h, 1d, or cron syntax) |
|               |                   | `/task list`                                | Show all scheduled tasks                                       |
|               |                   | `/task delete <name>`                       | Remove a scheduled task                                        |

### Skills

Skills are loaded from `skills/` (declared in `package.json` -> `pi.skills`) and copied into the container at `~/.pi/agent/skills/` for global discovery.

| Skill | Location | Purpose |
|---|---|---|
| `notify` | `skills/notify/` | Send push notifications via ntfy.sh for background-triggered events |
| `wiki-js` | `skills/wiki-js/` | Manage a Wiki.js instance through the `manage_wiki.py` unified CLI script |
| `pi-harness` | `skills/pi-harness/` | Reference map of pi.dev harness behavior, extension development, and SDK usage |