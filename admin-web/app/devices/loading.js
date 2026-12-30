import { SkeletonCardGrid, SkeletonHeader, SkeletonPage, SkeletonTabs } from '@/components/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="Loading devices">
      <SkeletonHeader controls={2} />
      <SkeletonTabs count={5} />
      <SkeletonCardGrid count={9} />
    </SkeletonPage>
  );
}
