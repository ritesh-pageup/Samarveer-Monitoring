import { Bone, SkeletonCard, SkeletonHeader, SkeletonList, SkeletonPage, SkeletonStats, SkeletonTable, SkeletonTabs } from '@/components/Skeleton';

// Dashboard (and any page without its own loading.js): shown at once while the server reads the data.
export default function Loading() {
  return (
    <SkeletonPage label="Loading the dashboard">
      <SkeletonHeader controls={2} />
      <SkeletonTabs count={4} />
      <SkeletonCard><Bone className="h-[18px] w-[120px]" /><Bone className="h-[14px] w-full rounded-full" /></SkeletonCard>
      <SkeletonStats count={4} />
      <div className="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-lg items-start">
        <SkeletonTable rows={8} cols={5} />
        <SkeletonList rows={5} />
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-lg items-start">
        <SkeletonList rows={4} />
        <SkeletonList rows={4} />
      </div>
    </SkeletonPage>
  );
}
