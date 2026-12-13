import { requireActivePage } from '@/server/access';
import { BuildProgress } from '@/components/BuildProgress';

export default async function BuildingPage({ params }: { params: Promise<{ id: string }> }) {
  await requireActivePage();
  return <BuildProgress courseId={(await params).id} />;
}
