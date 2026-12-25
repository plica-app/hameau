// The consent shown before missions are turned on for a link (docs/spec/missions.md, "Turning missions
// on, on the machine"): what will leave the machine, what a request can and cannot do, and the
// residual risks R1 to R4. The Bureau and the `hameau missions enable` command show this exact text.
//
// The consent is tied to this wording: change a word, raise MISSIONS_CONSENT_VERSION, and every link
// where missions were on must be confirmed again (an earlier consent is never widened in silence).
// Plain text only: line breaks, no backslash, no markup (the command prints it as is).

export const MISSIONS_CONSENT_VERSION = 1;

export const MISSIONS_CONSENT: Record<"fr" | "en", string> = {
  fr: [
    "Accepter les missions de ce lien",
    "",
    "Ce serveur pourra te demander de démarrer une session d'agent (Claude Code, Codex ou Grok) sur un ticket Jira, sur cette machine, dans un des dossiers que tu choisis ici. Rien ne démarre sans que tu l'acceptes, ici, sur une carte qui montre ce qui va se passer.",
    "",
    "Ce qui sort de la machine, vers ce serveur seulement : pour chaque dossier choisi, un identifiant opaque, le libellé que tu lui donnes, les préfixes de tickets acceptés, les outils acceptés parmi ceux installés et si François peut les recevoir. Puis le statut de chaque demande, sous forme de code. Jamais le chemin ni le nom d'un dossier, ni la version d'un outil, ni un nom de compte, ni une sortie, ni une conversation.",
    "",
    "Ce qu'une demande peut choisir : un de ces dossiers, une clé de ticket, un outil, avec ou sans François. Jamais un prompt, un chemin, une branche, un mode, un modèle, un compte ni un argument : tout le reste est décidé sur cette machine, en lecture seule par défaut.",
    "",
    "Ce qui reste possible :",
    "- R1 : le texte du ticket et les fichiers CLAUDE.md ou AGENTS.md du dépôt peuvent orienter l'agent ;",
    "- R2 : un serveur compromis peut proposer un lancement plausible, que tu pourrais accepter ;",
    "- R3 : si tu passes une session Codex ou Grok en écriture, l'outil exécute sans demander ce que son bac à sable permet ;",
    "- R4 : tes propres règles « autoriser » de ~/.claude (et leurs équivalents pour les autres outils) s'appliquent.",
    "",
    "Tu peux tout couper à tout moment : ici, avec l'interrupteur d'urgence du Bureau, ou avec la commande « hameau missions off ».",
  ].join("\n"),
  en: [
    "Accept missions from this link",
    "",
    "This server will be able to ask you to start an agent session (Claude Code, Codex or Grok) on a Jira ticket, on this machine, in one of the folders you pick here. Nothing starts unless you accept it, here, on a card that shows what will happen.",
    "",
    "What leaves the machine, to this server only: for each folder you pick, an opaque id, the label you give it, the ticket prefixes it accepts, the tools it accepts among those installed, and whether Francois may receive them. Then the status of each request, as a code. Never a folder's path or name, a tool's version, an account name, any output or any conversation.",
    "",
    "What a request can choose: one of these folders, a ticket key, a tool, with or without Francois. Never a prompt, a path, a branch, a mode, a model, an account or an argument: everything else is decided on this machine, read-only by default.",
    "",
    "What remains possible:",
    "- R1: the ticket's text and the repository's CLAUDE.md or AGENTS.md files can steer the agent;",
    "- R2: a compromised server can propose a plausible launch, which you might accept;",
    "- R3: if you widen a Codex or Grok session to writing, the tool runs without asking whatever its sandbox allows;",
    "- R4: your own \"allow\" rules in ~/.claude (and the other tools' equivalents) apply.",
    "",
    "You can turn it all off at any time: here, with the Bureau's emergency switch, or with the command \"hameau missions off\".",
  ].join("\n"),
};
