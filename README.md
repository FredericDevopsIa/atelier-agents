# Atelier des agents

Un tableau en direct qui montre ce que font **tes agents de code** : Claude, Codex, Gemini, OpenCode, ou tout autre agent qui envoie ses événements. On y voit qui attend, qui travaille, qui attend ton accord et qui a fini. Chaque agent a sa mascotte animée qui se promène sur le tableau.

**Pas de commande à taper :** dès qu'un agent lance des sous-agents, la fenêtre s'ouvre toute seule.

![Plusieurs agents sur le même tableau](docs/multi-agents.png)

- **4 colonnes** : En file · Au travail · À valider · Terminé.
- **Une carte couronnée par conversation**, quel que soit l'agent. Elle montre le projet, la demande en cours et l'outil utilisé (`Lit facture.ts`, `Lance npm test`…).
- **Une carte par sous-agent**, avec sa tâche, ce qu'il fait, les lignes ajoutées et retirées, et la durée.
- **« À toi ? »** : la carte passe dans *À valider* dès qu'une autorisation t'attend.
- **Alertes** : un son et une notification quand un agent attend ton accord ou a fini.
- **100 % local** : rien ne sort de ta machine. Le serveur n'écoute que `127.0.0.1` et ne se connecte nulle part.

Fonctionne sur **Windows, macOS et Linux**.

---

## Ce qu'il te faut

- **Node.js 18 ou plus** :
  - **Windows** : `winget install OpenJS.NodeJS.LTS`
  - **macOS** : `brew install node` (ou l'installeur de [nodejs.org](https://nodejs.org))
  - **Linux** (Debian, Ubuntu) : `sudo apt install nodejs npm`, ou l'installeur de [nodejs.org](https://nodejs.org)
- **Git**, pour télécharger l'Atelier (`git --version` pour vérifier ; sinon [git-scm.com](https://git-scm.com)).
- Un navigateur Chromium *(conseillé)* : Chrome, Edge, Brave ou Chromium. Il ouvre le tableau dans une petite fenêtre sans barre d'adresse. Sans lui, le tableau s'ouvre dans un onglet de ton navigateur habituel.

---

## Installation (tous les agents)

Dans un terminal (PowerShell, Invite de commandes, Terminal macOS ou shell Linux) :

```bash
git clone https://github.com/FredericDevopsIa/atelier-agents
node atelier-agents/atelier/atelier.mjs install
```

Ensuite, tu peux supprimer le dossier `atelier-agents` téléchargé : l'Atelier s'est copié dans `~/.atelier`.

L'installeur :

1. copie l'Atelier dans `~/.atelier` ;
2. cherche les agents présents sur l'ordinateur et ajoute ses hooks à chacun, sans toucher au reste de leurs réglages. Avant le premier changement, il garde une copie de chaque fichier (`….avant-atelier`) ;
3. ouvre le tableau.

| Agent | Ce qui est ajouté | À faire ensuite |
|---|---|---|
| **Codex** | hooks dans `~/.codex/hooks.json` | relance Codex, tape **`/hooks`** et approuve ceux de l'Atelier (Codex demande ton accord pour tout nouveau hook) |
| **Gemini CLI** | hooks dans `~/.gemini/settings.json` | relance Gemini ; s'il signale un nouveau hook, accepte celui nommé « atelier » |
| **OpenCode** | un plugin dans `~/.config/opencode/plugins/atelier.js` | relance OpenCode |
| **Claude** | hooks dans `~/.claude/settings.json` | relance tes sessions |

Pour brancher seulement certains agents : `node atelier-agents/atelier/atelier.mjs install --only codex,gemini`.

### Pour Claude : le plugin, encore plus complet

Avec Claude, tu peux aussi installer l'Atelier comme plugin. Tu as alors une fenêtre par session, les jetons consommés, la commande `/atelier` et un panneau dans le terminal. Dans une conversation avec Claude :

```
/plugin marketplace add FredericDevopsIa/atelier-agents
/plugin install atelier-agents@atelier-agents
/reload-plugins
```

---

## Utilisation

Il n'y a rien à faire : **la fenêtre s'ouvre toute seule dès qu'un agent lance un sous-agent**. Si tu l'as fermée, elle se rouvre au prochain agent lancé, au plus une fois toutes les 10 minutes.

Les commandes ci-dessous marchent dans PowerShell, bash et zsh. Dans l'Invite de commandes de Windows, remplace `~` par `%USERPROFILE%`.

| Commande | Effet |
|---|---|
| `node ~/.atelier/atelier.mjs open` | ouvre le tableau tout de suite |
| `node ~/.atelier/atelier.mjs auto off` | ne plus ouvrir le tableau tout seul (`auto on` pour le remettre) |
| `node ~/.atelier/atelier.mjs status` | ce qui tourne et quels agents sont branchés |
| `node ~/.atelier/atelier.mjs stop` | arrête le tableau (il redémarre au prochain événement) |
| `node ~/.atelier/atelier.mjs uninstall` | débranche l'Atelier de tous les agents |

Avec le plugin Claude : `/atelier` ouvre la fenêtre, `/atelier terminal` affiche le panneau dans le terminal, et `/atelier auto off` coupe l'ouverture automatique.

Dans la fenêtre :

- **Clique sur une carte** (ou sur un agent à gauche) : sa fiche s'ouvre à droite. Elle montre la tâche complète, ce que l'agent fait en ce moment, l'heure de départ, la durée, les étapes et les lignes modifiées.
- **Alertes** : un petit son quand un agent attend ton accord ou a fini, une notification du système si la fenêtre n'est pas au premier plan, et le nombre d'agents qui t'attendent dans le titre de la fenêtre (`(2) Atelier · …`). Le bouton **cloche** les coupe.
- Le bouton **soleil / lune** passe le tableau du noir au blanc.
- **Raccourcis** : `T` thème, `S` alertes, `D` démo, `Échap` fermer la fiche, `?` aide.
- Rien ne se passe ? **Voir une démo** montre les mascottes à l'œuvre.

---

## Mettre à jour

Télécharge la nouvelle version et relance l'installation : elle remplace l'ancienne sans créer de doublon.

```bash
git clone https://github.com/FredericDevopsIa/atelier-agents   # ou « git pull » dans le dossier déjà téléchargé
node atelier-agents/atelier/atelier.mjs install
```

Plugin Claude : `/plugin marketplace update atelier-agents` puis `/reload-plugins`.

## Désinstaller

```bash
node ~/.atelier/atelier.mjs uninstall
```

Tu peux ensuite supprimer le dossier `~/.atelier`. Plugin Claude : `/plugin uninstall atelier-agents@atelier-agents`.

---

## Brancher un autre agent

Tout agent, ou tout script, peut alimenter le tableau. Il suffit d'envoyer ses événements en JSON au serveur local :

```bash
curl -X POST "http://127.0.0.1:47300/hook?agent=mon-agent" \
  -H "content-type: application/json" -H "x-atelier: 1" \
  -d '{"hook_event_name":"PreToolUse","session_id":"s1","cwd":"/chemin/du/projet","tool_name":"Bash","tool_input":{"command":"npm test"}}'
```

Le plus simple, si ton agent sait lancer une commande à chaque événement, est de lui faire exécuter `node ~/.atelier/atelier.mjs hook mon-agent` avec le JSON sur l'entrée standard. Le tableau démarre alors tout seul s'il ne tourne pas.

| `hook_event_name` | Champs utiles | Effet sur le tableau |
|---|---|---|
| `SessionStart` | `session_id`, `cwd` | la conversation apparaît (*En file*) |
| `UserPromptSubmit` | `prompt` | *Au travail*, avec la demande comme titre |
| `PreToolUse` | `tool_name`, `tool_input` (`file_path`, `command`, `pattern`, `url`…) | l'action en cours : « Lit … », « Lance … » |
| `PermissionRequest` | `tool_name`, `tool_input` | *À valider* (« À toi ? ») |
| `PostToolUse` | `tool_input` (`old_string` / `new_string`, `content` ou un patch) | compte les lignes ajoutées et retirées |
| `SubagentStart` / `SubagentStop` | `agent_id`, `agent_type`, `description` | la carte d'un sous-agent ; le tableau s'ouvre |
| `Stop` / `StopFailure` / `Interrupt` | — | *Terminé* (réussi, échoué ou interrompu) |
| `SessionEnd` | — | la conversation disparaît après 2 minutes |

Ajoute `agent_id` à un événement pour l'attribuer à un sous-agent. Les noms propres à Gemini (`BeforeAgent`, `AfterAgent`, `BeforeTool`, `AfterTool`) sont aussi compris.

---

## En cas de souci

| Symptôme | Solution |
|---|---|
| Rien n'apparaît pour Codex | tape `/hooks` dans Codex et approuve les hooks de l'Atelier, puis relance-le |
| Rien n'apparaît du tout | `node ~/.atelier/atelier.mjs status` : l'agent est-il « branché » ? Relance l'agent après l'installation |
| La fenêtre ne s'ouvre pas toute seule | elle attend qu'un agent lance un sous-agent ; sinon `… open`. Vérifie que l'ouverture automatique n'est pas coupée (`… auto on`) |
| Erreur `node` introuvable dans un agent | Node.js doit être dans le `PATH` : `node --version` dans un nouveau terminal |
| Linux sans bureau graphique (SSH) | ouvre `http://127.0.0.1:47300` dans un navigateur, par un tunnel SSH |

---

## Comment ça marche

```
Codex ─┐
Gemini ─┼─ hooks ─► node ~/.atelier/atelier.mjs hook <agent> ─► hub local (127.0.0.1:47300)
OpenCode (plugin) ─┤                                                │ flux en direct (SSE)
Claude ─┘                                                           ▼
                                                     fenêtre du navigateur (le tableau)
```

- `atelier/atelier.mjs` : la commande (`install`, `open`, `hook`…). Chaque hook dure environ 0,2 s et ne bloque jamais l'agent, même si le tableau est arrêté.
- `atelier/hub.mjs` : le serveur du tableau. Il ramène les événements de chaque agent au même vocabulaire et tient une carte par conversation et par sous-agent. Il ne garde rien sur le disque, sauf tes réglages (thème, son). Il s'arrête après 8 h sans activité.
- `atelier/opencode-plugin.js` : le plugin posé dans OpenCode.
- `atelier-agents/` : le plugin pour Claude, et la page du tableau (`web/index.html`) que les deux versions partagent.

## Développer

```bash
git clone https://github.com/FredericDevopsIa/atelier-agents
cd atelier-agents
node atelier/atelier.mjs hub        # le serveur du tableau, sur http://127.0.0.1:47300
```

Pour tester sans toucher tes réglages, `ATELIER_HOME=/un/dossier/vide` remplace ton dossier personnel et `ATELIER_PORT` change le port.

Plugin Claude : `claude --plugin-dir ./atelier-agents`, puis `claude plugin validate ./atelier-agents` et `claude plugin test ./atelier-agents`.

## Licence

[MIT](LICENSE)
