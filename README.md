# work

A hardened Docker sandbox for "light" agentic development and research tasks, powered by [pi](https://pi.dev). Fork and adapt for your own needs by updating `package.json` with extensions and skills, editing `config/` for policy, and adding OS dependencies to the `Dockerfile`. Merging to `main` pushes a new image to GHCR.

---

## Architecture overview

```mermaid
graph TB
    subgraph compose["Container deployment"]
        subgraph workc["work container (Node 24 LTS, uid 1001, no root/sudo)"]
            pi["Pi Web + session daemon + Pi<br/>(user: agent)"]
            ps["pi-sandbox: every Bash command runs in a<br/>bubblewrap jail: own netns, workspace-scoped writes,<br/>domain allowlist enforced by the sandbox broker"]
            perm["pi-permission-system: human-prompt gates on<br/>file tools + out-of-CWD access, secrets denied"]
        end
        searxng["SearXNG<br/>same network"]
        llama["llama-swap<br/>same network"]
        net["agent-net bridge<br/>172.28.0.0/24"]

        pi --> ps
        pi --> perm
        pi --- net
        searxng --- net
        llama --- net
    end

    browser(("browser")) -->|"Pi Web on host loopback"| pi

    ps -->|"allowlisted hosts only"| internet((Internet))
    pi -->|"model/API egress (not OS-sandboxed)"| internet
    searxng -->|own searches| internet
```

### Security layers

| Layer | Mechanism | Blocks |
|---|---|---|
| OS sandbox | `pi-sandbox` wraps every Bash tool call in `bubblewrap` (mount, PID, user, and network namespaces) | Writes outside CWD and `/scratch`; reads of masked credential paths; outbound connections outside the domain allowlist |
| Network | `config/sandbox.json` static domain allowlist (fail-closed) plus a pre-run command-text URL prompt | Direct sockets, DNS, and raw connections from sandboxed Bash; unlisted destinations |
| Tool policy | `pi-permission-system` allow/ask/deny with human prompts only (no model reviewer) | Out-of-CWD writes, unapproved `scheduler_task` changes, and native tool access to `.env*`, keys, credentials, or policy files |
| UI exposure | Pi Web published on host loopback only (`127.0.0.1:8504`) | Remote access to the agent UI |
| Container | uid/gid 1001, no root/sudo, `cap_drop: ALL`, `allowPrivilegeEscalation: false` | Privilege escalation and OS package installation |
| Runtime | Healthcheck probes `bwrap` sandbox creation plus Pi Web and `supercronic` liveness | Silent loss of the sandbox substrate on nodes that restrict user namespaces |

### Design & trust model

- **In-process sandboxing over external proxy infrastructure**: Network and filesystem policy for Bash is enforced per command by `pi-sandbox` (`bubblewrap` + policy broker) rather than a separate Squid/MITM container. The Pi process itself uses normal container egress for model calls and `pi-web-access` fetches (with SearXNG + SSRF guard).
- **Baked, re-rendered policies**: Policy JSONs live under `config/` and are copied into `/etc/work/policies/` (root-owned) at build time. The entrypoint re-renders runtime copies on startup and merges only two runtime env knobs (`PROXY_ALLOWLIST` and `SSRF_ALLOW_RANGES`). Both `pi-sandbox` and `pi-permission-system` write-protect the policy files and scheduler crontab.
- **Unprivileged nested sandboxing**: The container runs as uid `1001` with zero capabilities and `enableWeakerNestedSandbox: true` in `config/sandbox.json` so `bwrap` binds the container's `/proc` instead of attempting a privileged procfs remount. On Kubernetes, use a `Localhost` seccomp profile (`RuntimeDefault` + `unshare`, `clone`, `clone3`, `mount`, `umount2`, `pivot_root`, `chroot`, `setns`) and a `Localhost` AppArmor profile (containerd default with `userns,`, `mount,`, and `pivot_root,` instead of `deny mount,`).
- **Agent-owned credentials**: Any credentials mounted or injected into the container represent the agent's own identity rather than a human's.
- **Clean upstream patch**: The single local patch (`patches/pi-web-request-storm.patch`) is applied to a fresh upstream `@jmfederico/pi-web` checkout in a multi-stage Docker build rather than editing `node_modules` in place.

---

## Quick start

Prerequisites: Docker >= 24 and Docker Compose v2.

```bash
# Build locally (or pull ghcr.io/<owner>/work:main)
docker compose build

# Run against external SearXNG / llama-swap endpoints
SEARXNG_BASE_URL=https://search.example.com \
LLAMA_SWAP_URL=https://ai.example.com \
docker compose up

# Or run the self-contained local stack (SearXNG + llama-swap)
SEARXNG_BASE_URL=http://searxng:8080 \
LLAMA_SWAP_URL=http://llama-swap:8080 \
docker compose --profile llama-swap up
```

Open the Pi Web UI at **http://127.0.0.1:8504**.

- **Processes**: The container runs Pi Web (`pi-web-server` + `pi-web-sessiond`), `supercronic` for scheduled tasks, and Pi sessions as uid `1001`.
- **Persistence**: Compose bind-mounts `.pi/agent/sessions`, `.pi/web`, `.pi/scheduled`, and `/workspace` (matching PVC subpaths in Kubernetes); `/scratch` is memory-backed (`tmpfs` / `emptyDir: Memory`).
- **Git credentials**: Optional startup injection via `GIT_CREDENTIAL_*` env vars writes `/home/agent/.git-credentials` (`credential.helper=store`).
- **Health**: `docker compose ps` / Kubernetes liveness probes run `healthcheck`, which verifies `bwrap` sandbox creation, Pi Web (`/health` and port 8504), and `supercronic`.

---

## Further documentation

- [Design & network policy](docs/design.md) -- `pi-sandbox` network/filesystem flow, nested procfs mode, `pi-permission-system` review model, and residual trust
- [Configuration reference](docs/config-reference.md) -- environment variables and `config/*.json` / YAML files
- [Extensions & skills](docs/extensions.md) -- bundled and third-party Pi extensions, commands, and skills
- [Scheduler](extensions/scheduler/README.md) -- `/task` command, `scheduler_task` tool, and run history
- [Development guide](AGENTS.md) -- invariants, containment checks, and contributor guidelines