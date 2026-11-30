#!/bin/sh
set -eu
ssh-keygen -A

profile() {
  port=$1
  cat > "/tmp/sshd-$port.conf" <<CONFIG
Port $port
PidFile /tmp/sshd-$port.pid
HostKey /etc/ssh/ssh_host_rsa_key
HostKeyAlgorithms $2
KexAlgorithms $3
Ciphers $4
MACs $5
AllowUsers tester
PasswordAuthentication yes
PermitRootLogin no
CONFIG
  /usr/sbin/sshd -e -f "/tmp/sshd-$port.conf"
}

profile 2201 ssh-rsa diffie-hellman-group1-sha1 aes128-cbc,3des-cbc hmac-sha1,hmac-md5
profile 2202 ssh-rsa diffie-hellman-group14-sha1 aes128-cbc,aes128-ctr hmac-sha1,hmac-sha2-256
profile 2203 ssh-rsa diffie-hellman-group-exchange-sha1 aes128-cbc,aes128-ctr hmac-sha1,hmac-sha2-256
profile 2204 ssh-rsa diffie-hellman-group1-sha1,diffie-hellman-group14-sha1,diffie-hellman-group-exchange-sha1 aes128-cbc,3des-cbc hmac-sha1,hmac-md5
# One host key with two signature algorithms lets both connections verify the same key.
profile 2205 rsa-sha2-512,ssh-rsa curve25519-sha256,diffie-hellman-group14-sha1 aes128-ctr,aes256-ctr hmac-sha2-256,hmac-sha1
exec tail -f /dev/null
