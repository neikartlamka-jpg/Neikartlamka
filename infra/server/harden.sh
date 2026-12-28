#!/usr/bin/env bash
# One-time hardening of the Ubuntu 24.04 server (phase3plan.md section 8 "Server"; runbook infra/runbooks/site-down.md).
# Run as root after the deploy user can log in with its SSH key:
#
#   DEPLOY_USER=deploy bash infra/server/harden.sh
#
# Safe to run again. It refuses to switch off root or password logins unless DEPLOY_USER has an authorized key, so
# it cannot lock you out. What it does:
#   - SSH: keys only, no root, only DEPLOY_USER; reachable only over Tailscale once tailscale0 exists
#   - firewall: default deny in; 80/443 only from Cloudflare (also for Docker-published ports: cloudflare-only.sh)
#   - automatic security updates (with a reboot at 03:15 India time when one needs it)
#   - clock synced to the Indian government time servers (CERT-In direction of 28 April 2022)
#   - logs: journald persistent, kept up to 400 days; Docker containers log to journald
#   - kernel network hardening (sysctl), Docker daemon defaults (no-new-privileges, live-restore)
set -Eeuo pipefail
[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }
: "${DEPLOY_USER:?set DEPLOY_USER (the account Kamal and people log in as)}"
HERE="$(cd "$(dirname "$0")" && pwd)"
export DEBIAN_FRONTEND=noninteractive

say() { printf '\n== %s\n' "$*"; }

say "packages"
apt-get update -qq
apt-get install -y -qq ufw unattended-upgrades chrony curl ipset auditd >/dev/null

say "SSH"
home="$(getent passwd "$DEPLOY_USER" | cut -d: -f6 || true)"
if [[ -z "$home" || ! -s "$home/.ssh/authorized_keys" ]]; then
  echo "!! $DEPLOY_USER has no ~/.ssh/authorized_keys: leaving SSH logins as they are. Add the key, then run again." >&2
else
  cat > /etc/ssh/sshd_config.d/10-neikart.conf <<CONF
# infra/server/harden.sh
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey
AllowUsers $DEPLOY_USER
X11Forwarding no
AllowAgentForwarding no
MaxAuthTries 3
LoginGraceTime 20
ClientAliveInterval 300
ClientAliveCountMax 2
CONF
  sshd -t && systemctl reload ssh
  echo "SSH: keys only, no root, only $DEPLOY_USER"
fi

say "firewall"
ufw --force default deny incoming >/dev/null
ufw --force default allow outgoing >/dev/null
if ip link show tailscale0 >/dev/null 2>&1; then
  ufw allow in on tailscale0 to any port 22 proto tcp >/dev/null
  ufw delete limit 22/tcp >/dev/null 2>&1 || true
  echo "SSH only over Tailscale"
else
  ufw limit 22/tcp >/dev/null
  echo "!! tailscale0 not found: SSH stays open to the internet (rate-limited). Install Tailscale, then run again."
fi
# Host ports 80/443 (for anything not in Docker) only from Cloudflare.
for cidr in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do
  [[ "$cidr" =~ ^[0-9a-f:.]+/[0-9]+$ ]] || { echo "unexpected Cloudflare range '$cidr'" >&2; exit 1; }
  ufw allow proto tcp from "$cidr" to any port 80,443 comment cloudflare >/dev/null
done
ufw --force enable >/dev/null
# Docker publishes kamal-proxy's 80/443 around ufw, so the same allow-list goes into DOCKER-USER, refreshed weekly.
install -m 755 "$HERE/cloudflare-only.sh" /usr/local/sbin/neikart-cloudflare-only
install -m 644 "$HERE/neikart-cloudflare-only.service" "$HERE/neikart-cloudflare-only.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now neikart-cloudflare-only.timer >/dev/null
systemctl start neikart-cloudflare-only.service || echo "!! Docker not running yet: the Cloudflare rule applies when it starts"

say "automatic security updates"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<CONF
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
CONF
cat > /etc/apt/apt.conf.d/52neikart-unattended <<CONF
// infra/server/harden.sh: security updates only, reboot at 03:15 IST (21:45 UTC) when a kernel update needs it.
Unattended-Upgrade::Allowed-Origins { "\${distro_id}:\${distro_codename}-security"; "\${distro_id}ESMApps:\${distro_codename}-apps-security"; };
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "21:45";
CONF

say "clock (Indian time servers)"
mkdir -p /etc/chrony/sources.d
cat > /etc/chrony/sources.d/india.sources <<CONF
# NIC time servers (CERT-In: sync clocks to NIC or NPL), with the Indian NTP pool as a fallback.
server samay1.nic.in iburst prefer
server samay2.nic.in iburst prefer
pool in.pool.ntp.org iburst maxsources 2
CONF
sed -i 's/^pool /#pool /' /etc/chrony/chrony.conf
grep -q '^sourcedir /etc/chrony/sources.d' /etc/chrony/chrony.conf || echo 'sourcedir /etc/chrony/sources.d' >> /etc/chrony/chrony.conf
timedatectl set-timezone UTC
systemctl restart chrony

say "logs kept at least a year"
mkdir -p /etc/systemd/journald.conf.d /var/log/journal
cat > /etc/systemd/journald.conf.d/10-neikart.conf <<CONF
# infra/server/harden.sh: CERT-In asks for 180 days, DPDP rules for a year; kept up to 400 days (or 40 GB).
[Journal]
Storage=persistent
Compress=yes
SystemMaxUse=40G
MaxRetentionSec=400day
CONF
systemctl restart systemd-journald
cat > /etc/audit/rules.d/10-neikart.rules <<CONF
# Who ran what as root, and changes to logins and SSH.
-a always,exit -F arch=b64 -F euid=0 -F auid>=1000 -F auid!=unset -S execve -k root-commands
-w /etc/ssh/sshd_config -p wa -k sshd
-w /etc/ssh/sshd_config.d/ -p wa -k sshd
-w /etc/passwd -p wa -k identity
-w /etc/shadow -p wa -k identity
-w /etc/sudoers -p wa -k sudo
-w /etc/sudoers.d/ -p wa -k sudo
CONF
augenrules --load >/dev/null || true

say "Docker defaults"
mkdir -p /etc/docker
want='{ "log-driver": "journald", "log-opts": { "tag": "{{.Name}}" }, "no-new-privileges": true, "live-restore": true }'
if [[ -s /etc/docker/daemon.json ]] && ! grep -q '"no-new-privileges": true' /etc/docker/daemon.json; then
  echo "$want" > /etc/docker/daemon.json.neikart
  echo "!! /etc/docker/daemon.json exists: merge /etc/docker/daemon.json.neikart into it by hand, then restart docker"
elif [[ ! -s /etc/docker/daemon.json ]]; then
  echo "$want" > /etc/docker/daemon.json
  systemctl is-active --quiet docker && systemctl restart docker
fi

say "kernel network settings"
cat > /etc/sysctl.d/90-neikart.conf <<CONF
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv4.tcp_syncookies = 1
net.ipv4.icmp_echo_ignore_broadcasts = 1
kernel.kptr_restrict = 2
kernel.dmesg_restrict = 1
kernel.unprivileged_bpf_disabled = 1
fs.protected_symlinks = 1
fs.protected_hardlinks = 1
CONF
sysctl --system >/dev/null

say "done"
echo "Check: ufw status verbose; chronyc sources; journalctl --disk-usage; sshd -T | grep -E 'permitroot|password'"
