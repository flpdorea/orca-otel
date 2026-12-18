# Privacy

What leaves the machine, and the settings that limit it. Settings are under the plugin in Orca's Settings ([configuration.md](configuration.md)); the shared salt is saved in the **OTel Exporter** panel.

## What is sent

Only metadata: workspace, project and branch names, agent states and outcomes, durations and session ids. Never prompt text, terminal titles (agents put the task in them), terminal output or tool input and output. The full list is in [signals.md](signals.md).

## Filters and names

Project, branch and workspace names can reveal client or product names. Two kinds of settings limit what leaves the machine:

- **Only these projects** and **Leave out projects** take comma-separated globs. A glob with a `/` matches the project's folder (the repository, not a worktree), such as `~/work/clients/**`; any other glob matches the project name, such as `acme-*`. `*` matches within a folder or name, `**` across folders, `?` one character. A project left out sends nothing at all: no logs, spans or metric series. **Leave out projects** wins over **Only these projects**. Folder globs may end in `/`, use `\` on Windows, and start anywhere (`clients/**` matches `/home/u/clients/acme`); they ignore case on macOS and Windows. `~/` is this machine's home folder, so for projects on an SSH host write the remote folder in full. When Orca cannot say where a project's folder is, a folder glob keeps the project out rather than let it through, and under any filter a workspace Orca never listed stays out too.
- **Project names** and **Branch and workspace names** send names as they are, hashed, or not at all. A hash looks like `h-3f9a0c12b7de`: the same name always gives the same value, so dashboards still group by it, but the name cannot be read back. Hashes use a salt made on each machine and kept in the plugin's storage; to group a project across a team's machines, save the same **shared salt** on each in the **OTel Exporter** panel (kept with the headers in Orca's encrypted secrets). Anyone with the salt can test guesses, so keep it secret. A folder outside any project is named like its project, so its workspace name is hidden as the project name is. While names are hashed and the salt cannot be read yet (a locked keyring), exports wait, as they do for headers.

Changing these settings, or the shared salt while names are hashed, starts every counter over and discards the logs and spans not yet sent, so nothing named under the old settings goes out afterwards. Backends read it as a counter reset. Agent names, session ids and the resource attributes are not affected.
