import { Bone, SkeletonCard, SkeletonChart, SkeletonList, SkeletonPage, SkeletonTabs } from '@/components/Skeleton';

// Device detail (every tab).
export default function Loading() {
  return (
    <SkeletonPage label="Loading the device">
      <Bone className="h-[16px] w-[120px]" />
      <SkeletonCard>
        <div className="flex items-center gap-base">
          <Bone className="w-[56px] h-[56px] shrink-0" />
          <div className="flex flex-col gap-sm flex-1"><Bone className="h-[24px] w-[220px]" /><Bone className="h-[14px] w-[260px]" /></div>
          <Bone className="h-[36px] w-[110px]" /><Bone className="h-[36px] w-[140px]" />
        </div>
      </SkeletonCard>
      <SkeletonTabs count={4} />
      <div className="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-lg items-start">
        <SkeletonChart height={180} bars={16} />
        <SkeletonList rows={5} />
      </div>
    </SkeletonPage>
  );
}
