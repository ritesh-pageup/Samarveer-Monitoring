import { SkeletonHeader, SkeletonPage, SkeletonStats, SkeletonTable, SkeletonTabs } from '@/components/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="Loading alerts">
      <SkeletonHeader controls={1} />
      <SkeletonStats count={4} />
      <SkeletonTabs count={3} />
      <SkeletonTable rows={10} cols={4} avatar={false} />
    </SkeletonPage>
  );
}
