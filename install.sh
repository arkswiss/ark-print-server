#!/bin/bash

# ============================================
# Installation et mise à jour d'ARK Print Server
# ============================================

set -euo pipefail

# Le fichier .env contient le jeton : lecture réservée à l'utilisateur qui installe.
umask 077

SOURCE_URL="${ARK_PRINT_SOURCE_URL:-https://raw.githubusercontent.com/arkswiss/ark-print-server/main}"
INSTALL_DIR="${ARK_PRINT_INSTALL_DIR:-${HOME}/ark-print-server}"
HELP="partie « Mise à jour » sur https://github.com/arkswiss/ark-print-server"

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

# Réglage du fichier .env, sans commentaire, guillemets ni retour chariot. Vide s'il est absent.
setting() {
    [ -f "${INSTALL_DIR}/.env" ] || return 0
    sed -nE "s/^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=//p" "${INSTALL_DIR}/.env" |
        tail -n 1 | sed 's/[[:space:]]#.*//' | tr -d "\"' \r"
}

# Seul le conteneur de ce dossier peut être remplacé. Un serveur installé autrement a son propre
# jeton, et un serveur USB n'a pas d'équivalent ici : les remplacer arrêterait l'impression.
check_existing_server() {
    local health folder=""
    health="$(curl -fs --max-time 5 "http://127.0.0.1:$1/health" 2>/dev/null || true)"

    if [ "$(setting PRINTER_MODE)" = "usb" ] || [[ "$health" == *'"mode":"usb"'* ]]; then
        error "Ce poste imprime en USB. Cette version imprime seulement par le réseau, donc la mise à jour est annulée. Rien n'a changé, l'impression continue comme avant. Contact : info@ark.swiss"
    fi

    if folder="$(docker container inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' ark-print-server 2>/dev/null)"; then
        [ "$folder" -ef "$INSTALL_DIR" ] && return 0
    elif [ -z "$health" ]; then
        return 0
    fi
    error "Un autre serveur d'impression est déjà installé sur ce poste${folder:+, dans ${folder}}. Rien n'a changé. Pour le mettre à jour, voir la ${HELP}"
}

create_env() {
    local printer_ip="${PRINTER_IP:-}" printer_port="${PRINTER_PORT:-9100}" token
    if [ -z "$printer_ip" ]; then
        printer_ip="$(ask "Adresse IP de votre imprimante ZPL (exemple 192.168.1.50) : ")"
    fi
    is_private_ip "$printer_ip" || error "Adresse d'imprimante absente ou invalide. Relancez avec PRINTER_IP=192.168.x.x"
    is_port "$printer_port" || error "Port d'imprimante invalide."

    token="$(openssl rand -hex 32 2>/dev/null || od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
    [ "${#token}" -eq 64 ] || error "Impossible de créer un jeton."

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
    echo "🔐 Jeton à copier dans ARK Stock (il reste aussi dans ${INSTALL_DIR}/.env) :"
    echo ""
    echo "${token}"
    echo ""
}

main() {
    local port update="" version
    port="$(setting PORT)"
    port="${port:-8099}"
    check_existing_server "$port"

    command -v docker >/dev/null 2>&1 || error "Docker n'est pas installé. Voir https://docs.docker.com/get-docker/"
    docker compose version >/dev/null 2>&1 || error "Docker Compose n'est pas installé ou n'est pas à jour."
    docker info >/dev/null 2>&1 || error "Docker n'est pas démarré, ou ce compte n'a pas le droit de l'utiliser."

    mkdir -p "$INSTALL_DIR"
    cd "$INSTALL_DIR"
    INSTALL_DIR="$PWD"
    [ -f docker-compose.yml ] && update=1

    if [ -f .env ]; then
        chmod 600 .env
        info "Réglages existants gardés, le jeton ne change pas."
    else
        create_env
    fi

    info "Téléchargement de la nouvelle version..."
    curl -fsSL "${SOURCE_URL}/docker-compose.yml" -o docker-compose.yml.new || error "Téléchargement impossible."
    docker compose -f docker-compose.yml.new pull ||
        error "Mise en place impossible, voir le message ci-dessus. L'ancien serveur n'a pas été remplacé."

    # La nouvelle version relit les réglages du poste avant de prendre la place de l'ancienne.
    docker compose -f docker-compose.yml.new run --rm --no-deps -T ark-print-server \
        node -e "require('./src/config')" </dev/null ||
        error "Réglage à corriger dans ${INSTALL_DIR}/.env, voir le message ci-dessus. L'ancien serveur n'a pas été remplacé."

    if [ -f docker-compose.yml ] && ! cmp -s docker-compose.yml docker-compose.yml.new; then
        cp docker-compose.yml "docker-compose.yml.$(date +%Y%m%d%H%M%S).bak"
    fi
    mv docker-compose.yml.new docker-compose.yml
    docker compose up -d --no-build

    for _ in $(seq 1 20); do
        version="$(curl -fs "http://127.0.0.1:${port}/health" 2>/dev/null | sed -n 's/.*"version":"\([^"]*\)".*/\1/p' || true)"
        if [ -n "$version" ]; then
            success "Print Server ${version} démarré : http://localhost:${port}"
            echo ""
            if [ -n "$update" ]; then
                echo "Dans ARK Stock, testez la connexion puis une étiquette."
                if [ -z "$(setting BIND_ADDRESS)" ]; then
                    echo "Le serveur répond maintenant sur cet ordinateur seulement. Si cloudflared tourne ailleurs, ajoutez"
                    echo "BIND_ADDRESS=0.0.0.0 dans ${INSTALL_DIR}/.env, puis lancez : cd ${INSTALL_DIR} && docker compose up -d"
                fi
            else
                echo "Prochaines étapes :"
                echo "1. Configurer Cloudflare Tunnel vers http://localhost:${port}"
                echo "2. Dans ARK Stock, ouvrir les réglages d'impression et saisir l'adresse du tunnel et le jeton"
            fi
            return 0
        fi
        sleep 1
    done
    error "Le serveur ne répond pas. Voir : cd ${INSTALL_DIR} && docker compose logs"
}

# Tout est lu avant d'être exécuté : un téléchargement coupé ne lance rien.
main "$@"
