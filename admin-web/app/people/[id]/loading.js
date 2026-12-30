import { Bone, SkeletonCard, SkeletonChart, SkeletonList, SkeletonPage, SkeletonStats, SkeletonTabs } from '@/components/Skeleton';

// Employee detail (every tab: Overview, Performance, Screenshots, Devices, Alerts & audit).
export default function Loading() {
  return (
    <SkeletonPage label="Loading the employee">
      <Bone className="h-[16px] w-[120px]" />
      <SkeletonCard>
        <div className="flex items-center gap-base">
          <Bone className="w-[56px] h-[56px] rounded-full shrink-0" />
          <div className="flex flex-col gap-sm flex-1"><Bone className="h-[24px] w-[240px]" /><Bone className="h-[14px] w-[180px]" /></div>
          <Bone className="h-[36px] w-[120px]" />
        </div>
      </SkeletonCard>
      <SkeletonTabs count={5} />
      <SkeletonStats count={4} />
      <div className="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-lg items-start">
        <SkeletonChart height={200} bars={14} />
        <SkeletonList rows={4} />
      </div>
    </SkeletonPage>
  );
}
