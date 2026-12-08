'use client';

import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import LoadingState from '@/components/LoadingState';

const ReleasesBoard = dynamic(() => import('@/components/project/ReleasesBoard'), {
  loading: () => <LoadingState />,
});

export default function ReleasesPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <ReleasesBoard />
    </Suspense>
  );
}
