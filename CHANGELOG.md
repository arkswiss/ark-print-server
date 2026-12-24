# Journal des versions

## [1.0.3] - 2026-12-24

Nous conseillons d'installer cette version, puis de changer le jeton.

### À lire avant la mise à jour

- L'imprimante doit être reliée au réseau. Sur un poste qui imprime en USB, l'installateur s'arrête sans rien changer.
- Le serveur répond maintenant sur l'ordinateur où il est installé seulement. Si le tunnel Cloudflare tourne sur une autre machine, ajoutez `BIND_ADDRESS=0.0.0.0` (Docker) ou `HOST=0.0.0.0` (sans Docker) dans `.env`.
- Le jeton doit compter 16 caractères au moins.
- Une installation avec Node.js demande la version 22 ou une plus récente.

### Changements

- La page de réglages demande le jeton et s'ouvre seulement sur l'ordinateur du serveur.
- Relancer l'installateur garde les réglages et le jeton. Il contrôle le poste avant de remplacer l'ancienne version.
- Le bouton « Tester la connexion » d'ARK Stock fonctionne avec ce serveur.
- L'adresse de l'imprimante est à indiquer, il n'y a plus d'adresse par défaut.

### Corrections

- Une imprimante éteinte ou introuvable donne une erreur. L'étiquette était annoncée comme imprimée.
- Les étiquettes passent une par une, et le serveur ne renvoie jamais une étiquette déjà commencée.
- Les étiquettes qu'ARK Stock envoie en ZPL brut sont acceptées.
- Sans jeton dans `.env`, le serveur en crée un et le garde après un redémarrage.

### Sécurité

- Accès au serveur et fichier de réglages mieux protégés.
- Composants à jour, avec Node.js 24.

## [1.0.2] - 2026-11-28

- Mise à jour d'un composant de développement.

## [1.0.1] - 2026-11-17

- Les fonds de la page de réglages ont un léger grain qui atténue les bandes de couleur.
- Les exécutables démarrent et enregistrent leurs réglages. Le fichier `.env` et les journaux sont à côté du programme.

## [1.0.0] - 2025-10-10

- Première version, qui relie ARK Stock à une imprimante ZPL du réseau local.
- Page de réglages, étiquette de test et accès par jeton.
- Image Docker, exécutables pour Windows, macOS et Linux.
