import { NextResponse } from 'next/server';
import { wingslabGoogleMapsConfigResponse } from '@sadel/shared';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export function GET() {
  const response = wingslabGoogleMapsConfigResponse();
  return NextResponse.json(response.body, { status: response.status, headers: response.headers });
}
