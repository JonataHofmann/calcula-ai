-- Executado UMA vez, na criação do volume do Postgres (docker-entrypoint-initdb.d),
-- conectado ao POSTGRES_DB.
--
-- - keycloak: banco próprio do Keycloak.
-- - banking / bff: schemas próprios. Cada serviço grava a tabela de migrations no
--   seu schema (TypeORM `schema:`), então o schema precisa existir antes do boot.
CREATE DATABASE keycloak;

CREATE SCHEMA IF NOT EXISTS banking;
CREATE SCHEMA IF NOT EXISTS bff;
