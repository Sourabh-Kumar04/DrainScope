#!/bin/sh
set -eu

for data_dir in /var/lib/drainscope /var/backups; do
  mkdir -p "$data_dir"
  chown -R drainscope:drainscope "$data_dir"
done

umask 077
exec gosu drainscope "$@"
