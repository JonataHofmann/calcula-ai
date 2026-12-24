#!/usr/bin/env bash
# Esqueleto de módulo NestJS conforme docs/backend-architecture.md.
# Uso: scripts/new-module.sh <api|banking-ms|bff|ai-ms> <nome-kebab>
set -euo pipefail
cd "$(dirname "$0")/.."
svc="${1:-}"; name="${2:-}"
[[ -d "services/$svc/src/modules" && "$name" =~ ^[a-z][a-z0-9]*(-[a-z0-9]+)*$ ]] || {
  echo "uso: $0 <api|banking-ms|bff|ai-ms> <nome-kebab>" >&2; exit 2; }
dir="services/$svc/src/modules/$name"
[[ -e "$dir" ]] && { echo "já existe: $dir" >&2; exit 1; }
class=$(echo "$name" | awk -F- '{for(i=1;i<=NF;i++) printf toupper(substr($i,1,1)) substr($i,2)}')
mkdir -p "$dir"

cat > "$dir/$name.module.ts" <<TS
import { Module } from '@nestjs/common';
import { ${class}Controller } from './$name.controller';
import { ${class}Service } from './$name.service';

@Module({ controllers: [${class}Controller], providers: [${class}Service] })
export class ${class}Module {}
TS

cat > "$dir/$name.controller.ts" <<TS
import { Controller, Logger } from '@nestjs/common';
import { ${class}Service } from './$name.service';

@Controller('$name')
export class ${class}Controller {
  private readonly logger = new Logger(${class}Controller.name);

  constructor(private readonly service: ${class}Service) {}
}
TS

cat > "$dir/$name.service.ts" <<TS
import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class ${class}Service {
  private readonly logger = new Logger(${class}Service.name);
}
TS

cat > "$dir/$name.service.spec.ts" <<TS
import { ${class}Service } from './$name.service';

describe('${class}Service', () => {
  it.todo('cobre as regras do módulo');

  it('é instanciável', () => {
    expect(new ${class}Service()).toBeDefined();
  });
});
TS

echo "criado $dir — registre ${class}Module em services/$svc/src/app.module.ts"
