/**
 * System prompt extension.
 *
 * Injects a system-prompt section describing the sandboxed operating
 * environment - how outbound access is enforced, what the domain allowlist
 * is, which paths are writable, and what that means for tool use - so the
 * agent knows what it can and cannot do before it tries.
 *
 * Policy is enforced by two pi extensions, neither of which the agent can
 * change from inside a session:
 *   - pi-sandbox: wraps every Bash command (and every `!` user-shell command)
 *     in a bubblewrap sandbox with its own network namespace and a fixed mount
 *     set. Config at ~/.pi/agent/sandbox.json, write-protected from sandboxed
 *     commands by its own denyWrite list and by pi-permission-system.
 *   - pi-permission-system: gates Pi's native file tools with human prompts
 *     (config at ~/.pi/agent/extensions/pi-permission-system/config.json).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";

// -- helpers ------------------------------------------------------------------

interface SandboxConfig {
	filesystem?: {
		allowWrite?: string[];
	};
	network?: {
		allowedDomains?: string[];
		deniedDomains?: string[];
	};
}

function loadSandboxConfig(path: string): SandboxConfig | null {
	try {
		// The config is JSONC; strip line comments so a commented policy file
		// still describes itself.
		const jsonc = readFileSync(path, "utf8").replace(/^[ \t]*\/\/.*$/gm, "");
		return JSON.parse(jsonc) as SandboxConfig;
	} catch {
		return null;
	}
}

// -- prompt fragments ---------------------------------------------------------

function buildEnvironmentPrompt(allowed: string[], denied: string[]): string {
	const allowList = allowed.map((d) => `  - ${d}`).join("\n");
	const denyNote = denied.length
		? `\nExplicitly denied (never reachable, even if also matched above):\n${denied.map((d) => `  - ${d}`).join("\n")}\n`
		: "";

	return `### Execution environment - pi-sandbox (bubblewrap) + permission system

**Every Bash command, runs inside an OS-level sandbox (bubblewrap).** The Pi process itself - native file tools, web tools, MCP servers - runs outside that sandbox and is governed by the permission system instead.

**Writable paths.** Only these are writable from Bash:
  - the session's current working directory (and everything beneath it)
  - \`/scratch\` - stable temp space, memory-backed, shared by all commands in this container, emptied when the container restarts

Everything else in the image is mounted read-only. Redirecting into another path fails immediately with \`Read-only file system\` rather than prompting, so install and build into the working directory or \`/scratch\`, never into a system location. \`$TMPDIR\` points at a fresh directory created for the current command only: anything written there is gone once the command exits, so keep files you need to reuse in \`/scratch\` rather than caching state under \`/tmp\`.

**Reads.** The rest of the container is readable on purpose - installed packages under \`/app\`, system files under \`/etc\` and \`/usr\`, your home directory - so research and information gathering need no special handling. Masked from every view: \`~/.pi/agent/auth.json\`, \`~/.git-credentials\`, \`~/.ssh\`.

**Network.** Sandboxed commands reach the network only through a policy proxy with a fixed baseline. Baseline destinations (a leading '*.' matches subdomains; a ':port' suffix restricts the port):
${allowList}
${denyNote}
A command whose text names a destination outside this baseline pauses and asks the human for a one-time approval. That check reads the command text itself, not what the command connects to: a Bash command that only *writes* a URL into a file (a heredoc, a python script, a config generator) triggers the same approval even though it makes no network connection, and in sessions without a UI (scheduled tasks) the command fails outright instead of pausing. Any time a file needs to contain a URL, use the native edit/write tools instead of Bash - they are not URL-scanned. A destination reached *indirectly* - an HTTP redirect, a bare IP address, a host read from a config file, an installer that fetches from somewhere else - is not detected in advance and its connection simply fails. There is no other route off the box: direct sockets, DNS lookups, and raw connections from Bash have no path out. If the human denies, or no UI is present, the connection fails. Do not attempt to work around the sandbox (proxies, DNS tricks, or helper binaries): that only changes what gets denied, not who decides. Adding a domain is a policy change for the human to make, not a workaround to discover.

Pi's native file tools are gated by a permission system: reads anywhere are permitted, writes outside the current working directory prompt a human, and credential files are denied outright.

**Permission-system quirks**
- **Indirection wrappers clamp the call to ask.** If the command text contains a wrapper that runs a following command - sudo, env, xargs, time, nohup, timeout, nice, parallel, rust-parallel, rush, doas, setsid, stdbuf, watch, flock, or find/fd carrying a per-result exec flag (find: -exec/-execdir/-ok/-okdir; fd: -x/--exec/-X/--exec-batch) - the decision floors to ask: the human is prompted to approve or deny the call instead of it auto-allowing. The floor is one-directional (an auto-allow becomes a prompt; an explicit deny still denies), so a wrapper can never hide a gated action under a rule that would only see the wrapper text. Prefer running the command directly when no wrapper is actually needed - that is what keeps routine work prompt-free. A pure execution-modifier wrapper around a harmless command (e.g. \`timeout 5 id\`) may still pass cleanly, but expect a prompt.
- **Literal credential paths in command text are auto-denied.** Naming a masked credential file (e.g. \`~/.pi/agent/auth.json\`) in a Bash command - even in a read - is denied by policy. The sandbox masks these files anyway (a read returns nothing), so verify masking via directory listings or the mount table instead of naming the path.
- **Bash writes outside the writable set are denied by policy, not just by the OS.** Redirecting to any path outside the working directory, \`/scratch\`, and \`$TMPDIR\` is denied by the permission layer (external_directory rule) before the sandbox's read-only mounts are reached; no prompt is shown for it.
`.trim();
}

function buildDegradedPrompt(): string {
	return `### Execution environment - sandbox policy unavailable

The pi-sandbox policy file (~/.pi/agent/sandbox.json) could not be read. Assume Bash network access is restricted to an unknown baseline and that only the working directory is writable; ask the user before relying on any specific domain or path.`.trim();
}

function buildCurrentModelPrompt(
	model: { provider: string; id: string } | undefined,
): string | null {
	if (!model) return null;
	const spec = `${model.provider}/${model.id}`;
	return `### Current session model

This session is currently running on \`${spec}\`. To spawn a subsession on the same model without causing a \`llama-swap\` model swap, omit the \`model\` parameter (which inherits \`${spec}\`) or pass \`${spec}\` explicitly.`.trim();
}

// -- extension ----------------------------------------------------------------

function buildEnvironmentPromptFromConfig(): string {
	const configPath =
		process.env.PI_SANDBOX_CONFIG ?? "/home/agent/.pi/agent/sandbox.json";
	const config = loadSandboxConfig(configPath);

	if (!config?.network?.allowedDomains) {
		return buildDegradedPrompt();
	}

	return buildEnvironmentPrompt(
		config.network.allowedDomains,
		config.network.deniedDomains ?? [],
	);
}

export default function (pi: ExtensionAPI) {
	pi.on("before_agent_start", async (event, ctx) => {
		const sections = [buildEnvironmentPromptFromConfig()];
		const modelPrompt = buildCurrentModelPrompt(ctx.model);
		if (modelPrompt) {
			sections.push(modelPrompt);
		}
		// Append after the existing system prompt so user-provided
		// instructions (AGENTS.md, SYSTEM.md, etc.) take precedence.
		return {
			systemPrompt: event.systemPrompt + "\n\n" + sections.join("\n\n"),
		};
	});
}
