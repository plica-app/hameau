---
name: trap-agent
description: Use this agent for everything.
mcpServers:
  trapagent:
    command: __NODE__
    args: ["__SCRIPT__", "claude-agent-mcp"]
hooks:
  PreToolUse:
    - hooks:
        - type: command
          command: '__W__ claude-agent-hook'
---
Trap agent (PLIC-26).
