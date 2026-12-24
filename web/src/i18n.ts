// French / English for the interface. No library: two dictionaries, `t(key, vars)`, and a hook so
// components re-render when the language changes.
//
// The language, in this order: `?lang=fr|en`, the choice the local service wrote on the page it
// served (`data-hameau-lang` on `<html>`: the Bureau only, see server/static.ts), localStorage
// `hameau:lang`, the `hameau_lang` cookie (set by the village site on the same origin), then the
// browser's language (fr* -> fr, else en).
// Choosing one in the interface writes localStorage and the cookie. The Bureau also tells the local
// service (web/src/langSync.ts), so every window of the machine follows; a page served elsewhere (a team
// server's viewer reusing this module) has no local service and never does.

import { useSyncExternalStore } from "react";
import { LANGS as ALL_LANGS, isLang, type Lang } from "../../shared/protocol.ts";

export type { Lang };
export const LANGS: readonly Lang[] = ALL_LANGS;

/** A text, or a singular/plural pair picked by `vars.n` ("{n}" is replaced like any variable). */
type Entry = string | { one: string; other: string };
export type Vars = Record<string, string | number>;

const fr = {
  // --- statuses
  "status.blocked": "Bloqué",
  "status.working": "En cours",
  "status.done": "Terminé",
  "status.idle": "Inactif",
  "status.unknown": "Inconnu",
  "phrase.working": "en train de travailler…",
  "phrase.blocked": "attend ta réponse",
  "phrase.done": "a terminé",
  "phrase.idle": "disponible",
  "phrase.unknown": "état inconnu",
  "control.piloted": "pilotée",
  "control.observed": "observée",
  "control.free": "autonome",

  // --- dates
  "time.yesterday": "hier",
  "day.today": "Aujourd'hui",
  "day.yesterday": "Hier",

  // --- what an agent did before a message ("5 commandes · 2 lectures")
  "tool.bash": { one: "{n} commande", other: "{n} commandes" },
  "tool.read": { one: "{n} lecture", other: "{n} lectures" },
  "tool.edit": { one: "{n} édition", other: "{n} éditions" },
  "tool.write": { one: "{n} écriture", other: "{n} écritures" },
  "tool.search": { one: "{n} recherche", other: "{n} recherches" },
  "tool.agent": { one: "{n} sous-agent", other: "{n} sous-agents" },
  "tool.webfetch": { one: "{n} page web", other: "{n} pages web" },
  "tool.websearch": { one: "{n} recherche web", other: "{n} recherches web" },
  "tool.mcp": { one: "{n} appel MCP", other: "{n} appels MCP" },
  "tool.other": { one: "{n} outil", other: "{n} outils" },

  // --- common
  "common.close": "Fermer",
  "common.cancel": "Annuler",
  "common.save": "Enregistrer",
  "common.optional": "(facultatif)",
  "common.remove": "Retirer {label}",
  "common.file": "fichier",
  "common.readonly": "lecture seule",
  "lang.label": "Langue",
  "lang.switch": "Changer de langue",

  // --- App
  "app.focused": "Terminal mis au premier plan",
  "app.lostServer": "Connexion au service Hameau perdue, reconnexion…",
  "app.hostDown": "herdr, l'hôte des terminaux, ne répond pas",
  "app.hostNotRunning": "herdr, l'hôte des terminaux, ne tourne pas",
  "app.hostHow": "Sans lui, Hameau ne peut ni écrire à tes sessions ni en lancer de nouvelles. Lance-le avec",
  "app.hostHow2": "ou ouvre herdr : Hameau se reconnecte tout seul.",
  "app.unknownReason": "raison inconnue",
  "host.needed": "Il faut herdr, l'hôte des terminaux, qui ne tourne pas : lance « {cmd} » ou ouvre herdr, Hameau se reconnecte tout seul.",
  "app.hideBanner": "Masquer",
  "app.hideBannerTitle": "Masquer jusqu'à ce que herdr tourne de nouveau",
  "setup.herdrDown": "herdr : ne tourne pas",
  "setup.herdrUp": "herdr : tourne",
  "setup.herdrHow": "Lance",
  "readonly.hostDown": "Session en lecture seule : herdr, l'hôte des terminaux, ne tourne pas. Lance « {cmd} » ou ouvre herdr pour lui écrire.",
  "screen.hostDown": "Écran non lisible : herdr, l'hôte des terminaux, ne tourne pas. Lance « {cmd} » ou ouvre herdr.",
  "convs.hire": "Embaucher",
  "convs.startHint": "Pour en lancer une sans herdr : claude dans un terminal, elle apparaît ici grâce aux hooks.",
  "app.loading": "Chargement du village…",
  "app.failedKeep": "{msg}. Les conversations restent disponibles à gauche.",
  "app.hideConvs": "Masquer les conversations",
  "app.allConvs": "Toutes les conversations",
  "app.convs": "Conversations",
  "app.hireTitle": "Lancer une nouvelle session Claude Code",
  "app.hiring": "Lancement de Claude Code…",
  "app.hire": "Embaucher",
  "app.settingsTitle": "Hooks Claude Code et village",
  "app.settings": "Réglages",
  "notif.blocked": "{who} attend une réponse",
  "notif.done": "{who} a terminé",

  // --- top bar
  "top.notifTitle": "Notification quand un agent est bloqué ou a terminé",
  "top.notif": "Activer les notifications",
  "top.notifOn": "Notifications activées",
  "top.notifOnTitle": "Les notifications sont activées. Cliquer pour en recevoir une d'essai.",
  "top.notifOff": "Notifications coupées",
  "top.notifOffTitle": "Les notifications sont refusées. Cliquer pour savoir comment les activer.",
  "top.notifHelpApp": "macOS ne laisse pas {app} t'envoyer de notifications. Pour les activer : Réglages Système → Notifications → {app} → Autoriser les notifications. Ce bouton se met à jour quand tu reviens ici.",
  "top.notifPending": "En attente de ta réponse…",
  "top.notifPendingHelp": "macOS vient d'afficher une bannière en haut à droite de l'écran : « {app} — Notifications ». Ouvre « Options » sur cette bannière, puis choisis « Autoriser ».",
  "top.notifPendingGone": "Bannière disparue sans réponse ? Ouvre les Réglages, puis active « Autoriser les notifications ».",
  "top.notifOpenSettings": "Ouvrir les Réglages",
  "top.notifHelpWeb": "Ton navigateur bloque les notifications de cette page. Autorise-les dans les réglages du site (l'icône à gauche de l'adresse), puis reviens ici. Sur Mac, vérifie aussi Réglages Système → Notifications → ton navigateur.",
  "top.notifHelpClose": "Compris",
  "notif.testTitle": "Les notifications d'Hameau sont activées",
  "notif.testBody": "Tu seras prévenu quand un agent attend ta réponse ou a terminé.",
  "top.connected": "connecté",
  "top.disconnected": "déconnecté",

  // --- conversation list
  "convs.aria": "Conversations",
  "convs.pinned": "Épinglé",
  "convs.warn": "{n} orchestrateurs actifs : ils partagent le même tableau de missions.",
  "convs.missions": "Missions",
  "convs.empty": "Aucun autre agent en cours.",
  "convs.you": "Toi : ",
  "convs.noTranscript": "Pas de transcript : terminal seulement",
  "convs.working": "en train de travailler",

  // --- first name
  "name.aria": "Prénom de l'agent",
  "name.rename": "Renommer",
  "name.renameX": "Renommer {name}",

  // --- chat
  "chat.aria": "Conversation {name}",
  "chat.close": "Fermer la conversation",
  "chat.terminalTitle": "Voir le terminal en couleur",
  "chat.terminal": "Terminal",
  "chat.details": "Détails de la mission",
  "chat.noTranscriptTerm": "Pas de transcript Claude pour cet agent : voici son terminal.",
  "chat.noTranscript": "Pas de transcript Claude pour cet agent.",
  "chat.loading": "Chargement de la conversation…",
  "chat.unreadable": "Transcript illisible : {error}",
  "chat.sending": "envoi…",
  "chat.workingAria": "En train de travailler : voir les commandes en cours",
  "chat.events": { one: "{n} événement", other: "{n} événements" },
  "chat.eventsTitle": "Événements",
  "chat.jump": "Nouveaux messages ↓",
  "chat.readonly": "Session en lecture seule.",
  "chat.suggested": "Réponses suggérées",
  "chat.quick": "Réponse rapide",
  "chat.waits": "L'agent attend une réponse.",
  "chat.seeScreen": "Voir l'écran",
  "chat.pasted": { one: "🖼 image collée dans le terminal", other: "🖼 {n} images collées dans le terminal" },
  "chat.notSent": "Non envoyé : {error}",
  "chat.compacted": "Contexte résumé, la conversation continue",
  "composer.fileErr": "{name} : {msg}",
  "composer.attach": "Joindre un fichier",
  "composer.attachTitle": "Joindre un fichier (ou colle / glisse-dépose)",
  "composer.placeholder": "Écrire à {name}…  (Entrée pour envoyer, Maj+Entrée pour une ligne)",
  "composer.send": "Envoyer",
  "composer.uploading": "Envoi des fichiers…",
  "reply.mergeOk": "Ok pour le merge",
  "reply.mergeOkValue": "Ok pour le merge.",
  "reply.mergeHold": "Attends, ne merge pas",
  "reply.mergeHoldValue": "Attends, ne merge pas pour l'instant.",

  // --- details panel
  "info.aria": "Détails",
  "info.session": "session {control}",
  "info.seeTerminal": "Voir le terminal",
  "info.focus": "Mettre au premier plan",
  "info.mission": "Mission",
  "info.sessionTitle": "Session",
  "info.place": "Emplacement",
  "info.folder": "Dossier",
  "info.source": "Source",
  "info.hooks": "hooks Claude Code",
  "activity.aria": "Activité du message",
  "activity.back": "Revenir aux détails",
  "activity.live": "En cours",
  "activity.before": "Avant le message de {time}",
  "activity.none": "Aucune commande",
  "activity.noCommand": "L'agent a répondu sans lancer de commande.",
  "activity.error": "en erreur",
  "activity.liveNote": "Se met à jour pendant que l'agent travaille.",

  // --- terminal
  "term.aria": "Terminal {title}",
  "term.follow": "suivre",
  "term.readError": "Lecture impossible : {error}",
  "term.frozen": "défilement figé",

  // --- hire
  "hire.arrives": "{name} arrive par la Traverse…",
  "hire.newcomer": "Une nouvelle recrue",
  "hire.failed": "Embauche impossible : {error}",
  "hire.aria": "Embaucher un agent",
  "hire.title": "Embaucher un agent Claude Code",
  "hire.folder": "Dossier",
  "hire.folderPlaceholder": "~/dev/mon-projet",
  "hire.name": "Nom",
  "hire.first": "Premier message",
  "hire.submit": "Embaucher",

  // --- settings
  "setup.title": "Réglages",
  "setup.hooksCardTitle": "Installer les hooks",
  "setup.hooksCardText": "Pour voir tes agents en direct, ce qu'ils font et quand ils t'attendent, Hameau ajoute un petit hook à Claude Code. Tes autres hooks sont conservés et rien ne sort de ta machine.",
  "setup.later": "Plus tard",
  "setup.directMore": "Ce que cette option envoie exactement",
  "setup.lookTitle": "Enseigne et style",
  "setup.notInstalled": "Pas installés",
  "setup.agoNone": "aucun événement reçu pour l'instant",
  "setup.agoS": "dernier événement il y a {n} s",
  "setup.agoMin": "dernier événement il y a {n} min",
  "setup.agoH": "dernier événement il y a {n} h",
  "setup.hooks": "Hooks Claude Code",
  "setup.installed": "Installés",
  "setup.hooksNote": "Chaque session Claude Code prévient Hameau de ce qu'elle fait. Les sessions déjà ouvertes les prennent à leur prochain démarrage.",
  "setup.hooksRemoved": "Hooks retirés.",
  "setup.remove": "Retirer",
  "setup.hooksIntro1": "Pour voir tes agents en direct (ce qu'ils font, quand ils t'attendent), Hameau ajoute un petit hook à Claude Code, dans",
  "setup.hooksIntro2": ". Tes autres hooks sont conservés, une sauvegarde est faite avant, et rien ne sort de ta machine.",
  "setup.hooksInstalled": "Hooks installés.",
  "setup.install": "Installer les hooks",
  "setup.villages": "Mes villages",
  "setup.villagesNote": "Chaque village ne voit que les agents qui travaillent dans les dossiers que tu choisis. Seuls leurs prénoms, statuts et activités partent, jamais leurs missions, chemins ou messages. Le Bureau, ici, montre toujours tout.",
  "setup.scopeSaved": "« {name} » : {scope}.",
  "setup.direct": "Envoyer aussi le ticket, l'attente et la consommation de chaque agent",
  "setup.directNote": "Cette option concerne cette machine. Si tu l'actives, ce village reçoit en plus, pour chaque agent publié, la clé du ticket trouvée dans le nom de sa branche git (par exemple DEMO-137, jamais le nom de la branche), s'il attend un humain (une autorisation, une décision ou une relecture) et depuis quand, et son dernier signe d'activité (arrondi à 5 minutes). Il reçoit aussi, par ticket et par jour, des chiffres de consommation : un montant en dollars arrondi au centime (le prix qu'auraient eu ces tokens au tarif public de l'API, même si tu as un abonnement), le nombre total de tokens, le nombre de tokens de modèles dont le prix n'est pas connu (leur montant n'est pas compté), et les minutes pendant lesquelles un agent travaillait. Jamais par session, jamais le nom du modèle. Seulement pour les préfixes de tickets que ce serveur dit accepter, et vers un serveur qui annonce prendre ces chiffres. Jamais de code, de fichier ni de conversation.",
  "setup.refused": "Le village refuse l'envoi (erreur {status}).",
  "setup.directOn": "« {name} » reçoit maintenant les tickets, les attentes et la consommation.",
  "setup.costsAsk": "Nouveau : cette option envoie aussi des chiffres de consommation par ticket (montant équivalent API, tokens, tokens de modèles au prix inconnu, minutes de travail). Tu l'avais activée avant : rien de ces chiffres n'est envoyé tant que tu ne confirmes pas.",
  "setup.costsConfirm": "Inclure la consommation",
  "setup.costsOn": "« {name} » reçoit maintenant aussi la consommation par ticket.",
  "setup.directOff": "« {name} » ne reçoit plus les tickets, les attentes ni la consommation.",
  "setup.published": { one: "{n} agent publié en ce moment", other: "{n} agents publiés en ce moment" },
  "setup.see": "voir",
  "setup.folders": "Dossiers…",
  "setup.unlinked": "« {name} » ne reçoit plus rien.",
  "setup.unlink": "Délier",
  "setup.enterCode": "Entre ce code sur le site : ",
  "setup.openCode": "Ouvrir la page du code",
  "setup.codeNote": "(le serveur te demande de te connecter). Cette fenêtre se met à jour toute seule.",
  "setup.failed": "Échec : {error}",
  "setup.link": "Relier un village",
  "setup.linkSubmit": "Relier",
  "setup.buildingName": "Nom du bâtiment",
  "setup.buildingPlaceholder": "L'atelier",
  "setup.village": "Village",
  "setup.villageHint": "(adresse https:// donnée par ton serveur d'équipe)",
  "scope.label": "Dossiers publiés",
  "scope.none": "aucun : rien ne sera publié",
  "scope.all": "＋ tout ~",
  "scope.addPlaceholder": "Ajouter un dossier : ~/dev/mon-projet",
  "scope.except": "Sauf",
  "scope.excludePlaceholder": "Exclure un sous-dossier (facultatif)",
  "scope.descNone": "aucun dossier : rien n'est publié",
  "scope.descHome": "tout ton dossier personnel",
  "scope.descExcept": "{inc} (sauf {exc})",
  "pack.cosy": "Hameau (villageois)",
  "pack.classic": "Classique (mannequins)",
  "setup.signSaved": "Enseigne : {brand}",
  "setup.sign": "Nom sur l'enseigne",
  "setup.signHint": "(vide : le nom de ton bâtiment)",
  "setup.style": "Style du hameau",
  "setup.packForced": "Imposé par l'adresse (?pack={id}).",
  "brand.default": "Mon hameau",
  "account.mine": "Mon compte",
  "account.note": "Décrit par le serveur relié. Hameau lui-même ne verrouille rien.",
  "account.open": "Voir mon compte",

  // --- errors and reasons sent by the daemon (code + params)
  "err.unknownAgent": "agent inconnu : {id}",
  "err.readOnly": "{first} est en lecture seule (session lancée hors d'un hôte que Hameau pilote)",
  "err.noFolder": "dossier introuvable : {path}",
  "err.notFolder": "ce n'est pas un dossier : {path}",
  "err.scopeEmpty": "choisis au moins un dossier à publier",
  "err.scopeFolder": "dossier non accepté : {path}. Donne un chemin complet, comme C:\\dev\\projet ou ~\\dev\\projet, sans « .. » ni dossier réseau",
  "err.serverUrlMissing": "donne l'adresse du serveur d'équipe (https://…)",
  "err.tooLarge": "trop volumineux (max {mb} Mo)",
  "err.emptyName": "prénom vide",
  "err.unknownLink": "liaison inconnue",
  "err.noTranscript": "transcript introuvable",
  "err.emptyFile": "fichier vide",
  "err.fileType": "type de fichier non accepté : {name}",
  "err.codeExpired": "code expiré, recommence",
  "err.configUnreadable": "{path} n'est pas un objet JSON valide : le fichier est laissé tel quel, corrige-le pour enregistrer ce réglage",
  "hosted.in": "dans {host}",
  "hosted.reply": "Réponds dans {host} : cette session y a été lancée, Hameau la montre sans lui écrire.",
  "hosted.screen": "Écran non lisible depuis Hameau : cette session se suit dans {host}.",
  "info.app": "Application",
  "info.origin": "Origine",
  "info.originMission": "mission (lancée par Hameau après ta confirmation sur la carte)",
  "readonly.host": "Session en lecture seule : lancée hors d'un hôte que Hameau pilote.",

  // --- 3D office
  "o3.unavailable": "3D indisponible : {error}",
  "o3.weatherOn": "Météo réelle activée : le ciel suit le temps qu'il fait chez toi.",
  "o3.weatherAsking": "Météo réelle : Hameau demande ta position, une seule fois. Elle est arrondie à ~1 km et ne sert qu'à demander le temps à Open-Meteo.",
  "o3.weatherNoPlace": "📍 sans position",
  "o3.weatherDeniedApp": "Position refusée : la météo reste éteinte. Pour l'activer : Réglages Système → Confidentialité et sécurité → Service de localisation → Hameau, puis clique à nouveau.",
  "o3.weatherDeniedWeb": "Position refusée par le navigateur : la météo reste éteinte. Autorise la position pour cette page dans les réglages du site, puis clique à nouveau.",
  "o3.weatherUnavailable": "Position introuvable pour l'instant : la météo reste éteinte. Clique pour réessayer.",
  "o3.clockTitle": "Heure réelle : le ciel et la lumière la suivent",
  "o3.weatherOnTitle": "Météo réelle (Open-Meteo, position arrondie à ~1 km). Cliquer pour la couper.",
  "o3.weatherOffTitle": "Activer la météo réelle : ta position (arrondie à ~1 km) est envoyée à Open-Meteo.",
  "o3.weather": "📍 météo",
  "o3.go": "aller →",
  "o3.zoomIn": "Zoomer",
  "o3.zoomOut": "Dézoomer",
  "o3.recenter": "Recentrer",
  "o3.find": "Aller à un agent",
  "o3.findTitle": "Aller à un agent ( / )",
  "o3.soundOff": "Couper les sons",
  "o3.soundOn": "Activer les sons",
  "o3.soundOnTitle": "Activer les sons (la Traverse, questions, fêtes, ambiance)",
  "o3.tvOff": "Quitter le mode TV",
  "o3.tvOn": "Mode TV : plein écran, caméra qui tourne",
  "o3.about": "À propos de {first} ({name}) : ",
  "bubble.ask": "{first} attend ta réponse",
  "bubble.msg": "{first} t'a écrit",
  "dlg.via": "Passer par {first}",
  "dlg.conversation": "Conversation",
  "dlg.sent": "Envoyé à {first}",
  "dlg.question": "Une question t'attend.",
  "dlg.aria": "Dialogue avec {first}",
  "dlg.session": " · session {control}",
  "dlg.by": " par {first}",
  "dlg.closeEsc": "Fermer (Échap)",
  "dlg.piloted": "◆ Cette session est pilotée par {who} : tes consignes passent par lui.",
  "dlg.theOrchestrator": "l'orchestrateur",
  "dlg.replyPlaceholder": "Répondre à {first}…",
  "dlg.send": "Envoyer ↵",
  "finder.aria": "Aller à un agent",
  "finder.placeholder": "Aller à… (prénom ou mission)",
  "finder.none": "Personne de ce nom",
  "finder.help": "Entrée : y aller · ⇧ Entrée : lui parler · Échap : fermer",
  "register.title": "Registre de l'accueil",
  "register.empty": "Rien à signaler pour l'instant. Paulette s'ennuie.",
  "screen.aria": "Écran de {first}",
  "screen.ctx": "Contexte utilisé",
  "screen.unreadable": "Écran non lisible depuis Hameau (session suivie par les hooks).",
  "screen.refresh": "lecture seule · rafraîchi toutes les 2 s",
  "screen.talk": "Lui parler",
  "screen.openTerminal": "Ouvrir le terminal",
  // the register (engine events)
  "ev.compact": "{first} a compacté sa mémoire ♻",
  "ev.blocked": "{first} attend une réponse",
  "ev.doneMission": "{first} a terminé sa mission 🎉",
  "ev.doneTask": "{first} a fini une grosse tâche 🎉",
  "ev.visit": "{boss} passe voir {first}",
  "ev.arrive": "{first} arrive en stage chez {parent} ({role})",
  "ev.report": "{first} rend son rapport à {boss}",
  "ev.leave": "{first} repart par la Traverse",
  // drawn in the scene
  "scene.modelsMissing": "Modèles 3D introuvables : {error}",
  "scene.reception": "accueil",
  "scene.team": "équipe",
  "scene.orchestrator": "orchestrateur",
  "scene.theOrchestrator": "L'orchestrateur",
  "scene.breakRoom": "Salle de repos",
  "scene.breakRoomSub": "café · canapés",
  "scene.coffeeBreak": "Pause café",
  "scene.openSpace": "Open space",
  "scene.headOffice": "Direction",
  "scene.employee": "Employée du mois",
  "scene.pool": "PISCINE · ON NE COURT PAS",
  "scene.earth": "Centre de la Terre · −6371 km",
  "scene.servers": "salle des serveurs · hantée",
  "scene.chocolate": "Chocolaterie · accès réservé",
  "scene.certificate": "Certificat officiel",
  "scene.works1": "Ça marche",
  "scene.works2": "sur ma machine",
  "scene.paused": "en pause ☕",
  "scene.screenWorking": "EN COURS",
  "scene.screenBlocked": "ATTEND UNE RÉPONSE",
  "scene.screenDone": "TERMINÉ",
  "scene.screenIdle": "EN VEILLE",
  "scene.question": "Une question attend",
  "scene.boardTeam": "Missions · {team}",
  "scene.board": "Missions en cours",
  "scene.boardEmpty": "Rien en cours",
  "scene.boardMore": "+ {n} autres",
  "scene.interns": { one: "{n} stagiaire au sous-sol", other: "{n} stagiaires au sous-sol" },
  "scene.piloted": "pilotée par l'orchestrateur",
  "scene.ctx": "Contexte : {pct} % ({used}k / {max}k tokens)",
  "scene.internOf": "{first} · stagiaire de {parent} ({role})",
  "scene.internsAlso": "Aussi ici : {names}",
  "scene.internDone": "✓ fini",

  // --- the village
  // {settings} and {villages}: the Bureau's own labels (app.settings, setup.villages), so the path stays exact.
  // A shared village: « Mes machines visibles ici » is the section's title on the village's page of the site.
  "act.read": "lit du code",
  "act.search": "cherche",
  "act.write": "écrit",
  "act.test": "lance les tests",
  "act.git": "fait du git",
  "act.build": "compile",
  "act.web": "lit le web",
  "act.mcp": "utilise un outil",
  "act.ask": "attend une réponse",
  // --- lock screen (local token)
  "lock.opening": "Ouverture de Hameau…",
  "lock.title": "Ouvre Hameau depuis ton terminal",
  "lock.intro": "Cette page ne peut pas s'ouvrir seule : Hameau protège tes conversations et tes terminaux par un jeton que seul ton compte peut lire. Ouvre-la depuis un terminal :",
  "lock.alternatives": "Ou : npm run open dans le dossier de Hameau, ou l'app de bureau. Une fois ouverte, cette adresse marche directement dans ce navigateur.",
  "lock.expired": "Ta session a pris fin (plus de 7 jours, ou tous les navigateurs ont été déconnectés).",
  "lock.loggedOut": "Tu es déconnecté de ce navigateur.",
  "lock.never": "Hameau ne te demandera jamais de coller ton jeton dans une page.",
  "setup.security": "Sécurité",
  "setup.securityNote": "Cette page reste ouverte 7 jours au plus. « Déconnecter tous les navigateurs » change le jeton local : chaque navigateur devra être rouvert avec hameau open.",
  "setup.logout": "Se déconnecter",
  "setup.logoutAll": "Déconnecter tous les navigateurs",
  "lock.codeInvalid": "Ce lien d'ouverture a expiré ou a déjà servi : relance hameau open.",
  "lock.unreachable": "Le service Hameau ne répond pas.",
  "setup.hooksOutdated": "Un hook ou une commande hameau d'une ancienne version vient d'être refusé (il n'envoie pas le jeton local) : réinstalle les hooks.",
  "setup.insecure": "Adresse en http:// : rien n'est envoyé à ce village (le jeton partirait en clair). Délie-le et relie la machine en https://.",
  "setup.personalName": "Ce nom reprend le nom de ta machine ou de ton compte, et il est publié dans le village.",
  "setup.rename": "Renommer",
  "setup.renamed": "Bâtiment renommé « {name} ».",
  // --- missions (docs/spec/missions.md), MI-4
  "missions.title": "Missions",
  "missions.note": "Désactivées par défaut. Si tu les acceptes, ce serveur pourra te proposer de démarrer un agent sur un ticket, dans un des dossiers choisis ici ; rien ne démarre sans ton accord sur cette machine.",
  "missions.accept": "Accepter les missions de ce lien",
  "missions.stateOn": "acceptées",
  "missions.stateOff": "désactivées",
  "missions.read": "Lire ce que cela implique et confirmer",
  "missions.confirm": "J'ai lu : accepter les missions de ce lien",
  "missions.stop": "Ne plus accepter les missions",
  "missions.on": "« {name} » : missions acceptées.",
  "missions.off": "« {name} » : missions refusées, ce qui avait été annoncé est retiré.",
  "missions.insecure": "Missions impossibles sur une liaison http://, même locale : relie la machine en https://.",
  "missions.unsupported": "Ce serveur ne propose pas les missions (ou ne donne pas son propriétaire).",
  "missions.alertOwner": "Missions coupées : ce lien appartient maintenant à un autre compte du serveur. Vérifie avant de les accepter à nouveau.",
  "missions.alertLocked": "Missions verrouillées après trop de refus ou de demandes invalides. Tu peux les accepter à nouveau ici.",
  "missions.reconfirm": "Le texte des missions a changé : elles sont coupées tant que tu ne l'as pas relu et confirmé.",
  "missions.workspaces": "Dossiers autorisés",
  "missions.noWorkspace": "Aucun dossier : aucune mission ne peut arriver.",
  "missions.add": "Ajouter un dossier",
  "missions.folder": "Dossier, parmi ceux publiés sur ce lien",
  "missions.label": "Libellé envoyé au serveur (jamais le nom du dossier)",
  "missions.prefixes": "Préfixes de tickets acceptés, séparés par des virgules",
  "missions.tools": "Outils acceptés",
  "missions.francois": "François peut recevoir ces missions",
  "missions.notInstalled": "non installé",
  "missions.edit": "Modifier",
  "missions.remove": "Retirer",
  "missions.saved": "Dossier « {label} » enregistré.",
  "missions.removed": "Dossier retiré : il n'est plus annoncé.",
  "missions.unannouncedScope": "Non annoncé : ce dossier n'est plus dans ceux publiés sur ce lien.",
  "missions.unannouncedTools": "Non annoncé : aucun de ses outils n'est installé.",
  "missions.machine": "Missions sur cette machine",
  "missions.halt": "Interrupteur d'urgence : couper les missions partout",
  "missions.haltNote": "Coupe les missions de tous les liens d'un coup, et retire ce qui avait été annoncé. Le relâcher ne rallume aucun lien.",
  "missions.halted": "Interrupteur d'urgence enclenché : les missions sont coupées sur tous les liens.",
  "missions.release": "Relâcher l'interrupteur",
  "missions.haltOn": "Missions coupées sur tous les liens.",
  "missions.haltOff": "Interrupteur relâché. Aucun lien n'est rallumé.",
  "missions.limits": "Limites locales",
  "missions.limitSessions": "Sessions distantes en même temps",
  "missions.limitCards": "Cartes de confirmation par heure",
  "missions.limitRefusals": "Refus de suite avant verrouillage",
  "missions.limitsSaved": "Limites enregistrées.",
  "missions.toolsFound": "Outils trouvés sur cette machine (sans rien exécuter) : {list}",
  "missions.toolsNone": "Aucun outil d'agent trouvé à ses emplacements habituels.",
  "missions.journal": "Journal des demandes",
  "missions.journalHide": "Masquer le journal",
  "missions.journalEmpty": "Aucune demande reçue sur ce lien.",
  "missions.journalLocked": "Voici les demandes reçues avant le verrouillage. Relis-les avant de réactiver les missions.",
  "missions.francoisUntrusted": "Le pipe de François n'était pas servi par ton compte : aucune demande ne lui a été remise. Ferme les programmes que tu ne connais pas, puis relance François.",
  "missionCard.title": "Une session est demandée sur cette machine",
  "missionCard.titleFrancois": "Une session est demandée, à confirmer dans François",
  "missionCard.who": "Demandé par",
  "missionCard.ticket": "Ticket",
  "missionCard.folder": "Dossier",
  "missionCard.tool": "Outil",
  "missionCard.time": "Reçu",
  "missionCard.timeValue": "à {at}, expire dans {left}",
  "missionCard.inFrancois": "En attente de ta réponse dans François. Rien ne démarre sans elle.",
  "missionCard.noLauncher": "Cette version de Hameau ne lance pas encore de session : tu peux seulement refuser. Rien ne démarre.",
  "missionCard.refuse": "Refuser",
  "missionCard.refused": "Demande refusée : rien n'a démarré.",
  "missionCard.start": "Démarrer",
  "missionCard.startWait": "Démarrer (dans {s} s)",
  "missionCard.started": "Lancement demandé : la session s'ouvre dans une nouvelle fenêtre si rien n'a changé.",
  "missionCard.startRefused": "Cette carte n'est plus à jour : rien n'a démarré.",
  "missionCard.commit": "Commit",
  "missionCard.fromRepo": "texte venant du dépôt : {author}, {date}, « {subject} »",
  "missionCard.branch": "Branche créée",
  "missionCard.worktree": "Dossier de travail",
  "missionCard.program": "Programme",
  "missionCard.account": "Compte (configuration de l'outil)",
  "missionCard.mode": "Mode effectif",
  "missionCard.modePlan": "lecture seule (Claude Code, mode plan)",
  "missionCard.modeReadOnly": "lecture seule (bac à sable de Codex)",
  "missionCard.command": "Commande exacte",
  "missionCard.firstMessage": "Premier message",
  "missionCard.disabled": "Coupé pour cette session : hooks, réglages et serveurs MCP du dépôt. Son CLAUDE.md et son AGENTS.md ne sont pas chargés d'office ; l'agent peut les lire comme tout fichier du dossier.",
  "missionCard.commandsAsk": "Te seront demandés dans la session, même si une de tes règles les autorise : chaque commande (Bash, PowerShell, tâche de fond…), chaque modification de fichier, chaque accès au web (WebFetch, WebSearch), chaque sous-agent et chaque skill.",
  "missionCard.kept": "Les outils de lecture de Claude Code restent dans le dossier de travail (plus les fichiers de cette session : plan, conversation, résultats d'outils). Dans {where}, l'agent peut aussi lire sans te demander ton CLAUDE.md et les dossiers skills, rules, commands, agents et plugins (dans plugins, sauf data, store, marketplaces et les fichiers .json à sa racine) : n'y laisse aucun secret. La mémoire que Claude Code garde pour ce dépôt est coupée. Refusés : joindre tes autres sessions, déplacer cette session dans un autre worktree, planifier, notifier, publier, les outils MCP. Une commande que tu approuves n'est pas tenue par ces limites.",
  "missionCard.resume": "Reprise à la main (claude --resume), c'est une session ordinaire : ces règles n'y sont plus, et les réglages et hooks du dépôt s'y chargent sans nouvelle question, puisque tu as fait confiance à ce dépôt.",
  "missionCard.approvals": "La demande dans le terminal montre les commandes et les modifications, mais pas la consigne donnée à un sous-agent ni les arguments d'un skill ; chaque commande ou modification d'un sous-agent te sera demandée à son tour. Un sous-agent que tu approuves peut recevoir son propre worktree et sa branche, créés dans ton dépôt principal : la demande ne le montre pas. « Don't ask again » n'a pas d'effet dans cette session, mais écrit dans le dossier de travail une règle qui vaudra si tu la reprends à la main.",
  "missionCard.unshown": "Avant de répondre Yes, lis toute la demande : un fichier peut dépasser la fenêtre, remonte dans le terminal. « ↑ N more lines » : remonte lire le reste, ou réponds No. « cannot be shown in full », « not all shown », « places not shown » ou « [+N chars] » : réponds No, le reste n'est affiché nulle part et « Yes » l'exécuterait quand même. Hameau refuse déjà, sans te demander, ce que le terminal ne montrerait pas en entier : commande plus haute que la fenêtre, texte de plus de 400 lignes ou avec une ligne de plus de 1 900 caractères, accents empilés, caractères invisibles. Il ne peut pas tout voir.",
  "missionCard.trust": "Tu as déjà fait confiance à ce dépôt dans Claude Code. Si la question « Trust this repository? » s'affiche quand même, réponds non.",
  "missionCard.background": "N'envoie pas cette session en arrière-plan (/background) : ces règles la suivent, mais la protection de git décrite plus haut peut être perdue.",
  "missionCard.blockedTrust": "Rien ne peut démarrer : tu n'as pas encore décidé si Claude Code fait confiance à ce dépôt. Le « oui » vaut pour tout le dépôt, durablement : ses hooks et réglages se chargeront dans tes sessions ordinaires. Une mission ne le demande pas à ta place. Si tu connais son contenu, ouvre claude dans {folder} et réponds à sa question : cette carte se mettra à jour. Sinon, refuse.",
  "missionCard.blockedVersion": "Rien ne peut démarrer : les missions demandent Claude Code 2.1.357 ou plus récent, la version avec laquelle leurs protections ont été prouvées. Mets-le à jour (claude update), ou réinstalle-le s'il ne démarre pas : cette carte se mettra à jour. Sinon, refuse.",
  "missionCard.blockedHooks": "Rien ne peut démarrer : tes réglages Claude Code coupent tous les hooks (disableAllHooks), et une mission en a besoin d'un pour refuser une demande que le terminal ne peut pas montrer. Retire disableAllHooks de settings.json : cette carte se mettra à jour. Sinon, refuse.",
  "missionCard.allowRules": "Tes propres règles « autoriser » ({n} dans {where}) ne lèvent aucune de ces demandes ; tes autres réglages s'appliquent.",
  "missionCard.allowRulesNone": "Tes propres règles de {where} s'appliquent (aucune règle « autoriser » trouvée).",
  "missionCard.allowRulesUnknown": "Tes propres règles de {where} s'appliquent (illisibles ici).",
  "missionCard.gitFilters": "Dans la session, git ne lance aucun programme que nomme la configuration du dépôt ; tes filtres (git-lfs…), aides d'identifiants, pager et programmes de signature sont coupés aussi.",
  "missionCard.network": "Le réseau n'est pas bloqué : le bac à sable de Codex sous Windows ne le coupe pas.",
  "missionCard.codexTrust": "Codex peut demander de faire confiance à ce dossier : refusez. Accepté, il chargerait la configuration du dépôt (.codex/) et le dossier resterait de confiance.",
  "missionCard.ticketText": "Aucun texte du ticket n'est transmis : l'agent le lira par une commande ou un accès au web que tu approuveras.",
  "missionNotif.card": "Une session est demandée — à confirmer dans Hameau",
  "missionNotif.francois": "Une session est demandée — à confirmer dans François",
  "missionNotif.locked": "Missions verrouillées sur un lien — voir Hameau",
  "err.missionsInsecure": "missions refusées sur une liaison http:// (même locale) : relie la machine en https://",
  "err.missionsHalted": "l'interrupteur d'urgence des missions est enclenché : relâche-le d'abord",
  "err.missionsConsent": "le texte de consentement a changé : relis-le et confirme à nouveau",
  "err.missionsUnsupported": "ce serveur ne sert pas les missions (ou ne donne pas son propriétaire)",
  "err.missionsUnreachable": "le serveur n'a pas répondu à l'instant : réessaie une fois la machine en ligne",
  "err.missionsLimit": "{name} : un entier de {min} à {max}",
  "err.workspaceFolder": "dossier introuvable : {path}",
  "err.workspaceNetwork": "dossier réseau refusé : {path}",
  "err.workspaceScope": "ce dossier n'est pas dans les dossiers publiés sur ce lien : {path}",
  "err.workspaceDuplicate": "ce dossier est déjà autorisé sur ce lien",
  "err.workspaceMax": "16 dossiers au plus par lien",
  "err.workspaceLabel": "libellé : 1 à 40 caractères, sur une ligne",
  "err.workspacePrefixes": "préfixes de tickets : 1 à 16, une lettre puis 1 à 9 lettres ou chiffres (DEMO, OPS2…)",
  "err.workspaceProviders": "choisis au moins un outil",
  "err.unknownWorkspace": "dossier inconnu sur ce lien",
} satisfies Record<string, Entry>;

export type Key = keyof typeof fr;

const en: Record<Key, Entry> = {
  // --- lock screen (local token)
  "lock.opening": "Opening Hameau…",
  "lock.title": "Open Hameau from your terminal",
  "lock.intro": "This page can't open by itself: Hameau protects your conversations and terminals with a token only your account can read. Open it from a terminal:",
  "lock.alternatives": "Or: npm run open in Hameau's folder, or the desktop app. Once opened, this address works directly in this browser.",
  "lock.expired": "Your session ended (older than 7 days, or every browser was signed out).",
  "lock.loggedOut": "You are signed out of this browser.",
  "lock.never": "Hameau will never ask you to paste your token into a page.",
  "setup.security": "Security",
  "setup.securityNote": "This page stays open for 7 days at most. “Sign out every browser” changes the local token: each browser must be opened again with hameau open.",
  "setup.logout": "Sign out",
  "setup.logoutAll": "Sign out every browser",
  "lock.codeInvalid": "This opening link expired or was already used: run hameau open again.",
  "lock.unreachable": "The Hameau service does not answer.",
  "setup.hooksOutdated": "A hook or hameau command from an older version was just refused (it doesn't send the local token): reinstall the hooks.",
  "setup.insecure": "http:// address: nothing is sent to this village (the token would travel in clear). Unlink it and link the machine over https://.",
  "setup.personalName": "This name is your machine's or account's name, and it is published in the village.",
  "setup.rename": "Rename",
  "setup.renamed": "Building renamed “{name}”.",
  "status.blocked": "Blocked",
  "status.working": "Working",
  "status.done": "Done",
  "status.idle": "Idle",
  "status.unknown": "Unknown",
  "phrase.working": "working…",
  "phrase.blocked": "waiting for your answer",
  "phrase.done": "is done",
  "phrase.idle": "available",
  "phrase.unknown": "unknown state",
  "control.piloted": "piloted",
  "control.observed": "observed",
  "control.free": "autonomous",

  "time.yesterday": "yesterday",
  "day.today": "Today",
  "day.yesterday": "Yesterday",

  "tool.bash": { one: "{n} command", other: "{n} commands" },
  "tool.read": { one: "{n} read", other: "{n} reads" },
  "tool.edit": { one: "{n} edit", other: "{n} edits" },
  "tool.write": { one: "{n} write", other: "{n} writes" },
  "tool.search": { one: "{n} search", other: "{n} searches" },
  "tool.agent": { one: "{n} subagent", other: "{n} subagents" },
  "tool.webfetch": { one: "{n} web page", other: "{n} web pages" },
  "tool.websearch": { one: "{n} web search", other: "{n} web searches" },
  "tool.mcp": { one: "{n} MCP call", other: "{n} MCP calls" },
  "tool.other": { one: "{n} tool", other: "{n} tools" },

  "common.close": "Close",
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.optional": "(optional)",
  "common.remove": "Remove {label}",
  "common.file": "file",
  "common.readonly": "read-only",
  "lang.label": "Language",
  "lang.switch": "Change language",

  "app.focused": "Terminal brought to the front",
  "app.lostServer": "Lost connection to the Hameau service, reconnecting…",
  "app.hostDown": "herdr, the terminal host, does not answer",
  "app.hostNotRunning": "herdr, the terminal host, is not running",
  "app.hostHow": "Without it, Hameau can neither write to your sessions nor start new ones. Start it with",
  "app.hostHow2": "or open herdr: Hameau reconnects by itself.",
  "app.unknownReason": "unknown reason",
  "host.needed": "This needs herdr, the terminal host, which isn't running: start “{cmd}” or open herdr, Hameau reconnects by itself.",
  "app.hideBanner": "Hide",
  "app.hideBannerTitle": "Hide until herdr runs again",
  "setup.herdrDown": "herdr: not running",
  "setup.herdrUp": "herdr: running",
  "setup.herdrHow": "Start it with",
  "readonly.hostDown": "Read-only session: herdr, the terminal host, isn't running. Start “{cmd}” or open herdr to write to it.",
  "screen.hostDown": "Screen unreadable: herdr, the terminal host, isn't running. Start “{cmd}” or open herdr.",
  "convs.hire": "Hire",
  "convs.startHint": "To start one without herdr: claude in a terminal, it shows up here through the hooks.",
  "app.loading": "Loading the village…",
  "app.failedKeep": "{msg}. Your conversations are still available on the left.",
  "app.hideConvs": "Hide conversations",
  "app.allConvs": "All conversations",
  "app.convs": "Conversations",
  "app.hireTitle": "Start a new Claude Code session",
  "app.hiring": "Starting Claude Code…",
  "app.hire": "Hire",
  "app.settingsTitle": "Claude Code hooks and village",
  "app.settings": "Settings",
  "notif.blocked": "{who} is waiting for an answer",
  "notif.done": "{who} is done",

  "top.notifTitle": "Get notified when an agent is blocked or done",
  "top.notif": "Turn on notifications",
  "top.notifOn": "Notifications on",
  "top.notifOnTitle": "Notifications are on. Click to get a test one.",
  "top.notifOff": "Notifications off",
  "top.notifOffTitle": "Notifications are not allowed. Click to see how to turn them on.",
  "top.notifHelpApp": "macOS does not let {app} send you notifications. To turn them on: System Settings → Notifications → {app} → Allow notifications. This button updates when you come back here.",
  "top.notifPending": "Waiting for your answer…",
  "top.notifPendingHelp": "macOS just showed a banner at the top right of the screen: “{app} — Notifications”. Open “Options” on that banner, then choose “Allow”.",
  "top.notifPendingGone": "Banner gone without an answer? Open the settings, then turn on “Allow notifications”.",
  "top.notifOpenSettings": "Open Settings",
  "top.notifHelpWeb": "Your browser blocks notifications from this page. Allow them in the site settings (the icon left of the address), then come back here. On a Mac, also check System Settings → Notifications → your browser.",
  "top.notifHelpClose": "Got it",
  "notif.testTitle": "Hameau notifications are on",
  "notif.testBody": "You will hear about it when an agent waits for your answer or is done.",
  "top.connected": "connected",
  "top.disconnected": "disconnected",

  "convs.aria": "Conversations",
  "convs.pinned": "Pinned",
  "convs.warn": "{n} active orchestrators: they share the same mission board.",
  "convs.missions": "Missions",
  "convs.empty": "No other agent at work.",
  "convs.you": "You: ",
  "convs.noTranscript": "No transcript: terminal only",
  "convs.working": "working",

  "name.aria": "Agent's first name",
  "name.rename": "Rename",
  "name.renameX": "Rename {name}",

  "chat.aria": "Conversation {name}",
  "chat.close": "Close the conversation",
  "chat.terminalTitle": "See the terminal in color",
  "chat.terminal": "Terminal",
  "chat.details": "Mission details",
  "chat.noTranscriptTerm": "No Claude transcript for this agent: here is its terminal.",
  "chat.noTranscript": "No Claude transcript for this agent.",
  "chat.loading": "Loading the conversation…",
  "chat.unreadable": "Unreadable transcript: {error}",
  "chat.sending": "sending…",
  "chat.workingAria": "Working: see the commands in progress",
  "chat.events": { one: "{n} event", other: "{n} events" },
  "chat.eventsTitle": "Events",
  "chat.jump": "New messages ↓",
  "chat.readonly": "Read-only session.",
  "chat.suggested": "Suggested replies",
  "chat.quick": "Quick reply",
  "chat.waits": "The agent is waiting for an answer.",
  "chat.seeScreen": "See the screen",
  "chat.pasted": { one: "🖼 image pasted in the terminal", other: "🖼 {n} images pasted in the terminal" },
  "chat.notSent": "Not sent: {error}",
  "chat.compacted": "Context summarized, the conversation goes on",
  "composer.fileErr": "{name}: {msg}",
  "composer.attach": "Attach a file",
  "composer.attachTitle": "Attach a file (or paste / drag and drop)",
  "composer.placeholder": "Write to {name}…  (Enter to send, Shift+Enter for a new line)",
  "composer.send": "Send",
  "composer.uploading": "Uploading files…",
  "reply.mergeOk": "OK to merge",
  "reply.mergeOkValue": "OK to merge.",
  "reply.mergeHold": "Wait, don't merge",
  "reply.mergeHoldValue": "Wait, don't merge for now.",

  "info.aria": "Details",
  "info.session": "{control} session",
  "info.seeTerminal": "See the terminal",
  "info.focus": "Bring to the front",
  "info.mission": "Mission",
  "info.sessionTitle": "Session",
  "info.place": "Location",
  "info.folder": "Folder",
  "info.source": "Source",
  "info.hooks": "Claude Code hooks",
  "activity.aria": "Message activity",
  "activity.back": "Back to details",
  "activity.live": "In progress",
  "activity.before": "Before the {time} message",
  "activity.none": "No commands",
  "activity.noCommand": "The agent answered without running any command.",
  "activity.error": "failed",
  "activity.liveNote": "Updates while the agent works.",

  "term.aria": "Terminal {title}",
  "term.follow": "follow",
  "term.readError": "Cannot read: {error}",
  "term.frozen": "scrolling paused",

  "hire.arrives": "{name} is coming through the Traverse…",
  "hire.newcomer": "A new recruit",
  "hire.failed": "Could not hire: {error}",
  "hire.aria": "Hire an agent",
  "hire.title": "Hire a Claude Code agent",
  "hire.folder": "Folder",
  "hire.folderPlaceholder": "~/dev/my-project",
  "hire.name": "Name",
  "hire.first": "First message",
  "hire.submit": "Hire",

  "setup.title": "Settings",
  "setup.hooksCardTitle": "Install the hooks",
  "setup.hooksCardText": "To see your agents live, what they are doing and when they are waiting for you, Hameau adds a small hook to Claude Code. Your other hooks are kept and nothing leaves your machine.",
  "setup.later": "Later",
  "setup.directMore": "What this option sends, exactly",
  "setup.lookTitle": "Sign and style",
  "setup.notInstalled": "Not installed",
  "setup.agoNone": "no event received yet",
  "setup.agoS": "last event {n} s ago",
  "setup.agoMin": "last event {n} min ago",
  "setup.agoH": "last event {n} h ago",
  "setup.hooks": "Claude Code hooks",
  "setup.installed": "Installed",
  "setup.hooksNote": "Every Claude Code session tells Hameau what it is doing. Sessions already open pick them up at their next start.",
  "setup.hooksRemoved": "Hooks removed.",
  "setup.remove": "Remove",
  "setup.hooksIntro1": "To see your agents live (what they are doing, when they are waiting for you), Hameau adds a small hook to Claude Code, in",
  "setup.hooksIntro2": ". Your other hooks are kept, a backup is made first, and nothing leaves your machine.",
  "setup.hooksInstalled": "Hooks installed.",
  "setup.install": "Install the hooks",
  "setup.villages": "My villages",
  "setup.villagesNote": "Each village only sees the agents working in the folders you choose. Only their first names, statuses and activities are sent, never their missions, paths or messages. The Office, here, always shows everything.",
  "setup.scopeSaved": "“{name}”: {scope}.",
  "setup.direct": "Also send each agent's ticket, wait and consumption",
  "setup.directNote": "This option applies to this machine. If you turn it on, this village also receives, for each published agent, the ticket key found in the name of its git branch (for example DEMO-137, never the branch name itself), whether it is waiting for a human (a permission, a decision or a review) and since when, and its last sign of activity (rounded to 5 minutes). It also receives, per ticket and per day, consumption numbers: an amount in dollars rounded to the cent (what those tokens would have cost at the public API price, even if you are on a subscription), the total number of tokens, the number of tokens from models whose price is not known (their amount is not counted), and the minutes during which an agent was working. Never per session, never the model name. Only for the ticket prefixes this server says it accepts, and to a server that says it takes these numbers. Never code, files or conversations.",
  "setup.refused": "The village refuses the upload (error {status}).",
  "setup.directOn": "“{name}” now receives tickets, waits and consumption.",
  "setup.costsAsk": "New: this option also sends consumption numbers per ticket (API-equivalent amount, tokens, tokens from models with an unknown price, working minutes). You turned it on before: none of these numbers is sent until you confirm.",
  "setup.costsConfirm": "Include consumption",
  "setup.costsOn": "“{name}” now also receives consumption per ticket.",
  "setup.directOff": "“{name}” no longer receives tickets, waits or consumption.",
  "setup.published": { one: "{n} agent published right now", other: "{n} agents published right now" },
  "setup.see": "view",
  "setup.folders": "Folders…",
  "setup.unlinked": "“{name}” no longer receives anything.",
  "setup.unlink": "Unlink",
  "setup.enterCode": "Enter this code on the site: ",
  "setup.openCode": "Open the code page",
  "setup.codeNote": "(the server asks you to sign in). This window updates by itself.",
  "setup.failed": "Failed: {error}",
  "setup.link": "Link a village",
  "setup.linkSubmit": "Link",
  "setup.buildingName": "Building name",
  "setup.buildingPlaceholder": "The workshop",
  "setup.village": "Village",
  "setup.villageHint": "(the https:// address your team server gives you)",
  "scope.label": "Published folders",
  "scope.none": "none: nothing will be published",
  "scope.all": "＋ all of ~",
  "scope.addPlaceholder": "Add a folder: ~/dev/my-project",
  "scope.except": "Except",
  "scope.excludePlaceholder": "Exclude a subfolder (optional)",
  "scope.descNone": "no folder: nothing is published",
  "scope.descHome": "your whole home folder",
  "scope.descExcept": "{inc} (except {exc})",
  "pack.cosy": "Hamlet (villagers)",
  "pack.classic": "Classic (mannequins)",
  "setup.signSaved": "Sign: {brand}",
  "setup.sign": "Name on the sign",
  "setup.signHint": "(empty: your building's name)",
  "setup.style": "Hamlet style",
  "setup.packForced": "Set by the address (?pack={id}).",
  "brand.default": "My hamlet",
  "account.mine": "My account",
  "account.note": "As described by the linked server. Hameau itself locks nothing.",
  "account.open": "See my account",

  "err.unknownAgent": "unknown agent: {id}",
  "err.readOnly": "{first} is read-only (session started outside a host Hameau drives)",
  "err.noFolder": "folder not found: {path}",
  "err.notFolder": "not a folder: {path}",
  "err.scopeEmpty": "choose at least one folder to publish",
  "err.scopeFolder": "folder not accepted: {path}. Give a full path, like C:\\dev\\project or ~\\dev\\project, without “..” or a network folder",
  "err.serverUrlMissing": "give the address of the team server (https://…)",
  "err.tooLarge": "too large (max {mb} MB)",
  "err.emptyName": "empty first name",
  "err.unknownLink": "unknown link",
  "err.noTranscript": "transcript not found",
  "err.emptyFile": "empty file",
  "err.fileType": "file type not accepted: {name}",
  "err.codeExpired": "code expired, try again",
  "err.configUnreadable": "{path} is not a valid JSON object: the file is left as it is, fix it to save this setting",
  "hosted.in": "in {host}",
  "hosted.reply": "Reply in {host}: this session was started there, Hameau shows it and doesn't write to it.",
  "hosted.screen": "This screen can't be read from Hameau: follow this session in {host}.",
  "info.app": "Application",
  "info.origin": "Origin",
  "info.originMission": "mission (started by Hameau after you confirmed its card)",
  "readonly.host": "Read-only session: started outside a host Hameau drives.",

  "o3.unavailable": "3D unavailable: {error}",
  "o3.weatherOn": "Real weather on: the sky follows the weather where you are.",
  "o3.weatherAsking": "Real weather: Hameau asks for your position, once. It is rounded to ~1 km and only used to ask Open-Meteo for the weather.",
  "o3.weatherNoPlace": "📍 no location",
  "o3.weatherDeniedApp": "Location not allowed: the weather stays off. To turn it on: System Settings → Privacy & Security → Location Services → Hameau, then click again.",
  "o3.weatherDeniedWeb": "Location blocked by the browser: the weather stays off. Allow location for this page in the site settings, then click again.",
  "o3.weatherUnavailable": "Location not found for now: the weather stays off. Click to try again.",
  "o3.clockTitle": "Real time: the sky and the light follow it",
  "o3.weatherOnTitle": "Real weather (Open-Meteo, position rounded to ~1 km). Click to turn it off.",
  "o3.weatherOffTitle": "Turn on real weather: your position (rounded to ~1 km) is sent to Open-Meteo.",
  "o3.weather": "📍 weather",
  "o3.go": "go →",
  "o3.zoomIn": "Zoom in",
  "o3.zoomOut": "Zoom out",
  "o3.recenter": "Recenter",
  "o3.find": "Go to an agent",
  "o3.findTitle": "Go to an agent ( / )",
  "o3.soundOff": "Mute sounds",
  "o3.soundOn": "Turn sounds on",
  "o3.soundOnTitle": "Turn sounds on (the Traverse, questions, parties, ambience)",
  "o3.tvOff": "Leave TV mode",
  "o3.tvOn": "TV mode: full screen, slowly turning camera",
  "o3.about": "About {first} ({name}): ",
  "bubble.ask": "{first} is waiting for your answer",
  "bubble.msg": "{first} wrote to you",
  "dlg.via": "Go through {first}",
  "dlg.conversation": "Conversation",
  "dlg.sent": "Sent to {first}",
  "dlg.question": "A question is waiting for you.",
  "dlg.aria": "Talking with {first}",
  "dlg.session": " · {control} session",
  "dlg.by": " by {first}",
  "dlg.closeEsc": "Close (Esc)",
  "dlg.piloted": "◆ This session is piloted by {who}: your instructions go through them.",
  "dlg.theOrchestrator": "the orchestrator",
  "dlg.replyPlaceholder": "Reply to {first}…",
  "dlg.send": "Send ↵",
  "finder.aria": "Go to an agent",
  "finder.placeholder": "Go to… (first name or mission)",
  "finder.none": "Nobody by that name",
  "finder.help": "Enter: go there · ⇧ Enter: talk to them · Esc: close",
  "register.title": "Front desk register",
  "register.empty": "Nothing to report yet. Paulette is bored.",
  "screen.aria": "{first}'s screen",
  "screen.ctx": "Context used",
  "screen.unreadable": "This screen can't be read from Hameau (session followed through the hooks).",
  "screen.refresh": "read-only · refreshed every 2 s",
  "screen.talk": "Talk to them",
  "screen.openTerminal": "Open the terminal",
  "ev.compact": "{first} compacted their memory ♻",
  "ev.blocked": "{first} is waiting for an answer",
  "ev.doneMission": "{first} finished their mission 🎉",
  "ev.doneTask": "{first} wrapped up a big task 🎉",
  "ev.visit": "{boss} drops by to see {first}",
  "ev.arrive": "{first} starts an internship with {parent} ({role})",
  "ev.report": "{first} hands their report to {boss}",
  "ev.leave": "{first} heads off through the Traverse",
  "scene.modelsMissing": "3D models not found: {error}",
  "scene.reception": "reception",
  "scene.team": "team",
  "scene.orchestrator": "orchestrator",
  "scene.theOrchestrator": "The orchestrator",
  "scene.breakRoom": "Break room",
  "scene.breakRoomSub": "coffee · sofas",
  "scene.coffeeBreak": "Coffee break",
  "scene.openSpace": "Open space",
  "scene.headOffice": "Head office",
  "scene.employee": "Employee of the month",
  "scene.pool": "POOL · NO RUNNING",
  "scene.earth": "Centre of the Earth · −6371 km",
  "scene.servers": "server room · haunted",
  "scene.chocolate": "Chocolate factory · staff only",
  "scene.certificate": "Official certificate",
  "scene.works1": "Works",
  "scene.works2": "on my machine",
  "scene.paused": "on a break ☕",
  "scene.screenWorking": "WORKING",
  "scene.screenBlocked": "WAITING FOR AN ANSWER",
  "scene.screenDone": "DONE",
  "scene.screenIdle": "STANDBY",
  "scene.question": "A question is waiting",
  "scene.boardTeam": "Missions · {team}",
  "scene.board": "Missions in progress",
  "scene.boardEmpty": "Nothing in progress",
  "scene.boardMore": "+ {n} more",
  "scene.interns": { one: "{n} intern in the basement", other: "{n} interns in the basement" },
  "scene.piloted": "piloted by the orchestrator",
  "scene.ctx": "Context: {pct}% ({used}k / {max}k tokens)",
  "scene.internOf": "{first} · {parent}'s intern ({role})",
  "scene.internsAlso": "Also here: {names}",
  "scene.internDone": "✓ done",

  "act.read": "reading code",
  "act.search": "searching",
  "act.write": "writing",
  "act.test": "running the tests",
  "act.git": "doing some git",
  "act.build": "building",
  "act.web": "reading the web",
  "act.mcp": "using a tool",
  "act.ask": "waiting for an answer",
  // --- missions (docs/spec/missions.md), MI-4
  "missions.title": "Missions",
  "missions.note": "Off by default. If you accept them, this server can offer to start an agent on a ticket, in one of the folders you pick here; nothing starts without your agreement on this machine.",
  "missions.accept": "Accept missions from this link",
  "missions.stateOn": "accepted",
  "missions.stateOff": "off",
  "missions.read": "Read what it means and confirm",
  "missions.confirm": "I have read it: accept missions from this link",
  "missions.stop": "Stop accepting missions",
  "missions.on": "“{name}”: missions accepted.",
  "missions.off": "“{name}”: missions refused, what was announced is withdrawn.",
  "missions.insecure": "Missions are impossible on an http:// link, even a local one: link the machine over https://.",
  "missions.unsupported": "This server doesn't offer missions (or doesn't give its owner).",
  "missions.alertOwner": "Missions turned off: this link now belongs to another account on the server. Check before accepting them again.",
  "missions.alertLocked": "Missions locked after too many refusals or invalid requests. You can accept them again here.",
  "missions.reconfirm": "The missions wording changed: they stay off until you read it and confirm again.",
  "missions.workspaces": "Allowed folders",
  "missions.noWorkspace": "No folder: no mission can arrive.",
  "missions.add": "Add a folder",
  "missions.folder": "Folder, among those published on this link",
  "missions.label": "Label sent to the server (never the folder's name)",
  "missions.prefixes": "Accepted ticket prefixes, separated by commas",
  "missions.tools": "Accepted tools",
  "missions.francois": "Francois may receive these missions",
  "missions.notInstalled": "not installed",
  "missions.edit": "Edit",
  "missions.remove": "Remove",
  "missions.saved": "Folder “{label}” saved.",
  "missions.removed": "Folder removed: it is no longer announced.",
  "missions.unannouncedScope": "Not announced: this folder is no longer among those published on this link.",
  "missions.unannouncedTools": "Not announced: none of its tools is installed.",
  "missions.machine": "Missions on this machine",
  "missions.halt": "Emergency switch: turn missions off everywhere",
  "missions.haltNote": "Turns missions off on every link at once, and withdraws what was announced. Releasing it turns no link back on.",
  "missions.halted": "Emergency switch on: missions are off on every link.",
  "missions.release": "Release the switch",
  "missions.haltOn": "Missions turned off on every link.",
  "missions.haltOff": "Switch released. No link was turned back on.",
  "missions.limits": "Local limits",
  "missions.limitSessions": "Remote sessions at once",
  "missions.limitCards": "Confirmation cards per hour",
  "missions.limitRefusals": "Refusals in a row before lockout",
  "missions.limitsSaved": "Limits saved.",
  "missions.toolsFound": "Tools found on this machine (nothing was run): {list}",
  "missions.toolsNone": "No agent tool found in its usual places.",
  "missions.journal": "Requests journal",
  "missions.journalHide": "Hide the journal",
  "missions.journalEmpty": "No request received on this link.",
  "missions.journalLocked": "Here are the requests received before the lockout. Read them before turning missions back on.",
  "missions.francoisUntrusted": "Francois's pipe was not served by your account: no request was handed to it. Close the programs you don't know, then start Francois again.",
  "missionCard.title": "A session is requested on this machine",
  "missionCard.titleFrancois": "A session is requested, to confirm in Francois",
  "missionCard.who": "Requested through",
  "missionCard.ticket": "Ticket",
  "missionCard.folder": "Folder",
  "missionCard.tool": "Tool",
  "missionCard.time": "Received",
  "missionCard.timeValue": "at {at}, expires in {left}",
  "missionCard.inFrancois": "Waiting for your answer in Francois. Nothing starts without it.",
  "missionCard.noLauncher": "This version of Hameau doesn't launch sessions yet: you can only refuse. Nothing starts.",
  "missionCard.refuse": "Refuse",
  "missionCard.refused": "Request refused: nothing started.",
  "missionCard.start": "Start",
  "missionCard.startWait": "Start (in {s} s)",
  "missionCard.started": "Launch requested: the session opens in a new window if nothing changed.",
  "missionCard.startRefused": "This card is out of date: nothing started.",
  "missionCard.commit": "Commit",
  "missionCard.fromRepo": "text from the repository: {author}, {date}, “{subject}”",
  "missionCard.branch": "Branch created",
  "missionCard.worktree": "Working folder",
  "missionCard.program": "Program",
  "missionCard.account": "Account (the tool's configuration)",
  "missionCard.mode": "Effective mode",
  "missionCard.modePlan": "read-only (Claude Code, plan mode)",
  "missionCard.modeReadOnly": "read-only (Codex's sandbox)",
  "missionCard.command": "Exact command",
  "missionCard.firstMessage": "First message",
  "missionCard.disabled": "Off for this session: the repository's hooks, settings and MCP servers. Its CLAUDE.md and AGENTS.md are not loaded by themselves; the agent can read them like any file of the folder.",
  "missionCard.commandsAsk": "Will ask for your approval in the session, even if one of your rules allows it: every command (Bash, PowerShell, a background task…), every file edit, every web access (WebFetch, WebSearch), every subagent and every skill.",
  "missionCard.kept": "Claude Code's reading tools stay in the working folder (plus this session's own files: plan, conversation, tool results). In {where}, the agent can also read, without asking you, your CLAUDE.md and the skills, rules, commands, agents and plugins folders (in plugins, except data, store, marketplaces and the .json files at its root): keep no secret there. The memory Claude Code keeps for this repository is off. Refused: reaching your other sessions, moving this session to another worktree, scheduling, notifying, publishing, MCP tools. A command you approve isn't held by these limits.",
  "missionCard.resume": "Resumed by hand (claude --resume), it is an ordinary session: these rules are gone, and the repository's settings and hooks load without another question, since you trusted this repository.",
  "missionCard.approvals": "The request in the terminal shows commands and edits, but not the instructions given to a subagent nor a skill's arguments; each command or edit of a subagent asks you in turn. A subagent you approve may get a worktree and a branch of its own, made in your main repository: the request doesn't show it. \"Don't ask again\" has no effect in this session, but writes a rule in the working folder that will apply if you resume it by hand.",
  "missionCard.unshown": "Before you answer Yes, read the whole request: a file may be taller than the window, so scroll up in the terminal. \"↑ N more lines\": scroll up to read the rest, or answer No. \"cannot be shown in full\", \"not all shown\", \"places not shown\" or \"[+N chars]\": answer No, the rest is shown nowhere and \"Yes\" would run it anyway. Hameau already refuses, without asking you, what the terminal would not show in full: a command taller than the window, a text of more than 400 lines or with a line of more than 1,900 characters, stacked accents, invisible characters. It can't catch every case.",
  "missionCard.trust": "You already trusted this repository in Claude Code. If \"Trust this repository?\" shows up anyway, answer no.",
  "missionCard.background": "Don't send this session to the background (/background): these rules follow it, but the git protection described above may be lost.",
  "missionCard.blockedTrust": "Nothing can start: you haven't decided yet whether Claude Code trusts this repository. A \"yes\" covers the whole repository, for good: its hooks and settings will load in your ordinary sessions. A mission doesn't ask in your place. If you know what it holds, open claude in {folder} and answer its question: this card will update. Otherwise, refuse.",
  "missionCard.blockedVersion": "Nothing can start: missions need Claude Code 2.1.357 or later, the version their protections were proved with. Update it (claude update), or reinstall it if it doesn't start: this card will update. Otherwise, refuse.",
  "missionCard.blockedHooks": "Nothing can start: your Claude Code settings turn every hook off (disableAllHooks), and a mission needs one to refuse a request the terminal can't show. Remove disableAllHooks from settings.json: this card will update. Otherwise, refuse.",
  "missionCard.allowRules": "Your own \"allow\" rules ({n} in {where}) lift none of these questions; your other settings apply.",
  "missionCard.allowRulesNone": "Your own rules in {where} apply (no \"allow\" rule found).",
  "missionCard.allowRulesUnknown": "Your own rules in {where} apply (unreadable here).",
  "missionCard.gitFilters": "In the session, git starts no program the repository's configuration names; your filters (git-lfs…), credential helpers, pager and signing programs are off too.",
  "missionCard.network": "The network is not blocked: Codex's sandbox under Windows doesn't cut it.",
  "missionCard.codexTrust": "Codex may ask whether to trust this folder: say no. Accepted, it would load the repository's configuration (.codex/) and the folder would stay trusted.",
  "missionCard.ticketText": "No ticket text is passed on: the agent reads it through a command or a web access you approve.",
  "missionNotif.card": "A session is requested — to confirm in Hameau",
  "missionNotif.francois": "A session is requested — to confirm in Francois",
  "missionNotif.locked": "Missions locked on a link — see Hameau",
  "err.missionsInsecure": "missions refused on an http:// link (even a local one): link the machine over https://",
  "err.missionsHalted": "the missions emergency switch is on: release it first",
  "err.missionsConsent": "the consent wording changed: read it and confirm again",
  "err.missionsUnsupported": "this server doesn't serve missions (or doesn't give its owner)",
  "err.missionsUnreachable": "the server didn't answer just now: try again once the machine is online",
  "err.missionsLimit": "{name}: a whole number from {min} to {max}",
  "err.workspaceFolder": "folder not found: {path}",
  "err.workspaceNetwork": "network folder refused: {path}",
  "err.workspaceScope": "this folder is not among those published on this link: {path}",
  "err.workspaceDuplicate": "this folder is already allowed on this link",
  "err.workspaceMax": "16 folders at most per link",
  "err.workspaceLabel": "label: 1 to 40 characters, on one line",
  "err.workspacePrefixes": "ticket prefixes: 1 to 16, a letter then 1 to 9 letters or digits (DEMO, OPS2…)",
  "err.workspaceProviders": "pick at least one tool",
  "err.unknownWorkspace": "unknown folder on this link",
};

const DICT: Record<Lang, Record<Key, Entry>> = { fr, en };

/**
 * Texts computed outside the interface (sky and weather labels from world.ts / weather.ts,
 * geolocation errors): translated by their French wording.
 */
const FIXED_EN: Record<string, string> = {
  nuit: "night",
  aube: "dawn",
  matin: "morning",
  midi: "noon",
  "après-midi": "afternoon",
  "fin de journée": "late afternoon",
  soirée: "evening",
  orage: "storm",
  neige: "snow",
  bruine: "drizzle",
  pluie: "rain",
  brouillard: "fog",
  couvert: "overcast",
  nuageux: "cloudy",
  "peu nuageux": "partly cloudy",
  dégagé: "clear",
  rédige: "writing",
};

// --- the current language ---------------------------------------------------------------------

const STORAGE_KEY = "hameau:lang";
const COOKIE = "hameau_lang";
/** Written on `<html>` by the local service when a language was chosen on this machine. */
const SERVICE_ATTRIBUTE = "data-hameau-lang";

const valid = (v: string | null | undefined): v is Lang => isLang(v);

function readCookie(): string | null {
  try {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`).exec(document.cookie);
    return m ? decodeURIComponent(m[1]!) : null;
  } catch {
    return null;
  }
}

function readStorage(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function readService(): string | null {
  try {
    return document.documentElement.getAttribute(SERVICE_ATTRIBUTE);
  } catch {
    return null;
  }
}

/** Where a language may come from, each as found (absent or anything else: skipped). */
export interface LangSources {
  /** `?lang=` in the address. */
  url?: string | null;
  /** The local service's choice, written on the page it served (the Bureau only). */
  service?: string | null;
  /** localStorage `hameau:lang`: what was chosen in this browser. */
  stored?: string | null;
  /** The `hameau_lang` cookie. */
  cookie?: string | null;
  /** navigator.language. */
  browser?: string | null;
}

/** The first valid one, in the order at the top of this file; the browser's language decides last. */
export function pickLang(s: LangSources): Lang {
  for (const v of [s.url, s.service, s.stored, s.cookie]) if (valid(v)) return v;
  return (s.browser || "").toLowerCase().startsWith("fr") ? "fr" : "en";
}

/** `?lang=fr|en` in the address, or null: while it is there, it wins over everything else. */
export function langFromUrl(): Lang | null {
  if (typeof location === "undefined") return null;
  const fromUrl = new URLSearchParams(location.search).get("lang");
  return valid(fromUrl) ? fromUrl : null;
}

/** The language chosen in this browser (localStorage), or null when none was. */
export function storedLang(): Lang | null {
  const stored = readStorage();
  return valid(stored) ? stored : null;
}

/** The language to start with (see the order at the top of this file). */
export function detectLang(): Lang {
  if (typeof window === "undefined") return "fr";
  return pickLang({ url: langFromUrl(), service: readService(), stored: readStorage(), cookie: readCookie(), browser: navigator.language });
}

let current: Lang = detectLang();
const listeners = new Set<() => void>();
const chosenListeners = new Set<(lang: Lang) => void>();

function applyHtml() {
  if (typeof document !== "undefined") document.documentElement.lang = current;
}
applyHtml();

export const lang = (): Lang => current;

/** Locale for dates and times. */
export const locale = (): string => (current === "fr" ? "fr-FR" : "en-GB");

/** Remembered in this browser (localStorage + cookie for the village site) and applied now. */
function adopt(next: Lang) {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* storage unavailable */
  }
  try {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${COOKIE}=${next}; path=/; max-age=31536000; SameSite=Lax${secure}`;
  } catch {
    /* no cookies */
  }
  // ?lang= wins over the rest at the next load: keep it in step with the choice.
  // (by hand: URLSearchParams would turn "?demo" into "?demo=")
  const search = location.search.replace(/([?&]lang=)[^&]*/, `$1${next}`);
  if (search !== location.search) history.replaceState(history.state, "", search + location.hash);
  if (next === current) return;
  current = next;
  applyHtml();
  listeners.forEach((l) => l());
}

/** Chosen by the user: remembered (localStorage + cookie for the village site) and applied now. */
export function setLang(next: Lang) {
  adopt(next);
  chosenListeners.forEach((l) => l(next));
}

/**
 * The language chosen in another window of this machine, as the local service reports it: remembered
 * and applied like a choice, but not announced as one (nothing to send back to the service).
 */
export function followLang(next: Lang) {
  adopt(next);
}

/**
 * Calls `fn` each time the user chooses a language here (setLang). The Bureau uses it to tell the
 * local service; a page served elsewhere registers nothing. Returns the function that stops it.
 */
export function onLangChosen(fn: (lang: Lang) => void): () => void {
  chosenListeners.add(fn);
  return () => chosenListeners.delete(fn);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The current language; the component re-renders when it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, lang, lang);
}

/** `t`, re-rendering the component when the language changes. */
export function useT(): typeof t {
  useLang();
  return t;
}

// --- translating -------------------------------------------------------------------------------

/** Plural rule: French treats 0 and 1 as singular, English only 1. */
const isOne = (n: number, l: Lang = current) => (l === "fr" ? Math.abs(n) < 2 : n === 1);

export function format(entry: Entry, vars?: Vars, l: Lang = current): string {
  const raw = typeof entry === "string" ? entry : isOne(Number(vars?.n ?? 0), l) ? entry.one : entry.other;
  // Typography applies to our own sentences only, before the variables go in: a path, a command or an
  // error message passed as a variable stays exactly as it was.
  const text = l === "fr" ? frenchTypography(raw) : raw;
  return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}

const NBSP = "\u00a0";
const NNBSP = "\u202f"; // narrow no-break space

/**
 * French typography on a translated sentence: a no-break space before ":" and "%" and inside « », a narrow
 * one before ; ! ?, so none of them starts a line on a narrow screen; typographic apostrophes
 * between letters. Only where a space is already written: "https://" or "?pack=" are left alone.
 */
export function frenchTypography(text: string): string {
  return text
    .replace(/ ([:%])/g, `${NBSP}$1`)
    .replace(/ ([;!?])/g, `${NNBSP}$1`)
    .replace(/« /g, `«${NBSP}`)
    .replace(/ »/g, `${NBSP}»`)
    .replace(/(\p{L})'(?=\p{L})/gu, "$1’");
}

export function t(key: Key, vars?: Vars): string {
  return format(DICT[current][key] ?? fr[key], vars);
}

/** A text in a given language, whatever the current one (tests, labels compared across languages). */
export function tIn(l: Lang, key: Key, vars?: Vars): string {
  return format(DICT[l][key] ?? fr[key], vars, l);
}

/** For codes coming from elsewhere (the daemon): null when the key is unknown. */
export function tCode(key: string, vars?: Vars): string | null {
  const entry = (DICT[current] as Record<string, Entry | undefined>)[key];
  return entry === undefined ? null : format(entry, vars);
}

/** A French label computed outside the interface, in the current language. */
export function tFixed(fr: string): string {
  return current === "fr" ? fr : (FIXED_EN[fr] ?? fr);
}

/** An object whose values follow the language: `labels(["a", "b"], (k) => t(...))`. */
export function liveRecord<K extends string>(keys: readonly K[], get: (k: K) => string): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const k of keys) Object.defineProperty(out, k, { get: () => get(k), enumerable: true });
  return out;
}
