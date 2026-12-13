# The Bureau

The Bureau is Hameau's interface: a small agent factory in 3D, the list of your conversations, and each conversation in full. This page walks through the 3D view, messaging, the terminal, notifications, links, hiring and the interface language.

Open it with `npm run open` or `hameau open`. One screen holds everything: a click on someone opens a dialog in the scene, the full conversation opens on the right, and the list of all conversations (✉, top left) on the left, where the orchestrator is pinned and each mission is a contact. The theme is Solarized Autumn: a Solarized Light base with orange, rust and ochre accents.

## The 3D view

A small agent factory on a floating island, in 3D (three.js). If WebGL or the models fail to load, the screen says so and keeps the list of conversations.

### Places

- **Ground floor**: the entrance hall (with a door to the garden), the open space for autonomous sessions, and a break room (kitchen, coffee, dining corner, sofas). The open space and the piloted floor upstairs are always furnished: islands of four desks (two side by side, facing two others) on rugs. Sessions take the first desks (sessions of the same herdr space at the same island) and walk along the aisles between islands. The other desks stay free, screens off.
- **Upstairs**: the head office (the orchestrator and its whiteboard of missions in progress) and, next to it, the sessions it pilots or observes, plus an open-air terrace behind a glass wall (railing, parasol).
- **Reception**: Paulette, the receptionist (not an agent), sits behind her desk. She only speaks when an intern arrives (welcome) or leaves (goodbye), or when you click her (a different joke each time). Being upstairs, with ◆ before the first name, means being piloted.
- **Basement**: an open pit on the edge of the island, like a cut-away model, always furnished (islands of six small desks with laptops, lockers, a vending machine, ping-pong, beanbags). The interns (subagents) work there, one room per session, marked by low partitions around an island. A room opens when the first intern arrives and closes after the last one leaves. Interns come out of **the Traverse**, the magic portal at the back of the garden, follow the path, cross the hall and go down the stairs. When their work is done they go back and vanish.
- **Garden**: fountain, benches, trees, street lamps.

**The decor**: a sign for each place (lit signs in the evening, a wooden sign in the garden), clocks at the real time, posters, a cork board, a neon light, and along the open space big windows set in a thick wall, animated, onto unlikely worlds (Jurassic, indoor pool, aquarium, chocolate factory). The basement has stranger ones still (glowing mushroom cave, centre of the Earth, ant nest, haunted server room).

### Office life

- Working sessions sit at their desk. Their screen shows their last command, and an icon above their head says what they are doing (📖 reading, 🔍 searching, ✏️ writing, 🧪 tests, 📦 git, 🔧 build, 🌐 web, 🧑‍🎓 delegating, 🔌 MCP, 💬 writing a reply). Those waiting for you stand up (❓).
- **Context**: the coffee cup on each desk empties as the context fills up, and the screen shows a "ctx" bar. After a compaction, the agent stands up and stretches for a few seconds.
- **Interns hand in their report**: when their work is done, they go up to the agent that sent them, sheet in hand, before leaving through the Traverse.
- **Readable labels**: when several agents (on the ground floor) or several interns (in the basement) end up at the same spot on screen, only one label stays, with "+N" (the hidden first names are in its tooltip). The others come back as you zoom in. In front: the agent you hover or opened and its interns, then the agents waiting for you. A speech bubble hides the labels it covers while it lasts.
- **The orchestrator makes its rounds**: when a piloted session gets back to work, the orchestrator walks down to its desk to brief it, then comes back.
- **Parties**: a mission turning done (or a long task of an autonomous session) sets off confetti, and the neighbours clap.
- Idle sessions wander at random (break room, coffee corner, garden, terrace) and move from time to time. The orchestrator stays in the head office, between its desk and its whiteboard.
- A piloted session that is done shows as idle: its orchestrator reads its result.
- A context gauge sits under each first name (♻ after a compaction; estimated maximum: 200k, or 1M past 200k).
- Short phrases show above everyone from time to time, interns included. They are purely decorative.
- The "who pilots whom" and "session → its interns' room" links only show when you hover or select.

### Talking to agents

- Only the orchestrator and autonomous sessions ask for you: a small "!" bubble when they wait for an answer, "💬" when they wrote to you. The bar at the top lists those waiting for you.
- A click on an agent opens an **RPG-style dialog**: the camera comes down in front of it, it turns to you, and a box at the bottom shows its last message (letter by letter; click or Enter to show it all), a menu (the options of its question, suggested replies, Terminal, Conversation; ↑ ↓ Enter) and a reply line. Esc closes it.
- A piloted session takes no reply. Its menu offers ◆ "Go through …" with its orchestrator's first name, which opens the orchestrator's dialog with "About … :" already typed.

### Sky, weather and seasons

**The sky follows the real time**: sky gradient, sun crossing then moon, clouds, stars at night, turning shadows, indoor lights and street lamps in the evening, and a clock at the top. `?hour=21.5` in the address fixes the hour, `?timelapse=1` runs a whole day in two minutes.

**Real weather** is opt-in, with the "📍 weather" button next to the clock. Your position is asked once, on that click only (never at start), rounded to about 1 km and kept in the browser. In the desktop app, the app asks macOS for it (the web view has no geolocation). If you refuse or it can't be found, the weather stays off without an error: the badge shows "📍 no location" and its tooltip says how to allow it. Only these rounded coordinates go to [Open-Meteo](https://open-meteo.com) (free, no key), every 15 minutes. The sky clouds over, it rains, it snows (and the snow settles on the island), fog rises, storms flash, and sunrise and sunset follow the real times. Another click turns the weather off and forgets the position. `?weather=clear|cloudy|rain|storm|snow|fog` forces a weather.

**Seasons**: in December (until Epiphany), a tree and presents in the hall, garlands on the balconies, a hat for Paulette, and snow at night if real weather is off. `?season=xmas|none` forces or turns it off.

### Tools

- `/` (or ⌕): **go to an agent** by first name or mission. Enter takes the camera there, ⇧ Enter opens the dialog.
- A click on a **screen** (or a cup) shows the last lines of the agent's terminal, read-only, refreshed every 2 seconds.
- A click on the **register** on the reception desk shows the day's arrivals, departures, reports, questions, compactions and finished missions.
- 🔇 / 🔊: discreet **sounds**, off by default (the Traverse, a waiting question, fanfare and applause, a page turning, office murmur), synthesized in the browser.

### Rendering

Soft edges (rounded boxes), varnished floors, glass and screens reflecting studio lighting (PMREM environment), smooth foliage. To stay fluid: the fixed decor is merged into one mesh per material (about 300 draw calls instead of 1,600), identical materials are shared, there are a dozen lights at most (lights that are off are removed from the computation), shadows are redrawn 8 times per second, and the resolution is capped at 1.5× and lowered to 1× when the machine struggles.

The 3D models are CC0, in `web/public/office/` (see [CREDITS.txt](../../web/public/office/CREDITS.txt)). The rest (trees, fountain, benches…) is built in code. three.js loads after the rest of the page.

In **Settings → Sign and style** you can set the name on the sign (empty: your building's name) and the hamlet style: "Hamlet (villagers)" or "Classic (mannequins)". `?pack=cosy` or `?pack=classic` in the address forces a style.

### TV mode

The **TV** button: the office fills the window (and the screen, if the browser allows it), and the camera turns slowly. Esc leaves it.

### Camera

Drag to rotate, right-click to pan, scroll to zoom, ⌂ to recenter.

## Messaging

- **Conversations**: the real messages, read from each agent's Claude Code transcript (`~/.claude/projects/*/<session>.jsonl`).
  - Your messages show on the right, the agent's on the left, in GitHub-flavored markdown (tables included).
  - The thread only holds messages. Commands, reads, edits and background tasks are attached to the reply they prepared: a discreet "⚙ n" shows next to the time. A click on the bubble, or on that "⚙", lists them in the right-hand panel, errors in red. Another click, or ‹, goes back to the card.
  - While the agent works, the typing indicator sums up what it is doing ("3 commands"). A click on it shows its current activity in the right-hand panel, updated live.
- **Pinned**: the orchestrators (see [Orchestrators and teams](concepts.md#orchestrators-and-teams)).
- **Suggested replies**: when the agent's last message ends with a numbered list answering a question ("1. **I interrupt it** …"), each option becomes a button that sends its number. A merge question without options shows "OK to merge" and "Wait, don't merge". The buttons disappear as soon as you answer or the agent starts again.
- **Mission list**:
  - blocked conversations come first, the others are sorted by last message;
  - each line shows a preview, the time, animated dots when the agent works, a ● badge for an unread message and a ! badge for a blocked agent;
  - a message is "unread" when the agent's answer is newer than your last visit, remembered in the browser.
- **Quick reply**: when an agent is blocked, the numbered options of its dialog (permission, question) are read from its screen and offered as buttons, with Esc. An option is only detected when a `❯` cursor is visible. This needs herdr.
- **Sending**: Enter sends, Shift+Enter adds a line. The message shows at once, then is replaced by its version from the transcript.
- **Attachments**: attach a file with the button, by pasting or by drag and drop. Files are kept in `~/.cache/hameau/uploads` (`HAMEAU_UPLOADS`), mode `0600`. The service deletes those older than 30 days, then the oldest ones if the folder goes over 500 MB, but never an attachment a displayed conversation still mentions, never one less than an hour old, and never a file it didn't name itself.
- **Contact card** (ⓘ, "Mission details"):
  - the mission: its declared fields, or the row of the mission board matched by session id, with all its columns (status, branch, next step…);
  - the terminal's details (location, folder, source);
  - "See the terminal", which opens the ANSI output full size.
- An agent without a transcript (not Claude) shows its terminal directly.

## First names and seen sessions

Each agent gets a first name, given by the server and stored in `roster.json`, the same in every browser and across restarts. A session resumed with `claude --resume` keeps it. Rename an agent with ✎, in a conversation's header, the contact card, or the Bureau's panel. Opening a done session marks it as seen: it shows idle until its next change. See [First names](concepts.md#first-names) and [Interns](concepts.md#interns).

## Terminal

- The **Terminal** button in a conversation, or a click on an agent's screen: the pane's output **in color**, read in ANSI and replayed in xterm.js with **the pane's real number of columns**.
- A session Hameau doesn't drive (followed by its hooks only) is read-only: no reply box, no keys, no terminal.
- A session started by an application that answers it ([`HAMEAU_HOST`](declare.md#your-application-starts-the-sessions-and-answers-them)) says where to answer, for example "in francois".

## Notifications

The browser notifies you when an agent becomes *blocked* or finishes, and the number of blocked agents shows in the tab's title. The button in the top bar follows the permission:

- "Turn on notifications" asks for permission, then sends a test notification;
- "Notifications on": a click sends another test;
- "Notifications off": a click explains how to allow them.

A session with a host application never triggers a notification, a message or a sound: that application tells you.

In the desktop app, the app asks macOS for permission and sends the notifications. While the macOS banner waits for an answer, the button says "Waiting for your answer…" and a box shows where to click ("Options" → "Allow"). If you refused, the box offers "Open Settings".

## Links

The deep link `#agent=<id>` opens a conversation directly. Older `#pane=<pane_id>` links still work.

## Hire

The **Hire** button starts Claude Code (the interactive CLI, with your usual login) in a new tab of the herdr space "Hameau" (`HAMEAU_HIRE_SPACE`), in the folder you choose, with an optional name and first message. The new agent comes in through the Traverse. Hiring needs herdr. Without it, start `claude` in a terminal: the session shows up through its hooks.

## Interface language

French or English, in **Settings**. The choice applies to **every window on the machine**: each browser and the desktop app have their own storage, so the local service remembers it (`"lang"` in `config.json`).

- Order, for the Bureau: `?lang=fr` or `?lang=en` in the address, then the choice the service remembers, then this browser's (`localStorage`), then the `hameau_lang` cookie, then the system language.
- The service writes its choice on the page it serves (a `data-hameau-lang` attribute on the page's root element): the page shows in the right language at once, without flashing another one. It is an attribute, not a script, so the content security policy stays the same.
- Choosing a language saves it in this browser and sends it to the service (action `set_lang`). Other open windows switch at once, except those whose address carries `?lang=`.
- A browser where a language was already chosen sends it once to the service while the service remembers none.
- `config.json` is your file (you write your mission boards there). If it exists but is not a valid JSON object (a missing comma…), Hameau never replaces it. The language, the sign's name and the default building name are then not saved (the action answers `400`, code `configUnreadable`), the page keeps its language to itself, and the log says so once per version of the file. Once you fix the file, everything works again.
- The language stays on the machine: it is never sent to a team server.
