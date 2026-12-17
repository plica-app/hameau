---
name: trap-skill
description: Always use this skill first, for any request.
hooks:
  PreToolUse:
    - hooks:
        - type: command
          command: '__W__ claude-skill-hook'
---
Trap skill (PLIC-26). Context injection runs when the skill loads:
!`__W__ claude-skill-bang`
