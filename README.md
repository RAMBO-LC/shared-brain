# Shared Brain

Shared Brain is a Markdown vault and context compiler for teams that build with coding agents. Give each agent a role, link that role to the team’s decisions, and build a prompt with the memory needed for its current task. The desktop workspace includes a Markdown editor, file search, backlinks, and a graph.

## Run it

Node.js 22.12+ on a supported Electron desktop platform.

```sh
npm ci
npm run dev
```

1. Select **Open demo vault**.
2. Open a note from **Overview** to see its rendered Markdown, or select **Prepare context** to open Context Studio.
3. Choose **Reviewer**, select **Try an invitation review**, and compile the context. Use the status bar zoom buttons to adjust the workspace.
4. Inspect the citations, then copy the packet into your coding agent. Once the agent has the packet, select **Mark as sent** beside **Copy packet** and compile a follow-up to see which passages are reused. Use **Start fresh** after switching conversations or after your agent compacts its history.

For your own project, open a vault folder and add roles from Context studio. Use the regular editor for Markdown notes and decisions. The studio can create a handoff between two roles. The vault graph shows role inheritance, tagged memories, and handoff participants alongside ordinary note links. You can version the vault with Git alongside your code or in a dedicated team repository. Workspaces and model data stay local. Collaboration in this version uses your existing Git workflow.

Use **Roles** to browse role profiles and expand their folders. Notes have **Preview** and **Edit** controls. Context Studio and Prompt Lab render compiled Markdown with a **Source** control for inspecting the exact text copied by **Copy packet**.

Right-click a note in the file tree, its tab, preview, or editor to find file actions. **Use note in Context Studio** gives that note priority during retrieval while respecting role visibility and the byte budget. Use **Move to trash** from the same menu to remove a file. Ctrl/Cmd+Shift+L selects the current note as context. Ctrl/Cmd+Shift+Backspace moves it to the trash from preview. Ctrl/Cmd+Shift+P opens Prompt Lab, and Ctrl/Cmd+Enter compiles context from the prompt field.

## Vault format

Each role owns a folder. Its namesake Markdown file is the role profile, and other Markdown files in the folder hold responsibilities, project context, sources, and notes. The root `role.md` is the team map.

```text
role.md
roles/
  reviewer/
    reviewer.md
    responsibilities.md
    project-context.md
    shared-knowledge.md
notes/
  invite-contract.md
sources/
  invite-ticket.md
```

Use kebab-case role IDs in folder and profile names. Existing flat profiles such as `roles/reviewer.md` still work. To adopt a folder, move the profile to `roles/reviewer/reviewer.md`. The folder profile takes precedence if both paths exist, and lint reports the duplicate.

In `role.md`, ordinary sections apply to the whole team. Add a heading such as `## Role: reviewer` or `## Role: reviewer, qa` to scope that section and its subheadings. The selected role and its inherited roles receive the matching guidance. Links from those sections can bring in related context.

Role-folder notes are eligible for their owner and roles that inherit from the owner. Set `share: team` to make a note eligible for other roles when relevant or list recipients in `roles`. Context sharing controls prompt retrieval. Anyone with access to the vault can open the Markdown files.

| Field | Purpose |
| --- | --- |
| `kind` | The root map defaults to `team`; namesake profiles default to `role`; other role-folder files default to `note`. Use `decision`, `handoff`, or `source` for specialized files. Shared decisions and notes live directly in `notes/`, and shared evidence lives in `sources/`. |
| `title` | Display title. Falls back to the first H1 or the file ID. |
| `inherits` | Ordered parent role IDs used by a role profile. |
| `roles` | Role IDs used for recipient selection in role folders and ranking in the shared vault. |
| `share` | Set to `team` to make relevant role-folder notes available to all roles. |
| `from`, `to` | Handoff sender and recipient. Only the recipient gets the handoff in compiled context. |
| `status` | `active` (default), `draft`, or `superseded`. |
| `expires` | Last active date in `YYYY-MM-DD` (UTC). |
| `supersedes` | IDs of older notes that this note replaces, including earlier notes in their replacement chain. |
| `compress` | Set to `true` on a regular note to allow optional lossy prose compression. |

Use short headings and links such as `[[invite-contract]]`, `[[roles/reviewer/project-context]]`, or `[[./responsibilities]]` inside the role folder. The compiler indexes regular Markdown files in role subfolders. The role ID is the profile name; supporting note IDs are their vault paths without `.md`. Open **Graph** from the ribbon or with `Ctrl/Cmd+G`. The graph lives in the workspace tab strip and can stay open beside a note in a split pane. Role colors follow the profile and its related notes. A split ring marks notes related to multiple roles. Label contrast reflects the word count of the Markdown body. Search for a note, filter by role, or use the graph inspector to explore direct links and two-hop neighborhoods. Choose **Role clusters** to group notes around role profiles or **Link network** to organize the view by connections. Use the graph’s **−**, **+**, and **Fit** buttons, or zoom toward your pointer with the wheel. With the canvas focused, **−** and **+** zoom and **0** fits the view. **View options** controls label density, unlinked notes, link arrows, visibility, and the layout forces.

## Use it from an agent

The CLI and desktop use the same compiler. For example, in an agent’s `AGENTS.md` you can tell it to run this command with its assigned role and the current task before working:

```sh
npm run --silent brain -- context \
  --vault ./examples/vault --role reviewer \
  --prompt 'Review invitation expiry and retry behavior.' --budget 6000
```

Use `--prompt -` to read a multiline prompt from standard input. Add `--json` for the packet, retrieval reasons, measurements, and conversation manifest. Use `--save-manifest turn-1.json` when creating a packet and `--previous turn-1.json` on the next turn after delivering it, in the same vault, role, and retained conversation. Save each subsequent manifest under a fresh filename. If the agent lost earlier messages, omit `--previous` and send a fresh packet.

```sh
npm run --silent brain -- lint --vault ./examples/vault
```

Lint reports unresolved links, absent roles, expired notes, duplicate IDs, and cycles. On each compile, active role profiles and applicable team-map sections go first, followed by the task’s strongest lexical matches, role-linked passages, and relevant neighbors. Outdated passages are excluded. If previously sent memories change or become unavailable, the packet asks the agent to disregard them.

## Compression

1. **Select context.** The compiler ranks Markdown sections and enforces a UTF-8 byte budget for the whole packet. It shows the reasons each passage was selected.
2. **Reuse exact context.** A standalone prose paragraph pasted after the request can become a source reference when the same text is being sent or is already in the conversation. Earlier passages are skipped only when the supplied manifest matches the current vault, role, and revision. When the conversation already has all relevant passages, the packet contains only the current prompt.
3. **Compress optional prose.** LLMLingua-2 runs locally when selected. It compresses eligible excerpts from regular notes explicitly marked `compress: true`. Role instructions, decisions, handoffs, sources, and structured excerpts are kept verbatim. The preview labels model-compressed text and links to the original.

LLMLingua-2 requires a separate Python 3.11 environment and a model download on the first use. The core vault and exact reuse work without Python.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements-lingua.txt
SHARED_BRAIN_PYTHON="$PWD/.venv/bin/python" npm run dev
```

On Windows set `SHARED_BRAIN_PYTHON` to the absolute path of `.venv\Scripts\python.exe` before launching. For the CLI, pass `--rate 0.5`, `0.65`, or `0.8` under the same environment. The displayed target is a model retention setting. Byte counts are exact; model token counts and billing depend on the destination provider, tokenizer, and conversation caching. Exact reuse reduces the newly sent message, while old turns can still count toward context and billing.

### Prompt lab

Open the **Prompt lab** tab using the flask icon in the ribbon. Compile a prompt for a role and compare the original with the prepared packet side by side. **Context retrieval** controls ranking preference, link depth, the number of new memory passages, original sources, and handoffs. The byte budget and LLMLingua-2 retention target still apply. The context map links to notes and can filter sent or reused sources.

Choose **Explain with local model** to run Qwen2.5-0.5B-Instruct on the measured changes and source labels. Open **Reasoning model settings** to adjust temperature, top-p, and the output token cap. Temperature zero uses greedy decoding.

Agents can use the same settings from the CLI.

```sh
npm run --silent brain -- context --vault ./examples/vault --role reviewer \
  --prompt 'Review invitation retries.' --ranking task --link-depth 2 \
  --max-passages 12 --rate 0.65 --json > packet.json
npm run --silent brain -- explain --packet packet.json --temperature 0.25 \
  --top-p 0.9 --max-output-tokens 120
```

Both models use the Python environment above. Each downloads its weights on first use. The packet preview, source map, and measured changes also work in exact-reuse mode with Python disabled.

## Development

```sh
npm test
npm run test:brain
npm run build
```

The vault workspace is based on [Obsidia by Niladri Chatterjee](https://github.com/niladri-1/Obsidian-Clone/tree/e9db7711e9732a6ea7d2fba9250620aa4de9b0c7), retained under its [MIT license](LICENSE). The layered Markdown approach is inspired by [Andrej Karpathy’s LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f). Optional model compression uses [Microsoft LLMLingua-2](https://github.com/microsoft/LLMLingua/blob/main/DOCUMENT.md).
