# 🖨️ ARK Print Server

Imprime les étiquettes d'ARK Stock sur une imprimante Zebra de votre réseau.

[![Docker](https://img.shields.io/badge/docker-%230db7ed.svg?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)
[![Node.js](https://img.shields.io/badge/node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/license-MIT-blue.svg?style=for-the-badge)](LICENSE)

## 📖 À propos

ARK Stock est en ligne, votre imprimante est dans vos locaux. ARK Print Server fait le lien. Il tourne sur un ordinateur de votre réseau, reçoit les étiquettes et les envoie à l'imprimante.

```
ARK Stock (en ligne)
         ↓
   Tunnel Cloudflare
         ↓
   Print Server (un ordinateur de votre réseau)
         ↓
   Imprimante ZPL (même réseau)
```

L'imprimante doit comprendre le ZPL et être reliée au réseau, par câble ou en Wi-Fi. Une imprimante branchée en USB ne fonctionne pas avec ce serveur.

## ✨ Ce qu'il fait

- Il s'installe avec Docker en une commande.
- Il demande un jeton pour chaque impression.
- Il fonctionne avec un tunnel Cloudflare, sans ouvrir de port sur votre réseau.
- Il essaie plusieurs fois si l'imprimante ne répond pas tout de suite.
- Il garde un journal des impressions, sans le contenu des étiquettes.
- Il a une page de réglages, sur l'ordinateur où il est installé.

## 🚀 Installation rapide

### Avant de commencer

- Docker installé et démarré ([télécharger](https://docs.docker.com/get-docker/))
- L'adresse IP de l'imprimante
- Un compte Cloudflare pour le tunnel

### Installation en une commande

```bash
curl -fsSL https://raw.githubusercontent.com/arkswiss/ark-print-server/main/install.sh | bash
```

Le script demande l'adresse de l'imprimante, crée un jeton et démarre le serveur. Sans terminal, donnez l'adresse dans la commande.

```bash
curl -fsSL https://raw.githubusercontent.com/arkswiss/ark-print-server/main/install.sh | PRINTER_IP=192.168.1.50 bash
```

### Mise à jour

Ouvrez `http://localhost:8099/health` sur l'ordinateur du serveur pour voir la version en place. La suite dépend de l'installation d'origine.

| Installation | Mise à jour |
|---|---|
| Commande ci-dessus | Relancez la même commande. Les réglages et le jeton sont gardés. |
| Docker Compose dans un autre dossier | Même commande, en terminant par `ARK_PRINT_INSTALL_DIR="/chemin/du/dossier" bash`. |
| `docker run` | Notez les réglages affichés par `docker inspect ark-print-server`. Lancez `docker pull arkswiss/ark-print-server`, supprimez le conteneur, puis relancez votre commande avec le même `AUTH_TOKEN`. |
| Exécutable | Arrêtez le programme et remplacez le fichier. Gardez `.env` à côté. |
| Node.js | Lancez `git pull`, puis `npm ci --omit=dev`, et redémarrez le serveur. |

#### Depuis la version 1.0.2 ou une version plus ancienne

- **Imprimante en USB.** Gardez votre version, celle-ci imprime seulement par le réseau. L'installateur s'arrête sans rien changer.
- **Tunnel sur une autre machine.** Le serveur répond maintenant sur son ordinateur seulement. Ajoutez `BIND_ADDRESS=0.0.0.0` (Docker) ou `HOST=0.0.0.0` (sans Docker) dans `.env`, et limitez l'accès au port 8099 avec le pare-feu.
- **Jeton court.** Le serveur demande 16 caractères au moins.

Après la mise à jour, changez le jeton dans `.env` et dans ARK Stock. Avec Docker, lancez ensuite `docker compose up -d` dans le dossier du serveur.

## 📦 Autres installations

### Docker Compose

```bash
git clone https://github.com/arkswiss/ark-print-server.git
cd ark-print-server

# Indiquer PRINTER_IP et AUTH_TOKEN
cp .env.example .env
nano .env

docker compose up -d
```

### Docker seul

```bash
# Jeton à copier dans ARK Stock
JETON=$(openssl rand -hex 32)
echo "$JETON"

docker run -d \
  --name ark-print-server \
  --restart unless-stopped \
  -p 127.0.0.1:8099:8099 \
  -e PRINTER_IP=192.168.1.50 \
  -e AUTH_TOKEN="$JETON" \
  -v ark-print-logs:/app/logs \
  arkswiss/ark-print-server:latest
```

### Node.js 22 ou plus récent

```bash
git clone https://github.com/arkswiss/ark-print-server.git
cd ark-print-server
npm ci --omit=dev

# Indiquer PRINTER_IP
cp .env.example .env
nano .env

npm start
```

### Exécutable

1. Téléchargez le fichier de votre système depuis les [versions publiées](https://github.com/arkswiss/ark-print-server/releases) et comparez son empreinte avec `SHA256SUMS`.
2. Placez un fichier `.env` à côté, avec au moins `PRINTER_IP`. Sans `AUTH_TOKEN`, le premier démarrage en ajoute un.
3. Sur macOS et Linux, lancez `chmod +x` sur le fichier. Si macOS le bloque, lancez aussi `xattr -d com.apple.quarantine ark-print-server-mac`.

## ⚙️ Réglages

Ils se trouvent dans le fichier `.env`.

| Nom | Rôle | Par défaut |
|---|---|---|
| `PRINTER_IP` | Adresse IP de l'imprimante, obligatoire | |
| `PRINTER_PORT` | Port de l'imprimante | `9100` |
| `AUTH_TOKEN` | Jeton d'accès, 16 caractères au moins. Obligatoire avec Docker | Créé au premier démarrage sans Docker |
| `PORT` | Port du serveur | `8099` |
| `BIND_ADDRESS` | Adresse d'écoute avec Docker | `127.0.0.1` |
| `HOST` | Adresse d'écoute sans Docker | `127.0.0.1` |
| `MAX_RETRIES` | Nombre d'essais pour joindre l'imprimante, 10 au plus | `3` |
| `RETRY_DELAY_MS` | Attente entre deux essais, en millisecondes | `2000` |
| `LOG_LEVEL` | Détail des journaux | `info` |

### Créer un jeton

```bash
# macOS et Linux
openssl rand -hex 32

# Windows (PowerShell)
$b = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
-join ($b | ForEach-Object { $_.ToString("x2") })
```

## 🌐 Tunnel Cloudflare

Le tunnel permet à ARK Stock de joindre le serveur sans ouvrir de port sur votre réseau.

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

### 2. Régler le tunnel

```bash
cloudflared tunnel login
cloudflared tunnel create ark-print

cat > ~/.cloudflared/config.yml << EOF
tunnel: <tunnel-id>
credentials-file: /Users/your-user/.cloudflared/<tunnel-id>.json

ingress:
  - hostname: ark-print.votredomaine.com
    service: http://localhost:8099
  - service: http_status:404
EOF

cloudflared tunnel route dns ark-print ark-print.votredomaine.com
cloudflared tunnel run ark-print
```

### 3. Le démarrer avec l'ordinateur (Linux)

```bash
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

## 🔧 Utilisation

### Dans ARK Stock

Ouvrez les réglages d'impression, saisissez l'adresse du tunnel et le jeton, puis testez la connexion.

### Page de réglages

Ouvrez `http://localhost:8099` sur l'ordinateur du serveur et saisissez l'`AUTH_TOKEN` du fichier `.env`. La page règle l'imprimante, envoie une étiquette de test et cherche les imprimantes du réseau.

Elle ne s'ouvre ni par le tunnel ni depuis un autre poste. Pour un serveur sans écran, passez par `ssh -L 8099:localhost:8099 utilisateur@serveur`.

Avec Docker, un changement fait dans la page dure jusqu'au prochain redémarrage. Modifiez aussi `.env` pour le garder. La recherche d'imprimantes y voit seulement le réseau interne de Docker.

### Imprimer depuis un autre logiciel

```bash
curl -X POST http://localhost:8099/api/print \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "zpl": "^XA^FO50,50^ADN,36,20^FDTest^FS^XZ",
    "jobId": "test-001"
  }'
```

Le ZPL brut est aussi accepté, avec `Content-Type: application/x-zpl`.

| Réponse | Sens |
|---|---|
| `200` | Étiquette envoyée |
| `202` | Long lot encore en cours d'envoi, ne pas le relancer |
| `401` | Jeton absent ou faux |
| `502` | Imprimante injoignable ou envoi interrompu, voir le message |
| `503` | Trop d'étiquettes en attente, ou imprimante à régler |

### État du serveur

```bash
curl http://localhost:8099/health
```

```json
{
  "success": true,
  "status": "healthy",
  "version": "1.0.3",
  "uptime": 3600
}
```

`GET /api/health` donne le même état et contrôle en plus le jeton.

## 📊 Journaux

Ils ne contiennent ni jeton ni contenu d'étiquette.

- Avec Docker, lancez `docker logs -f ark-print-server`.
- Sans Docker, ouvrez `combined.log` ou `error.log` dans le dossier `logs`, à côté du programme.

Si le dossier du programme est en lecture seule, indiquez un autre dossier dans la variable `ARK_PRINT_DATA_DIR` avant le démarrage. Le serveur y lira `.env` et y écrira ses journaux.

## 🔍 Dépannage

### L'imprimante n'imprime pas

- Vérifiez qu'elle est allumée, reliée au réseau et chargée en étiquettes.
- Testez son adresse depuis l'ordinateur du serveur avec `ping 192.168.1.50`, puis `nc -zv 192.168.1.50 9100`.
- Regardez les journaux.

### ARK Stock ne joint pas le serveur

- Vérifiez que `http://localhost:8099/health` répond sur l'ordinateur du serveur.
- Vérifiez que le tunnel tourne.
- Si le tunnel est sur une autre machine, réglez `BIND_ADDRESS` ou `HOST`.

### Le jeton est refusé

Copiez à nouveau la valeur d'`AUTH_TOKEN` dans ARK Stock, sans espace.

### Docker ne démarre pas

```bash
docker logs ark-print-server
docker restart ark-print-server
```

## 🛠️ Développement

```bash
npm install
npm run dev
npm test

# Image Docker locale
docker build -t ark-print-server:dev .
docker run --rm -p 127.0.0.1:8099:8099 --env-file .env -e HOST=0.0.0.0 ark-print-server:dev
```

## 🤝 Aide

- 📧 [info@ark.swiss](mailto:info@ark.swiss)
- 🐛 [Signaler un problème](https://github.com/arkswiss/ark-print-server/issues)

## 📝 Licence

MIT © 2025 ARK Stock
