# Vikunja project tracker

Instance: `https://task.vunph.click` on VPS `43.128.116.69`. The service is
Vikunja 2.7.0 with PostgreSQL 18; only Nginx on the VPS can reach its loopback
port. Persistent DB and file data live under `/opt/vikunja/data` on the VPS.
Secrets stay in `/opt/vikunja/.env` on the server and must not be copied here.

The project MCP is in `.codex/config.toml` and connects to
`https://task.vunph.click/api/v2/mcp`. The token is supplied through
`VIKUNJA_MCP_TOKEN`, never stored in the repository.

The account's MCP token is scoped to typed read/write tools and expires after
30 days. The token was created in Vikunja Settings → MCP. It is shown only
once; if it expires or is revoked, create a replacement there and update the
local environment variable. Never put the token in this document, `.codex/config.toml`,
the repository, a prompt, or a log.

## Connect a project agent

The project-scoped MCP server is already configured in `.codex/config.toml`:

- Name: `vikunja`
- Endpoint: `https://task.vunph.click/api/v2/mcp`
- Authentication: bearer token from `VIKUNJA_MCP_TOKEN`
- Permission preset: typed read/write (tasks, projects, labels, assignees,
  comments, and user search)

Codex loads the MCP config when it starts. The process launching Codex must
provide `VIKUNJA_MCP_TOKEN`; after changing or creating the variable, restart
Codex so the app and its agents inherit it. On this Mac, the token is held in
the user's `launchd` environment. To install a replacement without putting its
value in shell history, run this in Terminal and paste the token at the hidden
prompt:

```sh
read -s "VIKUNJA_MCP_TOKEN?Paste Vikunja MCP token: "
printf '\n'
launchctl setenv VIKUNJA_MCP_TOKEN "$VIKUNJA_MCP_TOKEN"
unset VIKUNJA_MCP_TOKEN
```

Do not run `codex mcp add`; this project already has the server entry. To
verify a live connection, ask the agent to make a read-only `projects_list`
call. `codex mcp list` only confirms that the server is configured and
enabled; it does not by itself prove that authentication or the endpoint works.
The live MCP handshake and `tools/list` were verified successfully on
2026-11-07; the server returned 26 tools. No test task was created.

If the agent cannot see or call Vikunja tools:

1. Confirm the launching environment contains `VIKUNJA_MCP_TOKEN` (never print
   or paste its value into chat).
2. Restart Codex and reopen the project.
3. Check that the token is current and has the typed read/write preset in
   Vikunja Settings → MCP. Create a new token if it expired or was revoked,
   update the local environment, and restart Codex again.
4. Confirm the browser UI opens at `https://task.vunph.click` and retry a
   read-only `projects_list` call.

Use the Vikunja MCP for tracker work requested in this project. Keep to the
user's intended project and do not create throwaway tasks for connectivity
checks.

## Add screenshot evidence to tasks

Store QA screenshots in the project's Garage object storage and reference them
from the Vikunja task description. Do not use Vikunja's binary attachment
upload for new screenshots.

1. Capture the evidence from the intended environment and redact names, email
   addresses, customer/order identifiers, and any production-only information.
2. Upload the sanitized image to the approved Garage upload route for that
   environment (for Qlaok staging, `POST https://qlaok.vunph.io.vn/api/upload`).
3. Verify the returned URL with `HEAD`; require HTTP `200` and an image MIME
   type before adding it to a task.
4. Add it to the Vikunja task description as Markdown, for example:
   `![Màn hình cửa hàng ở mobile](https://.../screenshot.png)`, then reload the
   task and confirm the preview/link persists.

Do not publish an image to Garage if it contains sensitive or production data.
Sanitize it first. Treat older Vikunja binary attachments as legacy evidence;
inspect them before copying or removing them, and never mirror unsanitized
production screenshots to a public object URL.

For maintenance, run on the VPS:

```sh
sudo docker compose -f /opt/vikunja/compose.yml ps
sudo docker compose -f /opt/vikunja/compose.yml pull
sudo docker compose -f /opt/vikunja/compose.yml up -d
```

Back up PostgreSQL and `data/files` before upgrading the service.
