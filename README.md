# 🖨️ ARK Print Server

Print Server pour imprimantes ZPL - Compatible avec ARK Stock

[![Docker](https://img.shields.io/badge/docker-%230db7ed.svg?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)
[![Node.js](https://img.shields.io/badge/node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/license-MIT-blue.svg?style=for-the-badge)](LICENSE)

## 📖 À propos

ARK Print Server est un serveur d'impression léger qui permet d'imprimer sur des imprimantes ZPL (Zebra Programming Language) depuis n'importe où sur Internet de manière sécurisée. Il est conçu pour fonctionner avec **ARK Stock** en mode cloud.

### Cas d'usage typique

```
Instance ARK Stock (cloud)
         ↓
   Cloudflare Tunnel (sécurisé)
         ↓
   Print Server (réseau local)
         ↓
   Imprimante ZPL (locale)
```

## ✨ Fonctionnalités

- 🐳 **Installation Docker simplifiée** - Un seul script pour tout installer
- 🔐 **Authentification par token** - Sécurisé par défaut
- 🌐 **Compatible Cloudflare Tunnel** - Exposition sécurisée sans ouvrir de ports
- 📊 **Interface web de monitoring** - Visualisation en temps réel
- 🔄 **Retry automatique** - Gestion des erreurs réseau
- 📝 **Logs détaillés** - Débogage facile
- 🏥 **Health checks** - Monitoring Docker intégré

## 🚀 Installation rapide

### Prérequis

- Docker Desktop installé ([télécharger](https://www.docker.com/products/docker-desktop))
- Une imprimante ZPL sur le réseau local
- (Optionnel) Un compte Cloudflare pour le tunnel

### Installation en une commande

```bash
curl -fsSL https://raw.githubusercontent.com/arkswiss/ark-print-server/main/install.sh | bash
```

Le script demande l'adresse IP de l'imprimante, crée un token et démarre le serveur. Sans terminal, indiquez l'adresse avant de lancer le script :

```bash
curl -fsSL https://raw.githubusercontent.com/arkswiss/ark-print-server/main/install.sh | PRINTER_IP=192.168.1.50 bash
```

### Mise à jour

Relancez la même commande. Le fichier `.env` et le token sont conservés.

Depuis la version qui suit 1.0.2, le serveur écoute seulement sur l'ordinateur où il est installé. Si `cloudflared` tourne sur une autre machine, ajoutez `BIND_ADDRESS=0.0.0.0` (Docker) ou `HOST=0.0.0.0` (Node.js ou exécutable) dans `.env`, et limitez l'accès au port 8099 avec le pare-feu.

## 📦 Installation manuelle

### Option 1 : Docker Compose (recommandé)

```bash
# Cloner le repository
git clone https://github.com/arkswiss/ark-print-server.git
cd ark-print-server

# Copier et configurer .env
cp .env.example .env
nano .env  # Éditer avec vos paramètres

# Démarrer
docker compose up -d
```

### Option 2 : Docker Run

```bash
docker run -d \
  --name ark-print-server \
  --restart unless-stopped \
  -p 127.0.0.1:8099:8099 \
  -e PRINTER_IP=192.168.1.50 \
  -e PRINTER_PORT=9100 \
  -e AUTH_TOKEN=$(openssl rand -hex 32) \
  -v ark-print-logs:/app/logs \
  arkswiss/ark-print-server:latest
```

### Option 3 : Node.js natif

```bash
# Cloner et installer
git clone https://github.com/arkswiss/ark-print-server.git
cd ark-print-server
npm install

# Configurer
cp .env.example .env
nano .env

# Démarrer
npm start
```

### Option 4 : Exécutable

Téléchargez l'exécutable depuis les [versions publiées](https://github.com/arkswiss/ark-print-server/releases) et vérifiez son empreinte avec `SHA256SUMS`. Placez un fichier `.env` à côté. S'il ne contient pas d'`AUTH_TOKEN`, le premier démarrage en ajoute un.

## ⚙️ Configuration

### Variables d'environnement

| Variable | Description | Défaut | Requis |
|----------|-------------|---------|---------|
| `PRINTER_IP` | Adresse IP de l'imprimante ZPL | - | ✅ |
| `PRINTER_PORT` | Port de l'imprimante | `9100` | ✅ |
| `AUTH_TOKEN` | Token d'authentification, 16 caractères au moins | Créé au premier démarrage hors Docker | ✅ |
| `PORT` | Port du serveur | `8099` | ❌ |
| `HOST` | Adresse d'écoute hors Docker | `127.0.0.1` | ❌ |
| `BIND_ADDRESS` | Adresse publiée par Docker Compose | `127.0.0.1` | ❌ |
| `LOG_LEVEL` | Niveau de logs | `info` | ❌ |
| `MAX_RETRIES` | Tentatives max | `3` | ❌ |
| `RETRY_DELAY_MS` | Délai entre tentatives | `2000` | ❌ |

### Générer un token sécurisé

```bash
# macOS / Linux
openssl rand -hex 32

# Windows (PowerShell)
$b = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
-join ($b | ForEach-Object { $_.ToString("x2") })
```

## 🌐 Cloudflare Tunnel

Pour exposer votre Print Server local de manière sécurisée :

### 1. Installer cloudflared

```bash
# macOS (Homebrew)
brew install cloudflare/cloudflare/cloudflared

# Linux
wget https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
sudo dpkg -i cloudflared-linux-amd64.deb

# Windows (Chocolatey)
choco install cloudflared
```

### 2. Configurer le tunnel

```bash
# Login
cloudflared tunnel login

# Créer un tunnel
cloudflared tunnel create ark-print

# Configurer (créer config.yml)
cat > ~/.cloudflared/config.yml << EOF
tunnel: <tunnel-id>
credentials-file: /Users/your-user/.cloudflared/<tunnel-id>.json

ingress:
  - hostname: ark-print.votredomaine.com
    service: http://localhost:8099
  - service: http_status:404
EOF

# Router DNS
cloudflared tunnel route dns ark-print ark-print.votredomaine.com

# Démarrer
cloudflared tunnel run ark-print
```

### 3. Automatiser avec systemd (Linux)

```bash
sudo cloudflared service install
sudo systemctl start cloudflared
sudo systemctl enable cloudflared
```

## 🔧 Utilisation

### Interface Web

Ouvrez `http://localhost:8099` sur l'ordinateur où tourne le serveur, puis saisissez l'`AUTH_TOKEN` du fichier `.env`. La page règle l'imprimante, envoie une étiquette de test et cherche les imprimantes du réseau.

Cette page et ses routes ne répondent ni par le tunnel ni depuis un autre poste. Pour un serveur sans écran, passez par `ssh -L 8099:localhost:8099 utilisateur@serveur`.

Avec Docker, un changement fait dans la page dure jusqu'au prochain redémarrage. Modifiez aussi `.env` pour le conserver. La recherche d'imprimantes y voit seulement le réseau interne de Docker.

### API REST

#### Imprimer une étiquette

```bash
curl -X POST http://localhost:8099/api/print \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "zpl": "^XA^FO50,50^ADN,36,20^FDTest^FS^XZ",
    "jobId": "test-001"
  }'
```

ARK Stock envoie aussi le ZPL brut avec `Content-Type: application/x-zpl`.

| Réponse | Sens |
|---|---|
| `200` | Étiquette envoyée |
| `202` | Long lot encore en cours d'envoi, ne pas le relancer |
| `401` | Token absent ou faux |
| `502` | Imprimante injoignable ou envoi interrompu, voir le message |
| `503` | File pleine ou imprimante non configurée |

#### Healthcheck

```bash
curl http://localhost:8099/health
```

Réponse :
```json
{
  "success": true,
  "status": "healthy",
  "version": "1.0.2",
  "uptime": 3600
}
```

`GET /api/health` donne le même état et vérifie en plus le token.

## 📊 Monitoring

### Docker

```bash
# Voir les logs
docker logs ark-print-server -f

# Statut du container
docker ps | grep ark-print-server

# Statistiques
docker stats ark-print-server
```

### Logs

Les logs sont stockés dans `logs/`, ou dans le volume `logs` avec Docker. Ils ne contiennent ni token ni contenu d'étiquette. Pour un exécutable autonome, placez le fichier `.env` à côté du binaire ; les logs sont alors écrits dans le sous-dossier `logs/` à cet emplacement. Si le dossier du binaire est en lecture seule, définissez `ARK_PRINT_DATA_DIR` vers un dossier accessible en écriture avant le démarrage. L’exécutable y lira le fichier `.env` et y créera `logs/`.
- `combined.log` - Tous les logs
- `error.log` - Erreurs uniquement

```bash
# Suivre les logs en temps réel
tail -f logs/combined.log

# Filtrer les erreurs
grep ERROR logs/combined.log
```

## 🔍 Dépannage

### L'imprimante n'est pas trouvée

```bash
# Tester la connectivité
ping 192.168.1.50

# Tester le port
nc -zv 192.168.1.50 9100
# ou
telnet 192.168.1.50 9100
```

### Docker ne démarre pas

```bash
# Vérifier les logs
docker logs ark-print-server

# Redémarrer
docker restart ark-print-server

# Rebuild complet
docker compose down
docker compose up -d --build
```

### Erreur d'authentification

- Vérifiez que le token dans ARK Stock correspond exactement
- Le token doit compter 16 caractères au moins, sans espace

### Timeout lors de l'impression

- Vérifiez que l'imprimante est allumée et en réseau
- Vérifiez que le câble réseau est branché
- Essayez d'augmenter `MAX_RETRIES` et `RETRY_DELAY_MS`

## 🛠️ Développement

### Lancer en mode développement

```bash
npm install
npm run dev
```

### Tests

```bash
npm test
```

### Build Docker local

```bash
docker build -t ark-print-server:dev .
docker run -p 127.0.0.1:8099:8099 --env-file .env ark-print-server:dev
```

## 📚 Documentation

- [Guide d'installation complet](https://docs.ark.swiss/print-server)
- [Documentation API](https://docs.ark.swiss/print-server/api)
- [FAQ](https://docs.ark.swiss/print-server/faq)
- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/)

## 🤝 Support

- 📧 Email : [info@ark.swiss](mailto:info@ark.swiss)
- 🐛 Issues : [GitHub Issues](https://github.com/arkswiss/ark-print-server/issues)
- 💬 Discussions : [GitHub Discussions](https://github.com/arkswiss/ark-print-server/discussions)

## 📝 License

MIT © 2025 ARK Stock

## 🙏 Remerciements

- [Zebra Technologies](https://www.zebra.com/) pour le langage ZPL
- [Cloudflare](https://www.cloudflare.com/) pour Cloudflare Tunnel
- [Docker](https://www.docker.com/) pour la conteneurisation

---

Fait avec ❤️ par [ARK Stock](https://ark.swiss)
