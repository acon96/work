
## Network policy in detail

### Sandbox network flow (pi-sandbox)

Every Bash tool invocation (and every `!` user-shell command) runs inside a bubblewrap sandbox with its own mount and network namespaces. The sandbox's only network exit is pi-sandbox's policy proxy, which evaluates each connection against `config/sandbox.json`:

1. A matching `deniedDomains` entry rejects the connection.
2. Otherwise a matching `allowedDomains` entry permits it silently.
3. Otherwise the connection is **denied**. pi-sandbox starts the runtime without a per-connection approval callback, so nothing can pause a live connection to ask a human.

The human-in-the-loop step happens *before* the command runs, and it is a static scan of the command text: pi-sandbox extracts `http(s)://host` URLs from the command and, if one is not in the baseline, prompts once ("allow this domain?") before executing, with "always allow" writing the domain into `~/.pi/agent/sandbox.json`. Read the limitation precisely:

- A host reached indirectly -- an HTTP redirect, a bare IP address, a remote address inside a config file or installer -- is invisible to that scan, so it never prompts, and the proxy simply drops the connection.
- A command that never names a URL never prompts, even if what it runs makes connections.

So the baseline is the actual policy and the prompt is a convenience for the common case. Design accordingly: put everything scheduled, headless, or high-frequency into `allowedDomains`, and treat an unlisted destination as unreachable. Changing the baseline is an explicit policy edit plus a restart.

Filesystem side of the same jail:

- **Writes** are confined to the session's current working directory and `/scratch`. Everything else is mounted read-only, so an outside write fails immediately with `Read-only file system` instead of prompting.
- **`/scratch`** is the stable scratch space (memory-backed volume). `$TMPDIR` is also writable but points at a directory created for the current command and removed when it exits, so cross-command state belongs in `/scratch`, not `/tmp` (which stays read-only).
- **Reads** are open across the container -- `/app`, `/etc`, `/usr`, the home directory -- because research needs them. `denyRead` masks `~/.pi/agent/auth.json`
- The policy files, the installed extension code, and pi-sandbox's project-level override (`<cwd>/.pi/sandbox.json`) are all in `denyWrite`, so a session cannot widen its own jail.

`allowedDomains` is the silent baseline; keep it to the hosts used by scheduled/headless tasks and high-frequency operations. Every allowlisted domain is a potential exfiltration endpoint, so keep the list narrow.

Pi's own web tools (`web_search`, `fetch_content`, ...) and native file tools run in the Pi process, outside this jail, and are governed by pi-web-access and pi-permission-system instead.

### Running the sandbox nested (procfs mode)

The sandbox runs inside the `work` container, and bubblewrap cannot mount a fresh procfs there: an unprivileged container refuses it, so every sandboxed command would die with `bwrap: Can't mount proc on /newroot/proc: Operation not permitted`. Giving bubblewrap privileges is not an option either -- bubblewrap 0.8 removed setuid support and aborts when a non-root process holds capabilities.

So `config/sandbox.json` sets `enableWeakerNestedSandbox: true`, Sandbox Runtime's documented nested-container mode, which binds the container's existing `/proc` into each sandbox instead of mounting a new one. The extension exposes the flag directly, so the sandbox extension needs no patching and no build-time workarounds (pi-sandbox 0.9.0 publishes a `peerOptional` range compatible with the pinned Pi package).

What weaker mode costs: sandboxed Bash can enumerate the container's process table and read `/proc/<pid>/cmdline` and `environ` of the Pi process (same uid). That is process metadata -- pi keeps provider credentials in `~/.pi/agent/auth.json`, which `filesystem.denyRead` masks from every sandboxed command. Keep it that way: do not put API keys in the container environment, because process environments are readable. Running the image on a bare host (no container nesting) needs no change; the same bind works, and removing the flag there would restore a fresh procfs mount.

### OOM victim preference

The image installs a wrapper at `/usr/bin/bwrap` and keeps the original binary at `/usr/bin/bwrap.real`. Before executing bubblewrap with unchanged arguments, the wrapper sets its own `/proc/self/oom_score_adj` to `1000`. Bubblewrap and its child commands inherit this preference, making sandboxed agent commands preferred OOM victims over Pi Web, the session daemon, and other container services without changing those services' scores. Setting the score is best-effort: if procfs disallows the write, sandbox creation still proceeds without an error message.

This is a victim-selection preference, not a memory limit or a guarantee that the container/pod survives. Cgroup group-OOM killing (`memory.oom.group=1`) or pod eviction can still terminate the whole workload.

### Human review of tool actions (pi-permission-system)

pi-permission-system is the second gate and the only reviewer in this stack is the human: no `authorizerChain` is configured, so no model-backed reviewer (`pi-permission-model-judge`, `pi-auto-review`) ever runs.

- `external_directory: "ask"` -- any read/write/edit or Bash path outside the session's CWD prompts in the session UI. This is what enforces per-workspace folder usage for Pi's native file tools, which the Bash sandbox does not cover.
- `path` deny block -- security config files are denied across all tools at once, symlink-safe.
- Bash command patterns -- `deny` on `sudo` and `rm -rf /` patterns; everything else allowed (the OS sandbox governs what those commands can actually reach).

### Residual trust

Because network and tool enforcement live in Pi extensions rather than infrastructure, their failure modes are:

- If pi-sandbox fails to load, Bash runs unsandboxed. Mitigations: the policy files are baked in and re-rendered read-only at startup, and the stack should be treated as unhealthy if the sandbox substrate is missing (the healthcheck probes bubblewrap directly).
- The Pi process itself (model calls, fetch tools, extensions) is not OS-sandboxed and has normal container egress.
- On Kubernetes, bwrap needs unprivileged user namespaces on the node: `seccompProfile.type: Unconfined` on the pod, `appArmorProfile.type: Unconfined` (or a bwrap AppArmor profile) on AppArmor-enforcing nodes, and `kernel.apparmor_restrict_unprivileged_userns=0` on the node itself. The container keeps no capabilities, no privilege escalation, and uid 1001; procfs inside each sandbox comes from `enableWeakerNestedSandbox` in `config/sandbox.json`. Weaker mode binds the container's `/proc` into sandboxes instead of mounting a fresh one, so sandboxed Bash can see the container's process table -- the outer container is the boundary that matters. The container healthcheck fails if sandboxing is broken.
- With an immutable rootfs, mount the writable things the runtime actually needs: the workspace, and a memory `emptyDir` at `/scratch` (`{ medium: Memory }`), which is pi-sandbox's writable scratch directory and the equivalent of the Compose tmpfs. pi-sandbox's per-command temp root lives under the container's own temp directory, so `/tmp` must also be a memory `emptyDir` on a read-only rootfs; nothing else in the image writes to it.