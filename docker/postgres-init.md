# PostgreSQL

A inicialização do banco é automática. `docker/postgres/init.sql` roda na **primeira** vez
que o volume `postgres-data` é criado e faz:

- cria o banco `keycloak` (usado pelo Keycloak);
- cria os schemas `banking` e `bff` (cada serviço grava as migrations no próprio schema).

Se o volume já existia antes desse script, ele **não** roda de novo. Para recriar do zero:

```bash
docker compose down -v      # apaga o volume postgres-data (e o keycloak-import)
docker compose up -d --build
```

Para aplicar manualmente em um Postgres já existente, rode o conteúdo de `init.sql` com `psql`.
