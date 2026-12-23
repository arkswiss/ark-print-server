#!/bin/bash

# ============================================
# Installation et mise à jour d'ARK Print Server
# ============================================

set -euo pipefail

# Le fichier .env contient le token : lecture réservée à l'utilisateur qui installe.
umask 077

SOURCE_URL="${ARK_PRINT_SOURCE_URL:-https://raw.githubusercontent.com/arkswiss/ark-print-server/main}"
INSTALL_DIR="${ARK_PRINT_INSTALL_DIR:-${HOME}/ark-print-server}"

info() { echo "ℹ️  $1"; }
success() { echo "✅ $1"; }
error() { echo "❌ $1" >&2; exit 1; }

is_private_ip() {
    local o='(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])'
    [[ "$1" =~ ^(10\.$o|172\.(1[6-9]|2[0-9]|3[01])|192\.168)\.$o\.$o$ ]]
}

is_port() {
    [[ "$1" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$1" -le 65535 ]
}

# Avec « curl | bash », l'entrée standard est le script : les réponses viennent du terminal.
ask() {
    local answer=""
    if { exec 3</dev/tty; } 2>/dev/null; then
        printf '%s' "$1" >/dev/tty
        read -r answer <&3 || true
        exec 3<&-
    fi
    printf '%s' "$answer"
}

create_env() {
    local printer_ip="${PRINTER_IP:-}" printer_port="${PRINTER_PORT:-9100}" token
    if [ -z "$printer_ip" ]; then
        printer_ip="$(ask "Adresse IP de votre imprimante ZPL (exemple 192.168.1.50) : ")"
    fi
    is_private_ip "$printer_ip" || error "Adresse d'imprimante absente ou invalide. Relancez avec PRINTER_IP=192.168.x.x"
    is_port "$printer_port" || error "Port d'imprimante invalide."

    token="$(openssl rand -hex 32 2>/dev/null || od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
    [ "${#token}" -eq 64 ] || error "Impossible de créer un token."

    cat > .env <<EOF
# Configuration ARK Print Server
PRINTER_IP=${printer_ip}
PRINTER_PORT=${printer_port}
AUTH_TOKEN=${token}
BIND_ADDRESS=127.0.0.1
PORT=8099
LOG_LEVEL=info
MAX_RETRIES=3
RETRY_DELAY_MS=2000
EOF
    success "Fichier .env créé"
    echo ""
    echo "🔐 Token à copier dans ARK Stock (il reste aussi dans ${INSTALL_DIR}/.env) :"
    echo ""
    echo "${token}"
    echo ""
}

main() {
    command -v docker >/dev/null 2>&1 || error "Docker n'est pas installé. Voir https://docs.docker.com/get-docker/"
    docker compose version >/dev/null 2>&1 || error "Docker Compose n'est pas installé ou n'est pas à jour."

    mkdir -p "$INSTALL_DIR"
    cd "$INSTALL_DIR"

    info "Téléchargement de la configuration..."
    curl -fsSL "${SOURCE_URL}/docker-compose.yml" -o docker-compose.yml.new || error "Téléchargement impossible."
    if [ -f docker-compose.yml ] && ! cmp -s docker-compose.yml docker-compose.yml.new; then
        cp docker-compose.yml "docker-compose.yml.$(date +%Y%m%d%H%M%S).bak"
    fi
    mv docker-compose.yml.new docker-compose.yml

    if [ -f .env ]; then
        chmod 600 .env
        info "Fichier .env existant conservé, le token ne change pas."
    else
        create_env
    fi

    info "Démarrage du Print Server..."
    docker compose pull
    docker compose up -d --no-build

    local port
    port="$(sed -n 's/^PORT=//p' .env | tail -n 1)"
    port="${port:-8099}"
    for _ in $(seq 1 20); do
        if curl -fs "http://127.0.0.1:${port}/health" >/dev/null 2>&1; then
            success "Print Server démarré : http://localhost:${port}"
            echo ""
            echo "Prochaines étapes :"
            echo "1. Configurer Cloudflare Tunnel vers http://localhost:${port}"
            echo "2. Dans ARK Stock, ouvrir les réglages d'impression et saisir l'adresse du tunnel et le token"
            return 0
        fi
        sleep 1
    done
    error "Le serveur ne répond pas. Voir : cd ${INSTALL_DIR} && docker compose logs"
}

# Tout est lu avant d'être exécuté : un téléchargement coupé ne lance rien.
main "$@"
