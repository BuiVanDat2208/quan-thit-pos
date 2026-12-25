#!/bin/sh
# Tạo chứng chỉ tự ký (10 năm) cho mseller.local + IP LAN. Dùng: ./gen-cert.sh [IP_LAN]
set -eu
DIR="$(cd "$(dirname "$0")" && pwd)/certs"
mkdir -p "$DIR"
IP="${1:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
IP="${IP:-127.0.0.1}"
HOST="$(hostname)"
if [ -f "$DIR/mseller.crt" ]; then echo "Đã có chứng chỉ tại $DIR (xoá để tạo lại)."; exit 0; fi
openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
  -keyout "$DIR/mseller.key" -out "$DIR/mseller.crt" \
  -subj "/C=VN/O=mSeller/CN=mseller.local" \
  -addext "subjectAltName=DNS:mseller.local,DNS:localhost,DNS:${HOST}.local,IP:${IP},IP:127.0.0.1"
chmod 600 "$DIR/mseller.key"
echo "Đã tạo chứng chỉ cho mseller.local / ${IP} tại $DIR"
