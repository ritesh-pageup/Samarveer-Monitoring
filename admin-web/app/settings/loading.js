import { SkeletonList, SkeletonPage, SkeletonHeader } from '@/components/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="Loading settings" width="max-w-[1100px]">
      <SkeletonHeader />
      <SkeletonList rows={4} />
      <SkeletonList rows={3} />
      <SkeletonList rows={4} />
    </SkeletonPage>
  );
}
