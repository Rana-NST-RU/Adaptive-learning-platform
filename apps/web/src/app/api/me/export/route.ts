import { NextResponse } from 'next/server';
import { requireUser } from '@/server/auth';
import { handler } from '@/server/http';
import { exportData } from '@/server/privacy/data';

/** Everything stored about the signed-in user, as a JSON download (Step 50). */
export const GET = handler(async () => {
  const user = await requireUser({ pendingOk: true });
  const data = await exportData(user.id);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="my-learning-data-${data.exportedAt.slice(0, 10)}.json"`,
      'cache-control': 'no-store',
    },
  });
});
