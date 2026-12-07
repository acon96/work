
## Configuration reference

### Environment variables

| Variable              | Default               | Description                                                                             |
|-----------------------|-----------------------|-----------------------------------------------------------------------------------------|
| `WORKSPACE_DIR`       | `./agent-workspace`   | Host path mounted as `/workspace`                                                       |
| `PI_WEB_PORT`         | `8504`                | Host port for the pi web UI, published by the `work` service on the host loopback          |
| `PI_WEB_BIND_ADDRESS` | `127.0.0.1`           | Host interface the UI port is published on; set to `0.0.0.0` to expose it on the LAN       |
| `PI_WEB_HOST`         | `0.0.0.0`             | Address pi-web binds **inside** the agent container; keep `0.0.0.0` so the published port can reach it |
| `SEARXNG_BASE_URL`    | `http://searxng:8080` | SearXNG endpoint for pi-web-access `web_search`; set to an external instance to skip the local one |
| `PROXY_ALLOWLIST`     | --                      | Comma-separated domains merged into the pi-sandbox baseline at startup (legacy name kept for continuity) |
| `SSRF_ALLOW_RANGES`   | --                      | Comma-separated CIDRs appended to the pi-web-access SSRF allow-ranges at startup (only needed for private-IP fetch targets) |
| `LLAMA_SWAP_URL`      | --                      | llama-swap URL for dynamic model discovery; set to the local service (`http://llama-swap:8080`) with `--profile llama-swap`, or an external URL |
| `PI_TITLE_MODEL`      | --                      | Optional `<provider>/<model>` used by the chat-titles extension to auto-name new sessions; when unset, sessions are not auto-titled |
| `PI_SANDBOX_CONFIG`   | `/home/agent/.pi/agent/sandbox.json` | Path the system-prompt extension reads to describe the active sandbox policy |
| `GIT_SECRET_DIR`      | `./secrets/git`       | Host directory mounted read-only at `/etc/secrets/git`                                  |
| `WIKI_SECRET_DIR`     | `./secrets/wiki`      | Host directory mounted read-only at `/etc/secrets/wiki`                                 |
| `GIT_CREDENTIAL_URLS` | —                     | Newline-separated full `.git-credentials` entries written at startup                      |
| `GIT_CREDENTIAL_PROTOCOL` | `https`          | Protocol used when assembling a single git credential entry                               |
| `GIT_CREDENTIAL_HOST` | —                     | Hostname for a single git HTTPS credential entry                                          |
| `GIT_CREDENTIAL_PATH` | —                     | Optional repo/path scope; enables `credential.useHttpPath=true`                           |
| `GIT_CREDENTIAL_USERNAME` | —                | Username for a single git HTTPS credential entry                                          |
| `GIT_CREDENTIAL_PASSWORD` | —                | Password or PAT for a single git HTTPS credential entry                                   |
| `ANTHROPIC_API_KEY`   | —                     | Anthropic API key                                                                       |
| `OPENAI_API_KEY`      | —                     | OpenAI API key                                                                          |

### config/sandbox.json

pi-sandbox policy (the `pi-sandbox` package by carderne, not the unrelated `@erichll/pi-sandbox`). Baked into the image at `~/.pi/agent/sandbox.json`, which is where this build of pi-sandbox reads its global config; there are no policy file mounts. The only runtime knob is the `PROXY_ALLOWLIST` env var (comma-separated domains) which the entrypoint appends to `network.allowedDomains` at startup (restart to apply). Base changes go in this file and ship with the image. The file is plain JSON because the entrypoint edits it with `jq`; unknown keys are ignored by pi-sandbox, so keep it explicit.

- `enableWeakerNestedSandbox: true` is what makes bubblewrap work inside an unprivileged container: each sandbox binds the container's existing `/proc` instead of remounting a fresh one. See "Running the sandbox nested".
- `filesystem.allowWrite: [".", "/scratch"]` scopes writes to the session's working directory plus `/scratch`. `.` is resolved per session against that session's CWD, so two sessions in different projects cannot write into each other.
- `filesystem.allowRead: ["/**"]` keeps the container readable for research; `denyRead` masks `~/.pi/agent/auth.json`, `~/.git-credentials`, and `~/.ssh` (`denyRead` wins over `allowRead`).
- `filesystem.denyWrite` protects the policy files themselves and the installed extension code. Every entry must already exist: bubblewrap needs a real mount point for a denied path, so denying a path that does not exist makes it create an empty stub file in the parent directory -- that is how the old build leaked a `.pi/extensions/pi-sandbox` stub into the workspace.
- `filesystem.denyMandatoryCwdFiles: false` stops pi-sandbox masking built-in dangerous filenames (`.gitconfig`, `.bashrc`, `.mcp.json`, ...) in the working directory, which would otherwise appear as zero-length char devices in the workspace tree.
- `network.allowedDomains` is the silent baseline (exact domains and `*.example.com` subdomain wildcards). pi-sandbox starts its runtime without a per-connection callback, so a destination outside the baseline is denied; the human prompt is a static scan of the command text for URLs. `strictAllowlist` is therefore irrelevant and kept only as documentation.
- Convenience features that would widen the sandbox are switched off: `sshProxy`, `allowUnauthenticatedSocksProxy`, `allowSSHAgentSocket`, `allowLocalBinding`, `allowAllUnixSockets`, `allowBrowserProcess`.

Sandboxed commands cannot write the effective config (it is in `denyWrite`), and `<cwd>/.pi/sandbox.json` -- pi-sandbox's project-level override -- is denied as well (`defaultProjectTrust` is set to `"prompt"` in `.pi/agent/settings.json`), so a session cannot relax its own policy from inside the sandbox or silently trust an untrusted repository's override.

### config/pi-permission-system-config.json

pi-permission-system policy. Baked into the image at `~/.pi/agent/extensions/pi-permission-system/config.json`; not configurable at runtime. No `authorizerChain` is configured, so every `ask` is an interactive human prompt in the session UI; no model-backed reviewer ever runs. `external_directory: "ask"` gates out-of-CWD writes, `scheduler_task: "ask"` gates creating or modifying scheduled tasks, `path` denies reads of `.env` files, keys, `~/.pi/agent/auth.json`, `~/.git-credentials`, and `~/.ssh/*`, and `path_write` protects the security configs and scheduler crontab from modification.

### config/web-search.json

pi-web-access policy. Baked into the image at `~/.pi/agent/web-search.json`. `webSearch.allowedProviders: ["searxng"]` pins search to the configured SearXNG endpoint (`SEARXNG_BASE_URL`) with no fallback to hosted search providers. `ssrf.allowRanges` exempts only the internal SearXNG container address (`172.28.0.10/32`, pinned in docker-compose.yml) from the SSRF guard, which otherwise blocks loopback and private targets for `fetch_content`. On Kubernetes with a public SearXNG endpoint no range is needed; if the endpoint resolves to a private address, pass it via the `SSRF_ALLOW_RANGES` env var (comma-separated CIDRs, appended at startup).

### config/searxng-settings.yml

SearXNG configuration file.  Defines enabled search engines, safe-search level, and server settings.  Mounted read-only into the searxng container.

### config/llama-swap.yml

llama-swap configuration file. Defines health check timeouts, log levels, server macros, and context-length shortcuts. Mounted read-only into the local llama-swap container when running with `--profile llama-swap`.

### config/agent.gitconfig

Default git configuration for the `agent` user.  Copied into the container at `/home/agent/.gitconfig`.  Git credential settings are applied at startup via the `GIT_CREDENTIAL_*` environment variables.
