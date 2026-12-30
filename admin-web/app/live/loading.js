import { SkeletonCard, SkeletonHeader, SkeletonList, SkeletonPage, Bone } from '@/components/Skeleton';

export default function Loading() {
  return (
    <SkeletonPage label="Loading live view">
      <SkeletonHeader />
      <div className="grid grid-cols-1 xl:grid-cols-[1.3fr_1fr] gap-lg items-start">
        <SkeletonCard><Bone className="h-[18px] w-[90px]" /><Bone className="h-[44px] w-[160px]" /><Bone className="h-[16px] w-full" /></SkeletonCard>
        <SkeletonList rows={2} />
      </div>
      <SkeletonList rows={6} />
    </SkeletonPage>
  );
}
