#!/usr/bin/env bash
# Panel de instalación y administración del servidor de alertas (Debian / Ubuntu).
# Uso:  bash panel.sh      (como root)   ·   después de instalar, basta con:  panel
set -u

APP_DIR="${APP_DIR:-/opt/servidor}"
SRC_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
CONF="$APP_DIR/panel.conf"
CADDY_DIR="${CADDY_DIR:-/etc/caddy}"
DOMAIN=""; PORT=""; EMAIL=""; ORIGIN=""

G=$'\e[32m'; R=$'\e[31m'; Y=$'\e[33m'; B=$'\e[1m'; N=$'\e[0m'
ok()   { echo -e "${G}✔ $*${N}"; }
err()  { echo -e "${R}✘ $*${N}"; }
info() { echo -e "${Y}➜ $*${N}"; }
pause(){ echo; read -rp "Presiona Enter para volver al menú..." _; }

if [ "${PANEL_TEST:-}" != 1 ] && [ "$EUID" -ne 0 ]; then err "Ejecuta como root:  sudo bash panel.sh"; exit 1; fi

load_conf() { [ -f "$CONF" ] && . "$CONF"; return 0; }
save_conf() { printf 'DOMAIN=%q\nPORT=%q\nEMAIL=%q\nORIGIN=%q\n' "$DOMAIN" "$PORT" "$EMAIL" "$ORIGIN" > "$CONF"; }
installed() { [ -f "$APP_DIR/server.js" ] && [ -d "$APP_DIR/node_modules" ] || { err "El servidor no está instalado. Usa la opción 1."; return 1; }; }

node_run() {
  if [ "$EUID" -eq 0 ] && id alertas >/dev/null 2>&1; then runuser -u alertas -- node "$APP_DIR/server.js" "$@"
  else node "$APP_DIR/server.js" "$@"; fi
}

# ---------------------------------------------------------------- usuarios
add_user() {
  installed || return
  read -rp "Nombre de usuario: " u
  [[ "$u" =~ ^[A-Za-z0-9._-]{2,32}$ ]] || { err "Usuario no válido (2 a 32 caracteres: letras, números, . _ -)"; return; }
  read -rsp "Contraseña (mínimo 6 caracteres): " p1; echo
  read -rsp "Repite la contraseña: " p2; echo
  [ "$p1" = "$p2" ] || { err "Las contraseñas no coinciden"; return; }
  [ "${#p1}" -ge 6 ] || { err "La contraseña es muy corta"; return; }
  node_run adduser "$u" "$p1" >/dev/null && ok "Usuario '$u' guardado (si ya existía, se cambió su contraseña)"
}

list_users() {
  installed || return
  echo -e "${B}Usuarios con acceso:${N}"; node_run users | sed 's/^/  · /'
}

del_user() {
  installed || return
  mapfile -t US < <(node_run users | grep -v '^(ninguno)$')
  [ "${#US[@]}" -gt 0 ] || { info "No hay usuarios."; return; }
  local i=1; for u in "${US[@]}"; do echo "  $i) $u"; i=$((i+1)); done
  read -rp "Número del usuario a eliminar (Enter para cancelar): " n
  if ! [[ "$n" =~ ^[0-9]+$ ]] || [ "$n" -lt 1 ] || [ "$n" -gt "${#US[@]}" ]; then info "Cancelado."; return; fi
  local u="${US[$((n-1))]}"
  read -rp "¿Eliminar a '$u'? Perderá el acceso de inmediato (s/N): " c
  [[ "$c" =~ ^[sS]$ ]] && node_run deluser "$u" >/dev/null && ok "Acceso de '$u' eliminado" || info "Cancelado."
}

# ---------------------------------------------------------------- instalación
install_node() {
  local v; v="$(node -v 2>/dev/null | sed 's/^v//;s/\..*//')"
  if [ -n "$v" ] && [ "$v" -ge 18 ]; then ok "Node.js $(node -v) ya instalado"; return 0; fi
  info "Instalando Node.js 22..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs || { err "No se pudo instalar Node.js"; return 1; }
}

install_caddy() {
  if command -v caddy >/dev/null; then ok "Caddy ya instalado"; return 0; fi
  info "Instalando Caddy..."
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy || { err "No se pudo instalar Caddy. Mira caddyserver.com/docs/install"; return 1; }
}

paste_cert() {
  mkdir -p "$CADDY_DIR"
  local P="$CADDY_DIR/origen.pem" K="$CADDY_DIR/origen.key"
  echo -e "Pega el ${B}CERTIFICADO DE ORIGEN${N} (empieza con -----BEGIN CERTIFICATE-----)"
  echo "y al terminar presiona Ctrl+D:"; cat > "$P.new"
  echo; echo -e "Pega la ${B}CLAVE PRIVADA${N} (empieza con -----BEGIN PRIVATE KEY-----)"
  echo "y al terminar presiona Ctrl+D:"; cat > "$K.new"
  if openssl x509 -in "$P.new" -noout 2>/dev/null && openssl pkey -in "$K.new" -noout 2>/dev/null; then
    local a b
    a="$(openssl x509 -in "$P.new" -noout -pubkey | openssl md5)"; b="$(openssl pkey -in "$K.new" -pubout | openssl md5)"
    if [ "$a" != "$b" ]; then err "El certificado y la clave no corresponden entre sí."; rm -f "$P.new" "$K.new"; return 1; fi
    mv "$P.new" "$P"; mv "$K.new" "$K"
    id caddy >/dev/null 2>&1 && chown caddy:caddy "$P" "$K"
    chmod 644 "$P"; chmod 600 "$K"; ok "Certificado guardado"
  else
    err "El texto pegado no es un certificado/clave válidos. Inténtalo de nuevo."; rm -f "$P.new" "$K.new"; return 1
  fi
}

ensure_cert() {
  if [ -f "$CADDY_DIR/origen.pem" ] && [ -f "$CADDY_DIR/origen.key" ]; then
    read -rp "Ya hay un certificado. ¿Reemplazarlo? (s/N): " c; [[ "$c" =~ ^[sS]$ ]] || return 0
  fi
  until paste_cert; do read -rp "¿Intentar de nuevo? (S/n): " c; [[ "$c" =~ ^[nN]$ ]] && return 1; done
}

write_service() {
  cat > /etc/systemd/system/alertas.service <<EOF
[Unit]
Description=Servidor de alertas de precios
After=network.target

[Service]
WorkingDirectory=$APP_DIR
ExecStart=$(command -v node) server.js
Environment=VAPID_SUBJECT=mailto:$EMAIL
Environment=ALLOWED_ORIGIN=$ORIGIN
Restart=always
User=alertas

[Install]
WantedBy=multi-user.target
EOF
}

write_caddyfile() {
  [ -f "$CADDY_DIR/Caddyfile" ] && cp "$CADDY_DIR/Caddyfile" "$CADDY_DIR/Caddyfile.bak.$(date +%s)"
  cat > "$CADDY_DIR/Caddyfile" <<EOF
{
	auto_https disable_redirects
}

$DOMAIN:$PORT {
	tls $CADDY_DIR/origen.pem $CADDY_DIR/origen.key
	reverse_proxy 127.0.0.1:3000
}
EOF
  caddy validate --config "$CADDY_DIR/Caddyfile" --adapter caddyfile >/dev/null 2>&1 && ok "Caddyfile válido" || err "Caddy reporta un problema en el Caddyfile"
}

test_api() {
  sleep 2
  local out; out="$(curl -sk --max-time 8 --resolve "$DOMAIN:$PORT:127.0.0.1" "https://$DOMAIN:$PORT/api/me" 2>&1)"
  if echo "$out" | grep -q '"error":"auth"'; then ok "Servidor y HTTPS funcionando en https://$DOMAIN:$PORT"
  else err "No respondió como se esperaba: ${out:-sin respuesta}"; info "Mira la opción 7 (registros)."; fi
}

install_all() {
  load_conf
  info "Instalando paquetes base..."
  apt-get update -y && apt-get install -y curl openssl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https || { err "Falló apt"; return; }
  install_node || return

  read -rp "Dominio [${DOMAIN:-tradin.conectando.top}]: " d; DOMAIN="${d:-${DOMAIN:-tradin.conectando.top}}"
  read -rp "Puerto HTTPS [${PORT:-8443}]: " d; PORT="${d:-${PORT:-8443}}"
  if ss -tlnp 2>/dev/null | grep -E ":$PORT\b" | grep -qv caddy; then
    err "El puerto $PORT ya lo usa otro programa."; read -rp "¿Continuar de todos modos? (s/N): " c; [[ "$c" =~ ^[sS]$ ]] || return
  fi
  while :; do read -rp "Tu correo (para las notificaciones) [${EMAIL:-}]: " d; EMAIL="${d:-${EMAIL:-}}"; [[ "$EMAIL" == *@*.* ]] && break; err "Correo no válido"; done
  read -rp "Página que usará el servidor [${ORIGIN:-https://sapopipon.github.io}]: " d; ORIGIN="${d:-${ORIGIN:-https://sapopipon.github.io}}"

  mkdir -p "$APP_DIR"
  [ -f "$SRC_DIR/server.js" ] || [ -f "$APP_DIR/server.js" ] || { err "No encuentro server.js junto a panel.sh"; return; }
  if [ "$SRC_DIR" != "$APP_DIR" ]; then cp "$SRC_DIR/server.js" "$SRC_DIR/package.json" "$SRC_DIR/panel.sh" "$APP_DIR/"; fi
  chmod +x "$APP_DIR/panel.sh"; ln -sf "$APP_DIR/panel.sh" /usr/local/bin/panel
  id alertas >/dev/null 2>&1 || useradd -r -s /usr/sbin/nologin -d "$APP_DIR" alertas
  mkdir -p "$APP_DIR/data"; chown -R alertas "$APP_DIR"
  info "Instalando dependencias..."
  (cd "$APP_DIR" && runuser -u alertas -- npm install --omit=dev --no-audit --no-fund) || { err "Falló npm install"; return; }
  save_conf; chown alertas "$CONF"

  install_caddy || return
  ensure_cert || return
  write_caddyfile
  write_service

  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow "$PORT"/tcp >/dev/null && ok "Puerto $PORT abierto en ufw"
  else info "Si tu proveedor tiene un firewall (panel web), abre el puerto $PORT/tcp."; fi

  systemctl daemon-reload; systemctl enable --now alertas >/dev/null 2>&1; systemctl restart alertas
  systemctl enable caddy >/dev/null 2>&1; systemctl restart caddy
  test_api
  echo; read -rp "¿Crear ahora el primer usuario? (S/n): " c; [[ "$c" =~ ^[nN]$ ]] || add_user
  echo; ok "Listo. Para volver a este panel escribe:  panel"
  info "Recuerda tener sin proxy ningún otro programa en el puerto $PORT, y la página con la dirección https://$DOMAIN:$PORT"
}

# ---------------------------------------------------------------- mantenimiento
status() {
  load_conf
  echo -e "Servidor de alertas: $(systemctl is-active alertas 2>/dev/null)   ·   Caddy: $(systemctl is-active caddy 2>/dev/null)"
  [ -n "$DOMAIN" ] && test_api
  installed >/dev/null 2>&1 && echo "Usuarios: $(node_run users | grep -vc '^(ninguno)$')"
}
restart_all() { systemctl restart alertas caddy && ok "Servicios reiniciados"; }
show_logs()   { journalctl -u alertas -n 60 --no-pager; }
change_cert() { load_conf; paste_cert && systemctl reload caddy 2>/dev/null && ok "Certificado actualizado"; }

update_server() {
  if [ "$SRC_DIR" = "$APP_DIR" ]; then err "Sube los archivos nuevos a otra carpeta y ejecuta bash panel.sh desde allí."; return; fi
  [ -f "$SRC_DIR/server.js" ] || { err "No hay server.js en $SRC_DIR"; return; }
  cp "$SRC_DIR/server.js" "$SRC_DIR/package.json" "$SRC_DIR/panel.sh" "$APP_DIR/"; chown -R alertas "$APP_DIR"
  (cd "$APP_DIR" && runuser -u alertas -- npm install --omit=dev --no-audit --no-fund) && systemctl restart alertas && ok "Servidor actualizado"
}

uninstall() {
  read -rp "¿Desinstalar el servidor de alertas? (s/N): " c; [[ "$c" =~ ^[sS]$ ]] || return
  systemctl disable --now alertas 2>/dev/null; rm -f /etc/systemd/system/alertas.service; systemctl daemon-reload
  read -rp "¿Borrar también usuarios y alertas guardadas? (s/N): " c
  if [[ "$c" =~ ^[sS]$ ]]; then rm -rf "$APP_DIR"; rm -f /usr/local/bin/panel; ok "Todo borrado"; else ok "Servicio quitado; tus datos siguen en $APP_DIR/data"; fi
  info "Caddy se dejó instalado. Quita el bloque de $DOMAIN en $CADDY_DIR/Caddyfile si ya no lo necesitas."
}

# ---------------------------------------------------------------- menú
while true; do
  clear; load_conf
  echo -e "${B}══════ Panel · Servidor de alertas ══════${N}"
  if [ -f "$APP_DIR/server.js" ]; then echo -e "Estado: servidor $(systemctl is-active alertas 2>/dev/null) · ${DOMAIN:-sin dominio}:${PORT:-}"; else echo "Estado: no instalado"; fi
  cat <<'MENU'

  1) Instalar / reinstalar todo
  2) Agregar usuario (o cambiar su contraseña)
  3) Eliminar usuario
  4) Ver usuarios
  5) Estado del servidor
  6) Reiniciar servicios
  7) Ver registros
  8) Cambiar certificado de Cloudflare
  9) Actualizar servidor desde esta carpeta
 10) Desinstalar
  0) Salir
MENU
  echo; read -rp "Opción: " o; echo
  case "$o" in
    1) install_all; pause;;
    2) add_user; pause;;
    3) del_user; pause;;
    4) list_users; pause;;
    5) status; pause;;
    6) restart_all; pause;;
    7) show_logs; pause;;
    8) change_cert; pause;;
    9) update_server; pause;;
    10) uninstall; pause;;
    0) exit 0;;
    *) ;;
  esac
done
