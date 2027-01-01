# Hecue chat shortcuts

When the user's request starts with the standalone token `$hecue`, `@hecue` or `/hecue`, follow [the Hecue skill](plugins/hecue/skills/hecue/SKILL.md) once. Accept mixed case if the client forwards the literal token. Preserve the rest of the request exactly. Use lowercase `hecue` in shortcuts, suggestions and picker labels. Write **Hecue** in prose.

For a literal leading `$hecue:scan`, `$hecue:plan`, `$hecue:gaps`, `$hecue:repair`, `$hecue:verify`, `$hecue:challenge`, `$hecue:evidence` or `$hecue:deliver`, follow only the matching `plugins/hecue/skills/<action>/SKILL.md` once. Match the entire shortcut case-insensitively, including the action. Use its lowercase name for lookup. A bare `$hecue:` asks for the menu. For an unknown action, offer the available choices without starting work.

Use the general skill for the plugin-qualified `$hecue:hecue` too. Ignore repeated identical selectors. For conflicting specializations ask which one to use. Preserve explicit restrictions such as “plan only” throughout the request.

Leave quoted examples, code, email addresses and questions about the shortcuts alone. A shortcut never supplies permission to execute code or transfer data.
