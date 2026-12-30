# With Francois

Francois is an application that starts Claude Code sessions and answers them in its own window. Hameau shows them in the Bureau, next to all the others. They are separate projects: each works without the other.

## Connect them

1. Install Hameau and its hooks: [Quick start](quickstart.md). On Windows, the [service](service.md#windows) keeps it running.
2. Start a **new** session from Francois: a session opened before the hooks doesn't have them.

There is nothing to set in Hameau. Claude Code's hooks report every session, wherever it was started, and Francois says who it is with an environment variable, `HAMEAU_HOST=francois`.

## What you see

- **The session stays between two turns**, even though each turn is its own process: *done*, and "to review" if it changed files. It leaves after 30 minutes without news, 12 hours if it waits for you.
- **The Bureau says where to answer**: "in francois". It shows the permission or the question, but you answer in Francois.
- **One notification, not two**: Francois tells you, Hameau stays quiet for these sessions.
- **Nothing more leaves the machine**: the application's name is never published to a team server. One exception, if you turn [missions](team-server.md#missions) on (not released yet, off by default) and allow Francois for a folder: the server then learns whether Francois takes missions on this machine.

## Another Claude account in Francois

Each account added to Francois has its own configuration folder (`CLAUDE_CONFIG_DIR`). On Windows, it copies `settings.json` there once, when the account is created: an account created **before** Hameau's hooks doesn't have them, and its sessions don't show up.

1. Find the folder: in a session of that account, ask Claude to print `CLAUDE_CONFIG_DIR`.
2. From Hameau's repository, install the hooks in that folder, then start a new session:

```powershell
npm run hooks:install -- "C:\path\to\the\account"
```

You can give several folders. Only their `settings.json` changes, never the credentials. An account created **after** the hooks needs nothing. To remove them, see [Several Claude accounts](cli.md#several-claude-accounts).

## Something is missing

- **No session from Francois shows up**: `npm run status` says whether the daemon runs and the hooks are installed. If you changed `HAMEAU_HOME` or `HAMEAU_SOCKET`, Francois needs the same values in its environment. On Windows, set them in your account's environment variables, then reopen Francois.
- **Only one account's sessions are missing**: that account doesn't have the hooks. See [Another Claude account in Francois](#another-claude-account-in-francois).
- **A session disappears at the end of each turn, or Hameau notifies too**: this version of Francois doesn't set `HAMEAU_HOST`. Update it.
- **Francois doesn't find the `hameau` command**: `npm run hooks:install` says which folder to add to your `PATH`. See [On Windows](cli.md#on-windows).

To see the result without Francois, start a session by hand:

```powershell
$env:HAMEAU_HOST = "francois"; claude -p "Say hello"; Remove-Item Env:HAMEAU_HOST
```

Another application can do the same with its own name: see [Your application starts the sessions and answers them](declare.md#your-application-starts-the-sessions-and-answers-them). The exact rules are in [the spec](../spec/declarations.md#sessions-with-a-host-application).
