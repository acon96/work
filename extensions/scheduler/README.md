## Scheduler

The scheduler extension uses [supercronic](https://github.com/aptible/supercronic) to manage scheduled agent tasks. Scheduler state defaults to `/home/agent/.pi/scheduled` (intended for a dedicated persistent mount), including the crontab and execution history.

#### Creating scheduled tasks

**Simple tasks (via command):**
```bash
# Human-readable intervals (converted to cron)
/task schedule hourly-check "Check system status" 1h
/task schedule daily-report "Generate daily report" 1d
/task schedule frequent "Quick check" 5m

# Cron syntax for advanced scheduling
/task schedule nightly "Run backup" "0 2 * * *"  # 2 AM daily
/task schedule weekday "Weekday task" "0 9 * * 1-5"  # 9 AM Mon-Fri
```

**Advanced tasks (via `scheduler_task` tool):**

For tasks requiring prompt files, tool restrictions, skills, custom models, or ephemeral sessions, use the `scheduler_task` tool:

```javascript
// Task with prompt file
scheduler_task({
  action: "schedule",
  name: "daily-report",
  promptFile: "tasks/daily_report_prompt.md",
  interval: "1d"
})

// Task with restricted tools and custom model
scheduler_task({
  action: "schedule",
  name: "readonly-audit",
  prompt: "Audit the codebase for security issues",
  tools: ["read", "grep", "find", "ls"],
  model: "sonnet",
  interval: "12h"
})

// Task with skills and ephemeral session
scheduler_task({
  action: "schedule",
  name: "notification-check",
  promptFile: "tasks/check_and_notify.md",
  skills: ["notify"],
  ephemeralSession: true,
  interval: "1h"
})
```

**Prompt options:**
- **`prompt`**: Inline string (max 500 characters). Newlines are automatically converted to spaces.
- **`promptFile`**: Path to a file inside `/workspace` containing the prompt (workspace-relative or absolute under `/workspace`, resolved via `realpath`). Passed to pi via `@filename` syntax.
- **`tools`**: Array of allowed tool names (e.g., `["read", "grep", "find"]`)
- **`skills`**: Array of skill names (e.g., `["notify", "scheduled-tasks"]`). Skills are loaded from `~/.pi/agent/skills/`.
- **`model`**: Full `<provider>/<model>` identifier (e.g., `"llama-swap/qwen3.8-27b"`).
- **`ephemeralSession`**: Don't save session to disk (useful for recurring tasks that don't need history)

#### How it works

1. **Command:** Use `/task schedule` for simple tasks, or `scheduler_task` tool for advanced features
2. **Storage:** Task metadata stored as comments in `/home/agent/.pi/scheduled/scheduler.crontab`
3. **Execution:** Supercronic monitors the crontab and invokes a wrapper that runs `pi -p` with configured options at scheduled times
4. **Isolation:** Each task runs in an isolated agent session

#### Viewing and managing tasks

```bash
/task list                    # Show all tasks with schedules and options
/task delete hourly-check     # Remove a task
```

The crontab file can also be inspected directly at `/home/agent/.pi/scheduled/scheduler.crontab` for debugging.

#### Execution history and debugging

Each scheduled invocation is recorded under scheduler state:

```text
/home/agent/.pi/scheduled/history.jsonl
/home/agent/.pi/scheduled/<run-id>/metadata.json
/home/agent/.pi/scheduled/<run-id>/stdout.log
/home/agent/.pi/scheduled/<run-id>/stderr.log
```

The local **Scheduled runs** PI WEB panel shows run status, duration, exit code, a basic failure classification, and captured stdout/stderr. Select a run to inspect its logs. Scheduler output is ignored by git because agent output can contain workspace-derived or prompt-derived content.

The wrapper retains the most recent 200 run directories by default. Set `SCHEDULER_HISTORY_MAX_RUNS` to change that number, or set it to `0` to disable pruning. The JSONL index is append-only, so rows whose logs have been pruned can remain in the index.

After building the image, reload the PI WEB browser tab so it discovers the seeded `scheduler-history` local plugin. The entrypoint does not overwrite a user-managed copy in the persistent PI WEB directory. 