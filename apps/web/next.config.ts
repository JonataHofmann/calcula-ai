import type { NextConfig } from 'next';

/**
 * Proxy reverso do BFF. Tudo que o browser chama em `/bff/*` (mesma origem do web)
 * é reescrito no servidor Next para o BFF interno. Assim o cookie de sessão vive na
 * origem do web e o middleware o enxerga — sem depender de cookie cross-subdomínio.
 * Dev: BFF_INTERNAL_URL=http://localhost:3032. Docker: http://bff:3032.
 */
const BFF_INTERNAL_URL = process.env.BFF_INTERNAL_URL ?? 'http://calculaai-bff-9ff0uq:3032';
console.log('BFF_INTERNAL_URL', BFF_INTERNAL_URL);
/**
 * Webhook da Pluggy → banking-ms. A Pluggy chama o domínio público do web; o rewrite
 * encaminha para o banking-ms interno. Autenticação é a assinatura do payload
 * (PLUGGY_WEBHOOK_SECRET, validada no banking-ms), não o cookie de sessão.
 * Dev: BANKING_MS_INTERNAL_URL=http://localhost:3034. Docker compose: http://banking-ms:3034.
 * Default = banking-ms de produção no Dokploy (mesmo padrão do BFF acima); o rewrite é resolvido no build.
 */
const BANKING_MS_INTERNAL_URL = process.env.BANKING_MS_INTERNAL_URL ?? 'http://calcula-banking-ms-mrcb84:3034';
const nextConfig: NextConfig = {
  transpilePackages: ['@finance/ui', '@finance/contracts'],
  async rewrites() {
    return [
      {
        source: '/bff/:path*',
        destination: `${BFF_INTERNAL_URL}/:path*`,
      },
      {
        source: '/webhooks/pluggy',
        destination: `${BANKING_MS_INTERNAL_URL}/webhooks/pluggy`,
      },
    ];
  },
};

export default nextConfig;
