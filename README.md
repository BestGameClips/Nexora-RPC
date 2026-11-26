# NEXORA RPC

**Un Rich Presence Discord entièrement personnalisable, dans un simple `.exe` Windows.**

Au premier lancement, un assistant vous guide : nom du projet, logo ASCII, couleurs, textes,
image de l'activité, boutons. Vous pouvez ensuite tout modifier à chaud, sans toucher au code
et sans réinstaller quoi que ce soit.

## Fonctionnalités

- **Assistant de premier lancement** en 14 étapes, avec aperçu du logo en direct
- **Logo ASCII généré depuis n'importe quel nom** (lettres, chiffres, accents)
- **Couleurs au choix** : 7 dégradés prédéfinis ou vos propres codes hexadécimaux
- **Commande `config`** : menu interactif, modification directe, ouverture du fichier
- **Image d'activité personnalisable** : clé Art Assets ou URL HTTPS
- **Textes, petite image et jusqu'à 2 boutons** (Website, Discord)
- **Chrono qui reprend là où il s'était arrêté** (temps cumulé)
- **Reconnexion automatique** si Discord redémarre
- **Rechargement à chaud** de `config.yml`
- **Aucun token, aucun mot de passe** : seul l'Application ID (public) est utilisé
- **Autonome** : l'exécutable n'exige pas Node.js sur le PC de destination

## Démarrage rapide

### Option A — Utiliser l'exécutable

1. Téléchargez `NexoraRPC.exe` depuis la page **Releases** du dépôt.
2. Placez-le dans un dossier accessible en écriture (Bureau, Documents… pas `Program Files`).
3. Ouvrez **Discord Desktop**, puis lancez `NexoraRPC.exe` : l'assistant démarre.

### Option B — Le compiler vous-même

Prérequis : Windows, [Node.js 22 LTS](https://nodejs.org) en version **x64**.

```bat
git clone <url-du-depot>
cd nexora-rpc
build.bat
```

Le script installe les dépendances, lance les tests, puis produit `dist\NexoraRPC.exe`.

## Créer l'application Discord

Le Developer Portal sert uniquement à créer l'application et importer les images.

1. Ouvrez le [Discord Developer Portal](https://discord.com/developers/applications) → **New Application**.
2. Donnez-lui le nom de votre projet : c'est ce qui s'affiche sur votre profil (« Joue à … »).
3. **General Information** → copiez l'**Application ID** (17 à 20 chiffres).
4. *(Optionnel)* **Rich Presence → Art Assets** : importez une image (un exemple 1024×1024 est
   fourni dans `assets/logo.png`) et notez sa clé.

> Ne saisissez jamais de token ni de mot de passe : l'application n'en a pas besoin et refuse
> les saisies qui y ressemblent.

## Utilisation

### Assistant de premier lancement

Il se lance tant que `settings.setup_completed` vaut `false`. Entrée valide la valeur proposée
entre crochets. À la fin, la configuration est enregistrée et la connexion à Discord démarre.
Répondre `n` au tout début ignore l'assistant ; `--no-setup` le désactive.

### Commandes du terminal

| Commande | Description |
|---|---|
| `config` | Menu interactif : modifiez un réglage, il est enregistré et appliqué immédiatement |
| `config set <clé> <valeur>` | Modification directe, ex. `config set presence.state "Bientôt là"` |
| `config show` | Affiche la configuration chargée |
| `config open` | Ouvre `config.yml` dans l'éditeur |
| `setup` | Relance l'assistant complet |
| `connect` / `disconnect` | Connecte / efface le Rich Presence et se déconnecte |
| `reload` | Recharge `config.yml` sans redémarrer |
| `status` | État de la connexion et de la présence active |
| `test` | Teste la configuration et la connexion à Discord |
| `reset` | Remet le temps écoulé à zéro |
| `clear` · `help` · `exit` | Efface l'écran · aide · quitte proprement |

Les modifications faites par `config` ou `setup` conservent les commentaires du fichier, et rien
n'est écrit si une valeur est invalide.

## Personnalisation

### Image de l'activité

`presence.images.large` (et `small`) accepte :

- une **clé** d'image importée dans *Developer Portal → Rich Presence → Art Assets* (méthode la plus fiable) ;
- une **URL HTTPS directe** vers une image (png, jpg, gif, webp ; 256 caractères maximum).

Un fichier local (`C:\...\logo.png`) ne peut pas être envoyé à Discord par l'application : il faut
l'importer dans Art Assets ou l'héberger.

### Couleurs

`terminal.color` : `purple`, `cyan`, `magenta`, `blue`, `green`, `sunset`, `fire` ou `custom`
(avec `gradient_from` et `gradient_to` en hexadécimal, ex. `"#ff6600"`). Les dégradés utilisent
les couleurs 24 bits : Windows 10 version 1703 ou plus récent.

### Boutons

Un bouton n'apparaît que s'il est activé **et** associé à une URL HTTPS valide. Discord limite
à 2 boutons et ne montre jamais vos propres boutons à vous : vérifiez avec un autre compte.

## Configuration

`config.yml` est créé à côté de l'exécutable par l'assistant. Un exemple commenté est disponible
dans [`config.example.yml`](config.example.yml).

| Clé | Rôle |
|---|---|
| `project.name` | Nom affiché partout (logo, fenêtre, activité) |
| `discord.application_id` | Application ID, **entre guillemets** |
| `discord.auto_connect` · `reconnect` | Connexion au lancement · reconnexion automatique |
| `presence.details` · `state` | Les deux lignes de texte (vide = masquée) |
| `presence.show_elapsed_time` · `resume_elapsed_time` | Chrono, et reprise du temps cumulé |
| `presence.images.*` | Logo, petite image et textes au survol |
| `presence.buttons.website` · `discord` | `enabled`, `label` (32 car. max), `url` |
| `terminal.logo_text` · `tagline` · `color` · `gradient_*` | Logo ASCII et couleurs |
| `terminal.ascii_logo` · `animations` · `show_logs` | Aspect du terminal |
| `settings.*` | `setup_completed`, `auto_reload_config`, `start_minimized`, `debug` |

Le temps cumulé est sauvegardé dans `state.json` (à côté du `.exe`) ; seul le temps passé
connecté à Discord est compté.

## Développement

```bash
npm install
npm start          # lance l'application avec Node.js
npm test           # tests unitaires et d'intégration (faux serveur Discord IPC inclus)
npm run check      # valide config.yml et teste la connexion à Discord
npm run build      # produit dist/NexoraRPC.exe (sous Windows x64)
```

Structure :

```
src/       index · config · configWriter · setup · terminal · logo · theme · discord · timer
scripts/   build.js (esbuild → Node.js SEA → postject)
tests/     tests automatisés
assets/    logo.png d'exemple (à importer dans le Developer Portal)
```

La compilation assemble le code avec esbuild, puis l'injecte dans une copie de `node.exe` grâce
aux [applications exécutables uniques de Node.js](https://nodejs.org/api/single-executable-applications.html).
L'exécutable pèse environ 80 à 120 Mo car il embarque le runtime Node.js.

## Dépannage

| Symptôme | Solution |
|---|---|
| « Discord Desktop est introuvable » | Lancez l'application Discord (pas la version navigateur) |
| Rien ne s'affiche sur le profil | Discord → Paramètres → **Confidentialité des activités** → partager l'activité détectée |
| Image absente | Utilisez la clé exacte d'Art Assets (quelques minutes après l'import) ou une URL HTTPS directe |
| `application_id` refusé | Il doit être entre guillemets : `"123456789012345678"` |
| SmartScreen / antivirus | L'exécutable n'est pas signé (fréquent avec Node.js SEA) : compilez-le vous-même ou signez-le |
| Couleurs ternes | Utilisez Windows Terminal, ou Windows 10 version 1703 minimum |

## Limites connues

- Node.js SEA est encore classé « active development » : gardez Node.js 22 LTS à jour pour compiler.
- `start_minimized` n'agit que sur la console classique (conhost), pas dans Windows Terminal.
- L'affichage d'une URL comme image dépend de ce que Discord accepte : en cas de problème,
  utilisez une clé Art Assets.
