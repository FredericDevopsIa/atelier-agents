# Atelier des agents

Un tableau en direct qui montre ce que fait **Claude** et chacun de ses **agents en arrière-plan** : qui attend, qui travaille, qui attend ton accord, qui a fini. Chaque agent a sa mascotte animée qui se promène sur le tableau.

![Aperçu de l'Atelier des agents](docs/apercu.png)

- **4 colonnes** : En file · Au travail · À valider · Terminé.
- **Une carte par agent** : sa tâche, l'outil en cours (`Modifie home-footer.tsx`, `Lance npm test`…), les lignes ajoutées et retirées, la durée et les jetons consommés.
- **Une carte « Claude »** (avec la couronne) pour la conversation principale, même quand aucun agent ne tourne.
- **« À toi ? »** : la carte passe dans *À valider* dès qu'une permission t'attend.
- **Une fenêtre par session** : chaque session a son propre tableau, sans mélange.
- **100 % local** : rien ne sort de ta machine (serveur sur `127.0.0.1` uniquement, aucune connexion externe).

Fonctionne sur **Windows, macOS et Linux**, dans le **terminal** comme dans l'**application de bureau Claude**.

---

## Ce qu'il te faut

| | Pourquoi | Comment l'avoir |
|---|---|---|
| **Claude** récent, en ligne de commande ou application de bureau (testé avec la version 2.1.358) | le mod s'y branche | `claude update` |
| **Node.js 18 ou plus** | fait tourner le petit serveur local de la fenêtre | voir ci-dessous |
| Un navigateur Chromium *(conseillé)* : Chrome, Edge, Brave ou Chromium | ouvre le tableau dans une fenêtre sans barre d'adresse | déjà là la plupart du temps |

Installer Node.js :

- **Windows** : `winget install OpenJS.NodeJS.LTS`
- **macOS** : `brew install node` (ou l'installeur de [nodejs.org](https://nodejs.org))
- **Linux** (Debian, Ubuntu) : `sudo apt install nodejs` — ou ta distribution / [nodejs.org](https://nodejs.org)

Vérifie avec `node --version`.

> Sans Node.js, `/atelier` marche quand même : il affiche le tableau en mode texte dans le terminal au lieu de la fenêtre.
> Sans navigateur Chromium, le tableau s'ouvre dans un onglet de ton navigateur par défaut.

---

## Installation

### Option 1 — dans une conversation (terminal ou application de bureau)

Dans une conversation avec Claude, tape ces deux commandes :

```
/plugin marketplace add FredericDevopsIa/atelier-agents
/plugin install atelier-agents@atelier-agents
```

Puis recharge :

```
/reload-plugins
```

### Option 2 — depuis un terminal

Fonctionne pareil dans PowerShell, Invite de commandes, Terminal macOS ou un shell Linux :

```bash
claude plugin marketplace add FredericDevopsIa/atelier-agents
claude plugin install atelier-agents@atelier-agents
```

L'installation est enregistrée dans ta configuration Claude (`~/.claude`). Elle vaut donc pour **toutes tes sessions** : celles du terminal et celles de l'application de bureau. Une session déjà ouverte la prend après `/reload-plugins`.

---

## Utilisation

| Commande | Effet |
|---|---|
| `/atelier` | ouvre le tableau dans une petite fenêtre de navigateur |
| `/atelier terminal` | affiche le tableau directement dans le terminal |
| `/atelier côté` | le panneau du terminal, sur le côté de la conversation |

- Le tableau se met à jour tout seul tant que la session est ouverte.
- **Clique sur une carte** (ou sur un agent à gauche) : sa fiche s'ouvre à droite, avec la tâche complète, ce qu'il fait en ce moment, l'heure de départ, la durée, les étapes, les jetons et les lignes modifiées.
- **Alertes** : un petit son quand un agent attend ton accord ou a fini, une notification du système si la fenêtre n'est pas au premier plan, et le nombre d'agents qui t'attendent dans le titre de la fenêtre (`(2) Atelier · …`). Le bouton **cloche** les coupe.
- **Raccourcis** : `T` thème, `S` alertes, `D` démo, `Échap` fermer la fiche, `?` aide.
- Le bouton **soleil / lune** en haut à droite passe le tableau du noir au blanc. Le choix vaut pour toutes les fenêtres.
- Pas d'agent en ce moment ? Clique sur **Voir une démo** pour voir les mascottes à l'œuvre.
- La barre d'état affiche aussi le nombre d'agents au travail.
- Fenêtre fermée par erreur : retape `/atelier`.

---

## Mettre à jour

```
/plugin marketplace update atelier-agents
/reload-plugins
```

ou, dans un terminal : `claude plugin marketplace update atelier-agents`.
Si une fenêtre de l'Atelier est ouverte, appuie sur **F5** dedans.

## Désinstaller

```
/plugin uninstall atelier-agents@atelier-agents
/plugin marketplace remove atelier-agents
```

---

## En cas de souci

| Symptôme | Solution |
|---|---|
| `/atelier` est inconnu | `/reload-plugins`, puis vérifie avec `/plugin` que *atelier-agents* est activé |
| Le tableau s'affiche dans le terminal au lieu d'une fenêtre | Node.js manque ou n'est pas dans le `PATH` : `node --version` |
| Bannière « Déconnecté » | la session s'est fermée ou rechargée : retape `/atelier` dans la session voulue |
| Bannière « Cette fenêtre ne correspond plus à sa session » | la fenêtre vient d'une ancienne session : retape `/atelier` |
| Le tableau est vide | normal si aucun agent ne tourne : seule la carte « Claude » est là |
| Linux sans bureau graphique (SSH, serveur) | utilise `/atelier terminal` |

---

## Comment ça marche

```
Claude ───────(événements : agents, outils, permissions)──► mod atelier-agents
                                                               │ état du tableau
                                                               ▼
                                          serveur Node local (127.0.0.1:47317 et +)
                                                               │ flux en direct (SSE)
                                                               ▼
                                                   fenêtre du navigateur (web/index.html)
```

- `atelier-agents/hooks/register.tsx` écoute les agents, les appels d'outils et les demandes de permission de la session.
- `atelier-agents/server/serveur.mjs` sert la page et lui pousse l'état. Il s'arrête tout seul quand la session se ferme (au bout de 30 s sans nouvelles).
- `atelier-agents/web/index.html` dessine le tableau et anime les mascottes.
- Chaque fenêtre porte un jeton : une fenêtre ne peut afficher que le tableau de sa propre session.

## Développer

```bash
git clone https://github.com/FredericDevopsIa/atelier-agents
claude --plugin-dir ./atelier-agents/atelier-agents
```

Vérifications :

```bash
claude plugin validate ./atelier-agents
claude plugin test ./atelier-agents
```

Un changement dans `web/index.html` se voit avec **F5** dans la fenêtre ; un changement dans `hooks/` demande `/reload-plugins`.

## Licence

[MIT](LICENSE)
