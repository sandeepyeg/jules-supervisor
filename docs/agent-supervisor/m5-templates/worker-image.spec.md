# Pinned Linux worker image specification (M5)

Status: **specification only — not built, loaded, selected, or verified in this preparation.** No worker image or runner CLI was installed on the preparation host. This file tells an authorized Linux worker host operator what the image must satisfy before `npm run agent:preflight` and `npm run agent:isolation-check` are run.

## Required properties

- **Platform and pinning:** Linux image, present locally on the authorized worker host before preflight (`--pull=never` is enforced by the supervisor). Pin by immutable digest (`<ref>@sha256:<digest>`) or a pinned local tag with its exact image ID recorded; do not rely on a floating tag or runtime download.
- **Runtime contents:** Node.js 24.18.0 and npm 11.16.0 (or the exact repository-approved Node 24 runtime; repository and frontend tooling require Node `^22.12` or `^24`, tested on `24.18.0`), plus the selected runner CLI at the exact pinned version:
  - `claude` (`claude_code`) — documented tested pin `2.1.295`
  - `codex` (`codex`) — documented tested pin `0.150.1`
  - `opencode` (`opencode`) — documented tested pin `2.5.1`
  Select only one runner for the initial M5 approval. The CLI must be on the image `PATH` or at an absolute path inside the container configured by the runner `*_BIN` variable (or optionally supplied read-only outside the image via `AGENT_SANDBOX_READ_PATHS`, at the same absolute path).
- **Verification tooling:** commands in the trusted check profile (`npm`/`node` for `tests`; OpenAPI fixture check runs in the supervisor/container) must work inside the image without network access. Keep required test tooling in the image.
- **No embedded secrets:** do not bake `GITHUB_TOKEN`, `PORTAL_SECRET`, provider API keys, SSH keys, host git credentials, or operator home data into image layers or build args. Provider credentials are injected at runtime by variable name through the sanitized container env allowlist; host credentials are never forwarded.
- **Compatibility with the wrapper:** the container is started with `--rm --init --pull=never --read-only --tmpfs /tmp:rw,nosuid,nodev,size=64m,mode=1777 --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --user <host-uid>:<host-gid> --network none|bridge` and only the worker root bind-mounted read-write at the same path. The image must run as the passed host UID/GID without requiring root, privileged capabilities, a writable root filesystem, or host sockets/mounts. Ensure CLI/runtime caches go under the mounted worker root or `/tmp` as expected by the runner configuration.

## Preparation commands (on the authorized Linux host only, with explicit approval)

The build recipe/package source for the pinned CLI is an operator/release decision and is intentionally not guessed here. Build or load the approved image using the organization's reviewed recipe, then verify local identity:

```bash
# Build from an internally reviewed recipe using a pinned base digest and pinned CLI version,
# or load an approved prebuilt image archive:
# docker build -t <image-ref> <approved-build-context>
# docker load -i <approved-image.tar>

docker image inspect "<AGENT_SANDBOX_CONTAINER_IMAGE>" --format '{{.Id}} {{.Os}}'
# Confirm Os == linux and record image ID/digest, Node/npm versions, and CLI version.
```

Do not build or pull an image, install host software, or run the supervisor until the authorized host and recipe are approved. Once the image is present, the worker verification commands are:

```bash
npm run agent:preflight
npm run agent:isolation-check
AGENT_SANDBOX_CONTAINER_IMAGE="$AGENT_SANDBOX_CONTAINER_IMAGE" npm run test:linux-sandbox
```

All three must pass on the actual Linux worker before live execution; preserve only redacted outputs in `docs/agent-supervisor/m5-evidence/`. A preflight or isolation failure is a blocker; never disable the sandbox, loosen a guard, substitute a mock, or change a version pin to obtain a pass.
