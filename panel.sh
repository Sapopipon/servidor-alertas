#!/usr/bin/env bash
# Panel de instalación y administración del servidor de alertas (Debian / Ubuntu).
# Uso:  bash panel.sh      (como root)   ·   después de instalar, basta con:  panel
set -u

APP_DIR="${APP_DIR:-/opt/servidor}"
SRC_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
CONF="$APP_DIR/panel.conf"
CADDY_DIR="${CADDY_DIR:-/etc/caddy}"
DOMAIN=""; PORT=""; EMAIL=""; ORIGIN=""; APP_URL=""

# ---- aspecto: UTF-8 si la terminal lo soporta, ASCII si no
case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in *[Uu][Tt][Ff]-8*|*[Uu][Tt][Ff]8*) UTF=1;; *) UTF=0;; esac
if [ -t 1 ] || [ -n "${PANEL_COLOR:-}" ]; then
  RD='\033[1;31m'; WH='\033[1;37m'; GY='\033[0;37m'; OR='\033[38;5;208m'; GN='\033[1;32m'
  YL='\033[1;33m'; BGR='\033[41;1;37m'; C_B='\033[1;36m'; C_O='\033[0m'
else RD=''; WH=''; GY=''; OR=''; GN=''; YL=''; BGR=''; C_B=''; C_O=''; fi
if [ "$UTF" -eq 1 ]; then TL='╔'; TR='╗'; BL='╚'; BRR='╝'; HZ='═'; VT='║'; LT='╠'; RT='╣'
else TL='+'; TR='+'; BL='+'; BRR='+'; HZ='='; VT='|'; LT='+'; RT='+'; fi
W=54
calc_w(){ local c; c="$(tput cols 2>/dev/null || echo 54)"; [[ "$c" =~ ^[0-9]+$ ]] || c=54
  [ "$c" -gt 54 ] && c=54; [ "$c" -lt 40 ] && c=40; W="$c"; }
rep_char(){ local i out=""; for ((i = 0; i < $2; i++)); do out+="$1"; done; printf '%s' "$out"; }

# ---- piezas de dibujo
hl(){ printf '%b%s%b\n' "$RD" "$(rep_char "$HZ" "$W")" "$C_O"; }
dash(){ printf '%b%s%b\n' "$RD" "$(rep_char "-" "$W")" "$C_O"; }
title(){ local t="$1" pad; pad=$(( (W - ${#t}) / 2 )); [ "$pad" -lt 0 ] && pad=0
  hl; printf '%*s%b%s%b\n' "$pad" "" "$GY" "$t" "$C_O"; hl; }
item(){ local col="${3:-$WH}"; printf ' %b[%s]%b>%b %b%s%b\n' "$GY" "$1" "$RD" "$C_O" "$col" "$2" "$C_O"; }
back(){ hl; printf ' %b[0]%b %b %s %b\n' "$GY" "$C_O" "$BGR" "${1:-Volver}" "$C_O"; hl; }
tag(){ case "$1" in on) printf '%b%-5s%b' "$GN" "[ON]" "$C_O";; off) printf '%b%-5s%b' "$RD" "[OFF]" "$C_O";;
  *) printf '%b%-5s%b' "$GY" "[--]" "$C_O";; esac; }
boxtop(){ printf '%b%s%s%s%b\n' "$RD" "$TL" "$(rep_char "$HZ" $((W - 2)))" "$TR" "$C_O"; }
boxbot(){ printf '%b%s%s%s%b\n' "$RD" "$BL" "$(rep_char "$HZ" $((W - 2)))" "$BRR" "$C_O"; }
boxlbl(){ local l="$1" n; n=$(( (W - 2 - ${#l}) / 2 ))
  printf '%b%s%s%s%s%s%b\n' "$RD" "$LT" "$(rep_char "$HZ" "$n")" "$l" "$(rep_char "$HZ" $((W - 2 - n - ${#l})))" "$RT" "$C_O"; }
bl_c=""; bl_n=0
kv(){ local l="$1" v="$2" cw="$3" room pad; room=$((cw - ${#l})); v="${v:0:$room}"; pad=$((cw - ${#l} - ${#v}))
  bl_c+="${GY}${l}${WH}${v}${C_O}$(printf '%*s' "$pad" '')"; bl_n=$((bl_n + cw)); }
brow(){ printf '%b%s%b %b%*s%b%s%b\n' "$RD" "$VT" "$C_O" "$bl_c" $((W - 3 - bl_n)) "" "$RD" "$VT" "$C_O"; bl_c=""; bl_n=0; }

ok(){ printf '%b✔%b %s\n' "$GN" "$C_O" "$*"; }
info(){ printf '%bℹ%b %s\n' "$C_B" "$C_O" "$*"; }
warn(){ printf '%b⚠%b %s\n' "$YL" "$C_O" "$*"; }
err(){ printf '%b✘%b %s\n' "$RD" "$C_O" "$*" >&2; }
ask(){ local __v="$1"; IFS= read -r -p "$2" "$__v" || eval "$__v=''"; }
ask_op(){ ask "$1" "$(printf '\n%b Ingresa una Opcion: %b' "$GY" "$C_O")"; }
pause(){ [ -t 0 ] || return 0; echo; local _; ask _ "Presiona ENTER para continuar..."; }
confirm_word(){ [ -n "${PANEL_YES:-}" ] && return 0; local c; ask c "$2 Escribe $1 para confirmar: "; [ "$c" = "$1" ]; }

if [ "${PANEL_TEST:-}" != 1 ] && [ "$EUID" -ne 0 ]; then err "Ejecuta como root:  sudo bash panel.sh"; exit 1; fi

load_conf() { [ -f "$CONF" ] && . "$CONF"; return 0; }
save_conf() { printf 'DOMAIN=%q\nPORT=%q\nEMAIL=%q\nORIGIN=%q\nAPP_URL=%q\n' "$DOMAIN" "$PORT" "$EMAIL" "$ORIGIN" "$APP_URL" > "$CONF"; }
installed() { [ -f "$APP_DIR/server.js" ] && [ -d "$APP_DIR/node_modules" ] || { err "El servidor no está instalado. Usa la opción 1."; return 1; }; }

node_run() {
  if [ "$EUID" -eq 0 ] && id alertas >/dev/null 2>&1; then runuser -u alertas -- node "$APP_DIR/server.js" "$@"
  else node "$APP_DIR/server.js" "$@"; fi
}

public_ip() {
  local ip=""
  [ -n "${PANEL_TEST:-}" ] && { printf '?'; return; }
  command -v curl >/dev/null && ip="$(curl -4fsS --max-time 3 https://api.ipify.org 2>/dev/null || true)"
  [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  printf '%s' "${ip:-?}"
}
os_name() { ( . /etc/os-release 2>/dev/null && printf '%s' "${PRETTY_NAME:-Linux}" ) || printf 'Linux'; }
svc_on() { systemctl is-active --quiet "$1" 2>/dev/null; }

sysinfo() {
  local tot used fr
  read -r tot used fr <<<"$(free -m 2>/dev/null | awk '/^Mem:/ {print $2, $3, $7}')"
  tot="${tot:-0}"; used="${used:-0}"; fr="${fr:-0}"
  boxtop
  kv "S.O: " "$(os_name)" 30; kv "Fecha: " "$(date +%d-%m-%Y)" 20; brow
  kv "IP: " "$PANEL_IP" 30;   kv "Hora: " "$(date +%T)" 20; brow
  boxlbl "ram"
  kv "Total: " "$(awk -v m="$tot" 'BEGIN{printf "%.2fGB", m/1024}')" 16
  kv "En Uso: " "${used}MB" 17; kv "Libre: " "${fr}MB" 17; brow
  boxbot
}

# ================================================================ USUARIOS (con fecha de vencimiento)
valid_user() { [[ "${1:-}" =~ ^[A-Za-z0-9._-]{2,32}$ ]]; }
valid_secret() { [[ "${1:-}" =~ ^[A-Za-z0-9._@#%+=-]{4,128}$ ]]; }

pick_user() {
  local names=() n i=0 sel
  mapfile -t names < <(node_run users | grep -v '^$')
  [ "${#names[@]}" -gt 0 ] || { warn "No hay usuarios creados."; return 1; }
  for n in "${names[@]}"; do i=$((i + 1)); item "$i" "$n"; done
  ask sel " Usuario (numero o nombre): "
  if [[ "$sel" =~ ^[0-9]+$ ]] && [ "$sel" -ge 1 ] && [ "$sel" -le "${#names[@]}" ]; then PICKED="${names[$((sel - 1))]}"; else PICKED="$sel"; fi
  printf '%s\n' "${names[@]}" | grep -qx -- "$PICKED" || { err "Ese usuario no existe."; return 1; }
}

INF="inf"; [ "$UTF" -eq 1 ] && INF="∞"
ago() { local s="$1"; if [ "$s" -lt 60 ]; then echo "${s}s"; elif [ "$s" -lt 3600 ]; then echo "$((s / 60))m"
  elif [ "$s" -lt 86400 ]; then echo "$((s / 3600))h"; else echo "$((s / 86400))d"; fi; }

u_new() {
  installed || return 1; load_conf
  local name secret days exp dev
  ask name " Nombre de usuario (2-32: letras, numeros . _ -): "
  valid_user "$name" || { err "Nombre invalido."; return 1; }
  ask secret " Clave (4-128: letras, numeros . _ @ # % + = -): "
  valid_secret "$secret" || { err "Clave invalida."; return 1; }
  ask days " Dias de duracion [30]: "; days="${days:-30}"
  [[ "$days" =~ ^[0-9]+$ ]] && [ "$days" -ge 1 ] && [ "$days" -le 3650 ] || { err "Dias invalidos (1-3650)."; return 1; }
  ask dev " Dispositivos permitidos [2] (0 = sin limite): "; dev="${dev:-2}"
  [[ "$dev" =~ ^[0-9]+$ ]] && [ "$dev" -le 50 ] || { err "Numero invalido (0-50)."; return 1; }
  exp="$(node_run adduser "$name" "$secret" "$days" "$dev" 2>&1)" || { err "No se pudo crear: $exp"; return 1; }
  [ "$dev" = 0 ] && dev="sin limite"
  echo; hl
  printf ' %bUsuario :%b %s\n %bClave   :%b %s\n %bVence   :%b %s (%s dias)\n %bDisp.   :%b %s\n %bApp     :%b %s\n' \
    "$GY" "$WH" "$name" "$GY" "$WH" "$secret" "$GY" "$WH" "$exp" "$days" "$GY" "$WH" "$dev" "$GY" "$WH" "${APP_URL:-?}"
  printf '%b' "$C_O"; hl; ok "Usuario creado."
  info "La clave se guarda cifrada: anótala ahora, el panel ya no podrá mostrarla."
}

u_renew() {
  installed || return 1; pick_user || return 1
  local days new
  ask days " Dias a sumar [30]: "; days="${days:-30}"
  [[ "$days" =~ ^[0-9]+$ ]] && [ "$days" -ge 1 ] && [ "$days" -le 3650 ] || { err "Dias invalidos (1-3650)."; return 1; }
  new="$(node_run renew "$PICKED" "$days" 2>&1)" || { err "No se pudo renovar: $new"; return 1; }
  ok "$PICKED renovado: vence el $new."
}

u_passwd() {
  installed || return 1; pick_user || return 1
  local secret r
  ask secret " Nueva clave: "
  valid_secret "$secret" || { err "Clave invalida."; return 1; }
  r="$(node_run passwd "$PICKED" "$secret" 2>&1)" || { err "No se pudo cambiar: $r"; return 1; }
  ok "Clave de $PICKED cambiada. Sus sesiones abiertas siguen; usa 'Cerrar sesiones' si quieres que vuelva a entrar."
}

u_remove() {
  installed || return 1; pick_user || return 1
  local a; ask a " Eliminar '$PICKED'? [s/N]: "
  case "$a" in s|S|y|Y) node_run deluser "$PICKED" >/dev/null && ok "Usuario eliminado. Pierde el acceso de inmediato." || err "No se pudo eliminar.";; *) info "Sin cambios.";; esac
}

u_lock() {
  installed || return 1; pick_user || return 1
  local r; r="$(node_run lock "$PICKED" 2>&1)" && ok "$PICKED $r." || err "$r"
}

u_list() {
  installed || return 1
  local -A DV=(); local u e left st col n=0 c m
  while IFS='|' read -r u c m; do [ -n "$u" ] || continue; [ "$m" = 0 ] && m="$INF"; DV["$u"]="$c/$m"; done < <(node_run devs)
  while IFS='|' read -r u e left st; do
    [ -n "$u" ] || continue; n=$((n + 1))
    case "$st" in VENCIDO) col="$RD";; BLOQUEADO) col="$YL";; *) col="$GN";; esac
    if [ "$left" -ge 9999 ]; then left="--"; else left="${left}d"; fi
    printf ' %b%-14s%b %-10s %b%5s%b %b%-9s%b %b%s%b\n' "$WH" "$u" "$GY" "$e" "$WH" "$left" "$C_O" "$col" "$st" "$C_O" "$GY" "${DV[$u]:-0/?}" "$C_O"
  done < <(node_run list)
  if [ "$n" -eq 0 ]; then warn "No hay usuarios creados."; else info "Ultima columna: dispositivos con sesion abierta / permitidos."; fi
}

u_online() {
  installed || return 1
  local u d ip s n=0 on=0 col lbl
  while IFS='|' read -r u d ip s; do
    [ -n "$u" ] || continue; n=$((n + 1))
    if [ "$s" -lt 180 ]; then col="$GN"; lbl="conectado"; on=$((on + 1)); else col="$GY"; lbl="hace $(ago "$s")"; fi
    printf ' %b%-12s%b %-13s %b%s%b\n' "$WH" "$u" "$GY" "$d" "$col" "$lbl" "$C_O"
    printf '   %bIP: %s%b\n' "$GY" "$ip" "$C_O"
  done < <(node_run conn)
  if [ "$n" -eq 0 ]; then info "No hay dispositivos con sesion abierta."
  else printf '\n %bConectados ahora:%b %s   %bSesiones abiertas:%b %s\n' "$GY" "$WH" "$on" "$GY" "$WH" "$n"; fi
  printf '%b' "$C_O"; info "Conectado = uso la app en los ultimos 3 minutos."
}

u_kick() {
  installed || return 1; pick_user || return 1
  local n; n="$(node_run kick "$PICKED" 2>&1)" && ok "Sesiones cerradas de $PICKED: $n (tendra que volver a entrar)." || err "$n"
}
u_setdev() {
  installed || return 1; pick_user || return 1
  local v; ask v " Dispositivos permitidos para $PICKED (0 = sin limite): "
  [[ "$v" =~ ^[0-9]+$ ]] && [ "$v" -le 50 ] || { err "Numero invalido (0-50)."; return 1; }
  node_run setdev "$PICKED" "$v" >/dev/null && ok "$PICKED ahora puede usar $v dispositivo(s)."
}
u_kickall() {
  installed || return 1
  confirm_word CERRAR "Se cerraran las sesiones de TODOS los usuarios (tendran que volver a entrar)." || { info "Sin cambios."; return; }
  ok "Sesiones cerradas: $(node_run kickall)"
}

u_expired() {
  installed || return 1
  local n; n="$(node_run expired)"; ok "Usuarios vencidos eliminados: $n"
}
u_all_remove() {
  installed || return 1
  confirm_word BORRAR "Se eliminaran TODOS los usuarios." || { info "Sin cambios."; return; }
  ok "Usuarios eliminados: $(node_run delall)"
}

users_menu() {
  installed || { pause; return; }
  local op
  while true; do
    clear 2>/dev/null || true; calc_w
    title "ADMINISTRACION DE USUARIOS"
    item 1 "NUEVO USUARIO"
    item 2 "RENOVAR USUARIO"
    item 3 "CAMBIAR CLAVE DE USUARIO"
    item 4 "REMOVER USUARIO" "$OR"
    item 5 "BLOQUEAR/DESBLOQUEAR USUARIO"
    dash
    item 6 "DETALLES DE TODOS LOS USUARIOS" "$GY"
    item 7 "MONITOR DE USUARIOS CONECTADOS"
    dash
    item 8 "CERRAR SESIONES DE UN USUARIO"
    item 9 "CAMBIAR LIMITE DE DISPOSITIVOS"
    item 10 "CERRAR TODAS LAS SESIONES" "$OR"
    dash
    item 11 "ELIMINAR USUARIOS VENCIDOS"
    item 12 "ELIMINAR TODOS LOS USUARIOS" "$OR"
    back
    ask_op op
    case "$op" in
      1) u_new; pause;; 2) u_renew; pause;; 3) u_passwd; pause;; 4) u_remove; pause;; 5) u_lock; pause;;
      6) echo; u_list; pause;; 7) echo; u_online; pause;;
      8) u_kick; pause;; 9) u_setdev; pause;; 10) u_kickall; pause;;
      11) u_expired; pause;; 12) u_all_remove; pause;;
      0) return 0;; *) echo " Opcion invalida"; sleep 1;;
    esac
  done
}

# ================================================================ INSTALACIÓN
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
  echo -e "Pega el ${WH}CERTIFICADO DE ORIGEN${C_O} (empieza con -----BEGIN CERTIFICATE-----)"
  echo "y al terminar presiona Ctrl+D:"; cat > "$P.new"
  echo; echo -e "Pega la ${WH}CLAVE PRIVADA${C_O} (empieza con -----BEGIN PRIVATE KEY-----)"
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
    local c; ask c "Ya hay un certificado. ¿Reemplazarlo? (s/N): "; [[ "$c" =~ ^[sS]$ ]] || return 0
  fi
  until paste_cert; do local c; ask c "¿Intentar de nuevo? (S/n): "; [[ "$c" =~ ^[nN]$ ]] && return 1; done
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
  else err "No respondió como se esperaba: ${out:-sin respuesta}"; info "Mira la opción de registros."; fi
}

install_all() {
  load_conf
  info "Instalando paquetes base..."
  apt-get update -y && apt-get install -y curl openssl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https || { err "Falló apt"; return; }
  install_node || return

  local d c
  ask d "Dominio [${DOMAIN:-tradin.conectando.top}]: "; DOMAIN="${d:-${DOMAIN:-tradin.conectando.top}}"
  ask d "Puerto HTTPS [${PORT:-8443}]: "; PORT="${d:-${PORT:-8443}}"
  if ss -tlnp 2>/dev/null | grep -E ":$PORT\b" | grep -qv caddy; then
    err "El puerto $PORT ya lo usa otro programa."; ask c "¿Continuar de todos modos? (s/N): "; [[ "$c" =~ ^[sS]$ ]] || return
  fi
  while :; do ask d "Tu correo (para las notificaciones) [${EMAIL:-}]: "; EMAIL="${d:-${EMAIL:-}}"; [[ "$EMAIL" == *@*.* ]] && break; err "Correo no válido"; done
  ask d "Dirección de tu app en GitHub Pages [${APP_URL:-https://sapopipon.github.io/Trading/}]: "; APP_URL="${d:-${APP_URL:-https://sapopipon.github.io/Trading/}}"
  ORIGIN="$(printf '%s' "$APP_URL" | awk -F/ '{print $1"//"$3}')"

  mkdir -p "$APP_DIR"
  [ -f "$SRC_DIR/server.js" ] || [ -f "$APP_DIR/server.js" ] || { err "No encuentro server.js junto a panel.sh"; return; }
  if [ "$SRC_DIR" != "$APP_DIR" ]; then cp "$SRC_DIR/server.js" "$SRC_DIR/indicators.js" "$SRC_DIR/engtest.js" "$SRC_DIR/package.json" "$SRC_DIR/panel.sh" "$APP_DIR/"; fi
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
  echo; ask c "¿Crear ahora el primer usuario? (S/n): "; [[ "$c" =~ ^[nN]$ ]] || u_new
  echo; ok "Listo. Para volver a este panel escribe:  panel"
}

# ================================================================ MANTENIMIENTO
status() {
  load_conf
  echo
  printf ' %b%-22s%b ' "$WH" "Servidor de alertas" "$C_O"; if svc_on alertas; then tag on; else tag off; fi; echo
  printf ' %b%-22s%b ' "$WH" "Caddy (HTTPS)" "$C_O"; if svc_on caddy; then tag on; else tag off; fi; echo
  [ -n "$DOMAIN" ] && { echo; test_api; }
  installed >/dev/null 2>&1 && printf '\n %bUsuarios:%b %s\n' "$GY" "$WH" "$(node_run users | grep -vc '^$')"
  printf '%b' "$C_O"
}
eng_test() {
  installed || return 1
  [ -f "$APP_DIR/engtest.js" ] || { err "Falta engtest.js: sube el archivo a GitHub y usa la opción 7 (actualizar)."; return 1; }
  local tf; ask tf " Temporalidad a revisar [15m] (1m, 5m, 7m, 11m, 15m, 30m, 1h, 4h, 1d): "; tf="${tf:-15m}"
  [[ "$tf" =~ ^(1m|5m|7m|11m|15m|30m|1h|4h|1d)$ ]] || { err "Temporalidad invalida."; return 1; }
  if [ "$EUID" -eq 0 ] && id alertas >/dev/null 2>&1; then runuser -u alertas -- node "$APP_DIR/engtest.js" "$tf"
  else node "$APP_DIR/engtest.js" "$tf"; fi
}
restart_all() { systemctl restart alertas caddy && ok "Servicios reiniciados"; }
show_logs()   { journalctl -u alertas -n 60 --no-pager; }
change_cert() { load_conf; paste_cert && systemctl reload caddy 2>/dev/null && ok "Certificado actualizado"; }

update_server() {
  if [ "$SRC_DIR" = "$APP_DIR" ]; then err "Sube los archivos nuevos a otra carpeta y ejecuta bash panel.sh desde allí."; return; fi
  [ -f "$SRC_DIR/server.js" ] || { err "No hay server.js en $SRC_DIR"; return; }
  cp "$SRC_DIR/server.js" "$SRC_DIR/indicators.js" "$SRC_DIR/engtest.js" "$SRC_DIR/package.json" "$SRC_DIR/panel.sh" "$APP_DIR/"; chown -R alertas "$APP_DIR"
  (cd "$APP_DIR" && runuser -u alertas -- npm install --omit=dev --no-audit --no-fund) && systemctl restart alertas && ok "Servidor actualizado"
}

uninstall() {
  confirm_word DESINSTALAR "Se quitará el servidor de alertas." || { info "Sin cambios."; return; }
  systemctl disable --now alertas 2>/dev/null; rm -f /etc/systemd/system/alertas.service; systemctl daemon-reload
  local c; ask c "¿Borrar también usuarios y alertas guardadas? (s/N): "
  if [[ "$c" =~ ^[sS]$ ]]; then rm -rf "$APP_DIR"; rm -f /usr/local/bin/panel; ok "Todo borrado"; else ok "Servicio quitado; tus datos siguen en $APP_DIR/data"; fi
  info "Caddy se dejó instalado. Quita el bloque de $DOMAIN en $CADDY_DIR/Caddyfile si ya no lo necesitas."
}

# ================================================================ MENÚ PRINCIPAL
PANEL_IP="$(public_ip)"
while true; do
  clear 2>/dev/null || true; calc_w; load_conf
  title "PANEL DE ALERTAS · TRADING"
  sysinfo
  echo
  if [ -f "$APP_DIR/server.js" ]; then
    printf ' %b%-22s%b ' "$WH" "Servidor de alertas" "$C_O"; if svc_on alertas; then tag on; else tag off; fi; printf ' %b%s:%s%b\n' "$GY" "${DOMAIN:-}" "${PORT:-}" "$C_O"
    printf ' %b%-22s%b ' "$WH" "Caddy (HTTPS)" "$C_O"; if svc_on caddy; then tag on; else tag off; fi; echo
  else
    printf ' %bEstado: no instalado%b\n' "$GY" "$C_O"
  fi
  hl
  item 1 "INSTALAR / REINSTALAR TODO"
  item 2 "ADMINISTRACION DE USUARIOS"
  dash
  item 3 "ESTADO DEL SERVIDOR"
  item 4 "REINICIAR SERVICIOS"
  item 5 "VER REGISTROS"
  dash
  item 6 "CAMBIAR CERTIFICADO DE CLOUDFLARE"
  item 7 "ACTUALIZAR SERVIDOR DESDE ESTA CARPETA"
  item 8 "DESINSTALAR" "$OR"
  dash
  item 9 "PROBAR VELAS ENVOLVENTES (diagnostico)"
  back "Salir"
  ask_op o
  case "$o" in
    1) install_all; pause;;
    2) users_menu;;
    3) status; pause;;
    4) restart_all; pause;;
    5) show_logs; pause;;
    6) change_cert; pause;;
    7) update_server; pause;;
    8) uninstall; pause;;
    9) eng_test; pause;;
    0) exit 0;;
    *) echo " Opcion invalida"; sleep 1;;
  esac
done
