# Keycloak de produção (Dokploy): tema + realm embutidos na imagem.
# Build context = raiz do repo. Envs em runtime: KC_HOSTNAME, KC_DB_*, KC_BOOTSTRAP_ADMIN_*,
# e as usadas no realm.prod.json (WEB_URL, KEYCLOAK_CLIENT_SECRET, BANKING_MS_KEYCLOAK_CLIENT_SECRET).
FROM quay.io/keycloak/keycloak:26.1 AS builder
ENV KC_DB=postgres KC_HEALTH_ENABLED=true
COPY docker/keycloak/themes/calcula-ai /opt/keycloak/themes/calcula-ai
RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.1
COPY --from=builder /opt/keycloak/ /opt/keycloak/
COPY docker/keycloak/realm.prod.json /opt/keycloak/data/import/realm.json
ENV KC_DB=postgres KC_HTTP_ENABLED=true KC_PROXY_HEADERS=xforwarded KC_HEALTH_ENABLED=true
EXPOSE 8080
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
CMD ["start", "--optimized", "--import-realm"]
