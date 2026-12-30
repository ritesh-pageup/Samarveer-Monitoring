import { SkeletonHeader, SkeletonPage, SkeletonTable, SkeletonTabs } from '@/components/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="Loading people">
      <SkeletonHeader controls={2} />
      <SkeletonTabs count={5} />
      <SkeletonTable rows={12} cols={6} />
    </SkeletonPage>
  );
}
