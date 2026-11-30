import { NextRequest, NextResponse } from 'next/server';
import { withAdmin } from '@/lib/admin';
import { collectAdminStatus } from '@/lib/admin-status';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return withAdmin(req, async () => NextResponse.json(await collectAdminStatus()));
}
