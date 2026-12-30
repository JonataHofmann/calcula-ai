import { ImportRunDetailView } from '../../../../../features/pluggy-sync/import-run-detail-view';

export default async function ImportacaoPluggyDetailPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = await params;
  return <ImportRunDetailView runId={runId} />;
}
