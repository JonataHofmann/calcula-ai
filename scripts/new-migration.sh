#!/usr/bin/env bash
# Cria migration com timestamp posterior a todas as existentes do serviço.
# Uso: scripts/new-migration.sh <api|banking-ms|bff> <nome-kebab>
set -euo pipefail
cd "$(dirname "$0")/.."
svc="${1:-}"; name="${2:-}"
dir="services/$svc/src/database/migrations"
[[ -d "$dir" && "$name" =~ ^[a-z][a-z0-9]*(-[a-z0-9]+)*$ ]] || {
  echo "uso: $0 <api|banking-ms|bff> <nome-kebab>" >&2; exit 2; }

last=$(ls "$dir" | sed -nE 's/^([0-9]+)-.*\.ts$/\1/p' | sort -n | tail -1)
ts=$(( ${last:-1700000000000} + 100000000 ))
class="$(echo "$name" | awk -F- '{for(i=1;i<=NF;i++) printf toupper(substr($i,1,1)) substr($i,2)}')$ts"
file="$dir/$ts-$name.ts"

cat > "$file" <<TS
import type { MigrationInterface, QueryRunner } from 'typeorm';

export class $class implements MigrationInterface {
  name = '$class';

  async up(queryRunner: QueryRunner): Promise<void> {
    throw new Error('TODO: up');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    throw new Error('TODO: down');
  }
}
TS
echo "$file"
