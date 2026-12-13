import { requireActivePage } from '@/server/access';
import { PracticeSession } from '@/components/PracticeSession';

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireActivePage();
  const { id } = await params;
  return <PracticeSession sessionId={id} />;
}
